import { appendFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { isString, ownerBriefResponseSchema } from "@buffalo/schema";
import {
  readContextSidecar,
  readSessionBriefState,
  saveContextSidecar,
  saveSessionBriefState,
} from "./briefSnapshot.js";
import type { CliOptions } from "./cliOptions.js";
import { optionValue } from "./cliOptions.js";
import { CliActionError, notConnectedError, printJson } from "./cliOutput.js";
import { cwdPath, loginBaseUrl, readConfig } from "./cliWorkspace.js";
import {
  DEFAULT_CONTEXT_PATH,
  type BriefResponse,
  diffSnapshots,
  existingHash,
  renderContextFile,
  sameProject,
  snapshotBrief,
} from "./contextFile.js";
import {
  apiRequest,
  connect,
  HOOK_TIMEOUT_MS,
  projectIdFor,
  query,
  readHookStdin,
  sessionIdFor,
} from "./projectModelCommands.js";

// Two ways an agent pulls the Project's live model: a file it reads whenever it
// likes (`buffalo context --write`), and a diff of what changed since this
// session last looked (`buffalo brief --since auto`). Hooks use both.

/** Skip the request when the last check was this recent (rapid prompts). */
const SINCE_THROTTLE_MS = 4_000;

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function readText(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return "";
  }
}

/** `.buffalo/` (or the file itself) is already ignored by the Project's .gitignore. */
function gitignoreCovers(gitignore: string, relPath: string): boolean {
  const top = relPath.split(sep)[0] ?? relPath;
  return gitignore
    .split("\n")
    .map((line) => line.trim().replace(/^\//u, ""))
    .some((line) => line === top || line === `${top}/` || line === relPath);
}

export function contextTarget(argv: readonly string[]): {
  absolute: string;
  relPath: string;
} {
  const requested = optionValue([...argv], "--path") ?? DEFAULT_CONTEXT_PATH;
  const absolute = isAbsolute(requested) ? requested : cwdPath(requested);
  const relPath = relative(process.cwd(), absolute);
  if (!relPath || relPath.startsWith("..") || isAbsolute(relPath)) {
    throw new CliActionError({
      error: "The context file has to live inside this folder.",
      next: `Use a path under ${process.cwd()}, e.g. --path ${DEFAULT_CONTEXT_PATH}`,
    });
  }
  return { absolute: resolve(absolute), relPath: relPath.split(sep).join("/") };
}

export async function writeContextCommand(
  argv: readonly string[],
  options: CliOptions,
): Promise<number> {
  const hook = await readHookStdin();
  const api = await connect(options);
  const projectId = await projectIdFor(options);
  if (!api || !projectId) {
    if (options.quiet) {
      return 0;
    }
    if (!api) {
      throw notConnectedError(loginBaseUrl(options, await readConfig()));
    }
    throw new CliActionError({
      error: "No Buffalo Project is connected to this folder.",
      next: "Run `buffalo push` to connect one, or pass --project <id>.",
    });
  }
  const target = contextTarget(argv);
  const sessionId = await sessionIdFor(hook);
  const budget = Number(optionValue([...argv], "--budget"));
  const result = await apiRequest(
    ownerBriefResponseSchema,
    api,
    "GET",
    `/api/project-model/brief?${query(projectId, [
      ["sessionId", sessionId],
      ["budget", "1000"],
    ])}`,
    undefined,
    options.quiet ? 4_000 : undefined,
  );
  if (!result.ok) {
    if (options.quiet) {
      return 0;
    }
    throw new CliActionError({
      error: result.detail ?? "Could not read the Project from Buffalo.",
      next: "Check your connection, then retry `buffalo context --write`.",
      status: result.status || undefined,
    });
  }
  const brief = result.data;
  const live = snapshotBrief(brief, null);
  const sidecar = await readContextSidecar(projectId);
  // While nothing real changed, keep showing the same "changed since" lines so
  // the hash (and the file) stay put.
  const previous = sidecar
    ? sameProject(sidecar.written, live)
      ? sidecar.before
      : sidecar.written
    : null;
  const render = renderContextFile(
    { brief, previous, budget: Number.isFinite(budget) ? budget : undefined },
    new Date(),
  );
  const current = await readText(target.absolute);
  const unchanged = existingHash(current) === render.hash;

  if (options.dryRun) {
    if (options.json) {
      printJson({
        ok: true,
        dryRun: true,
        path: target.relPath,
        hash: render.hash,
        chars: render.text.length,
        text: render.text,
      });
    } else {
      process.stdout.write(render.text);
    }
    return 0;
  }

  if (!unchanged) {
    await mkdir(dirname(target.absolute), { recursive: true });
    await writeFile(target.absolute, render.text, "utf8");
    await saveContextSidecar({
      projectId,
      hash: render.hash,
      written: live,
      before:
        sidecar && !sameProject(sidecar.written, live)
          ? sidecar.written
          : (sidecar?.before ?? null),
    });
  }

  const hints: string[] = [];
  const gitignorePath = cwdPath(".gitignore");
  const ignored = gitignoreCovers(
    await readText(gitignorePath),
    target.relPath,
  );
  if (!ignored && (await exists(cwdPath(".git")))) {
    if (options.gitignore) {
      const existing = await readText(gitignorePath);
      await appendFile(
        gitignorePath,
        `${existing && !existing.endsWith("\n") ? "\n" : ""}.buffalo/\n`,
      );
    } else {
      hints.push(
        "Add `.buffalo/` to .gitignore (or rerun with --gitignore): the file is live state, not source.",
      );
    }
  }
  const importLine = `@${target.relPath}`;
  const instructions = `${await readText(cwdPath("CLAUDE.md"))}\n${await readText(cwdPath("AGENTS.md"))}`;
  if (!instructions.includes(importLine)) {
    hints.push(
      `Add this line to CLAUDE.md or AGENTS.md so every agent reads it: ${importLine}`,
    );
  }

  if (options.json) {
    printJson({
      ok: true,
      path: target.relPath,
      written: !unchanged,
      hash: render.hash,
      chars: render.text.length,
      gitignored: ignored || Boolean(options.gitignore),
      hints,
    });
    return 0;
  }
  if (options.quiet) {
    return 0;
  }
  console.log(
    unchanged
      ? `${target.relPath} is already current (${render.hash}); not rewritten.`
      : `Wrote ${target.relPath} (${render.text.length} chars, hash ${render.hash}).`,
  );
  for (const hint of hints) {
    console.log(`  ${hint}`);
  }
  return 0;
}

/**
 * `buffalo brief --since <auto|revision|ISO time>`: prints only what changed
 * since this session's last brief, nothing at all when nothing did. Meant for
 * a prompt hook: one throttled request with a short timeout, silent on failure.
 */
export async function briefSinceCommand(
  argv: readonly string[],
  options: CliOptions,
): Promise<number> {
  try {
    const since = optionValue([...argv], "--since") ?? "auto";
    const hook = await readHookStdin();
    const api = await connect(options);
    const projectId = await projectIdFor(options);
    if (!api || !projectId) {
      return 0;
    }
    const sessionId = await sessionIdFor(hook);
    const state = await readSessionBriefState(sessionId, projectId);
    if (state && Date.now() - state.checkedAt < SINCE_THROTTLE_MS) {
      return emitSince(options, since, [], state.snapshot.revision);
    }
    const result = await apiRequest(
      ownerBriefResponseSchema,
      api,
      "GET",
      `/api/project-model/brief?${query(projectId, [
        ["sessionId", sessionId],
        ["budget", "1000"],
      ])}`,
      undefined,
      HOOK_TIMEOUT_MS,
    );
    if (!result.ok) {
      return 0;
    }
    const next = snapshotBrief(result.data, sessionId);
    await saveSessionBriefState({
      sessionId,
      projectId,
      checkedAt: Date.now(),
      snapshot: next,
    });
    // No baseline yet means the SessionStart brief is the baseline: say nothing.
    let lines = state
      ? diffSnapshots(state.snapshot, next, {
          presence: !argv.includes("--model-only"),
        })
      : [];
    if (since !== "auto") {
      lines = stampLines(since, result.data.model, lines);
    }
    return emitSince(options, since, lines, next.revision);
  } catch {
    return 0;
  }
}

/** An explicit stamp is a model revision number or an ISO time. */
function stampLines(
  since: string,
  model: BriefResponse["model"],
  lines: string[],
): string[] {
  if (!model || lines.length > 0) {
    return lines;
  }
  const asNumber = Number(since);
  const updatedAt = model["updatedAt"];
  const changed = Number.isFinite(asNumber)
    ? model.revision > asNumber
    : isString(updatedAt) && Date.parse(updatedAt) > Date.parse(since);
  return changed
    ? [
        `The Project model changed since ${since}. Run \`buffalo brief\` to reload it.`,
      ]
    : [];
}

function emitSince(
  options: CliOptions,
  since: string,
  lines: string[],
  stamp: number,
): number {
  if (options.json) {
    printJson({ ok: true, since, changed: lines.length > 0, stamp, lines });
    return 0;
  }
  if (lines.length > 0) {
    console.log(
      [
        "Buffalo Project changed since your last brief:",
        ...lines.map((line) => `- ${line}`),
      ].join("\n"),
    );
  }
  return 0;
}
