import {
  ownerWorkEntriesResponseSchema,
  type JsonParser,
  type OwnerWorkEntry as WorkEntryLite,
} from "@buffalo/schema";
import { readCliSession, updateCliSession } from "./cliSession.js";
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { isString } from "@buffalo/schema";
import type { CliOptions } from "./cliOptions.js";
import {
  notConnectedError,
  ok,
  printJson,
  printUsageError,
} from "./cliOutput.js";
import {
  cwdPath,
  loginBaseUrl,
  readAuthToken,
  readConfig,
  readState,
} from "./cliWorkspace.js";
import {
  boundedFetch,
  createHttpProjectReadRepository,
} from "@buffalo/project-client";

const execFileAsync = promisify(execFile);

function isErrnoException(value: unknown): value is NodeJS.ErrnoException {
  return value instanceof Error && "code" in value;
}

/** Authenticated GET against the hosted API; null on any failure. */
async function getJson<T>(
  schema: JsonParser<T>,
  baseUrl: string,
  path: string,
  token: string,
): Promise<T | null> {
  try {
    const res = await boundedFetch(`${baseUrl.replace(/\/+$/g, "")}${path}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      return null;
    }
    return schema.parse(await res.json());
  } catch {
    return null;
  }
}

/** Relative-time label kept short for terminal + context lines. */
function entryWhen(entry: WorkEntryLite): string {
  const raw = entry.occurredAt ?? entry.createdAt;
  if (!raw) {
    return "";
  }
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const days = Math.floor((Date.now() - date.getTime()) / 86_400_000);
  if (days <= 0) {
    return "today";
  }
  if (days === 1) {
    return "1d ago";
  }
  if (days < 30) {
    return `${days}d ago`;
  }
  return `${Math.floor(days / 30)}mo ago`;
}

// Print the builder's record as a compact memory block. Designed to be the
// SessionStart hook output (injected into the agent's context), so it MUST
// fail quiet and always exit 0 — a memory read may never block a session.
export async function contextCommand(options: CliOptions): Promise<number> {
  const config = await readConfig();
  const token = await readAuthToken(config);
  const baseUrl = loginBaseUrl(options, config);
  if (!token) {
    if (options.json) {
      printJson({ ok: false, error: "not_connected" });
    }
    return 0;
  }

  const limit = options.limit && options.limit > 0 ? options.limit : 15;
  const [entriesData, projectsData] = await Promise.all([
    getJson(
      ownerWorkEntriesResponseSchema,
      baseUrl,
      `/api/builder/work-entries?limit=${limit}`,
      token,
    ),
    createHttpProjectReadRepository({ baseUrl, token })
      .list()
      .then((projects) => ({ projects }))
      .catch(() => null),
  ]);
  const entries = entriesData?.entries ?? [];
  const projects = projectsData?.projects ?? [];

  if (options.json) {
    printJson({ ok: true, projects, recentWork: entries });
    return 0;
  }

  const lines: string[] = [
    "# Buffalo Projects — this builder's work record (memory)",
    "Shipped-work history for context. Build on it; don't redo what's already done.",
    'Log new work with `buffalo log "<what>"` or the buffalo MCP; recall past work with `buffalo recall "<topic>"`.',
  ];
  if (projects.length) {
    lines.push("", "## Active projects");
    for (const project of projects.slice(0, 8)) {
      const bits = [
        project.projectUrlStatus === "live" ? "live" : null,
      ].filter(Boolean);
      lines.push(
        `- ${project.title ?? "Untitled"}${bits.length ? ` (${bits.join(", ")})` : ""}`,
      );
    }
  }
  if (entries.length) {
    lines.push("", "## Recently shipped");
    for (const entry of entries.slice(0, limit)) {
      const when = entryWhen(entry);
      lines.push(
        `- ${entry.title ?? "Update"}${when ? ` — ${when}` : ""}${
          entry.source ? ` [${entry.source}]` : ""
        }`,
      );
    }
  }
  if (!projects.length && !entries.length) {
    lines.push("", "(No work logged yet — this is a fresh record.)");
  }
  console.log(lines.join("\n"));
  return 0;
}

// "Have I done this before?" — search your own work log for relevant past
// entries. A term-overlap rank over the recent record; no server search needed.
export async function recallCommand(
  query: string,
  options: CliOptions,
): Promise<number> {
  const trimmed = query.trim();
  if (!trimmed) {
    printUsageError(options, 'Missing query. Try: buffalo recall "auth flow".');
    return 1;
  }
  const config = await readConfig();
  const token = await readAuthToken(config);
  const baseUrl = loginBaseUrl(options, config);
  if (!token) {
    throw notConnectedError(baseUrl);
  }

  const data = await getJson(
    ownerWorkEntriesResponseSchema,
    baseUrl,
    "/api/builder/work-entries?limit=200",
    token,
  );
  const all = data?.entries ?? [];
  const terms = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
  const max = options.limit && options.limit > 0 ? options.limit : 8;
  const matches = all
    .map((entry) => {
      const hay =
        `${entry.title ?? ""} ${entry.annotation ?? ""}`.toLowerCase();
      const score = terms.reduce(
        (sum, t) => (hay.includes(t) ? sum + 1 : sum),
        0,
      );
      return { entry, score };
    })
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, max);

  if (options.json) {
    printJson({
      ok: true,
      query: trimmed,
      matches: matches.map((m) => m.entry),
    });
    return 0;
  }
  if (!matches.length) {
    console.log(`No past work matches "${trimmed}".`);
    return 0;
  }
  console.log(`\n  Past work matching "${trimmed}":`);
  for (const { entry } of matches) {
    const when = entryWhen(entry);
    console.log(`  • ${entry.title ?? "Update"}${when ? ` — ${when}` : ""}`);
    if (entry.annotation) {
      console.log(`    ${entry.annotation.slice(0, 120)}`);
    }
  }
  return 0;
}

// The deterministic Stop-hook capture: log the local commits made since the
// last run, so a coding session's shipped work lands without anyone calling a
// tool. Fail quiet + exit 0 so a hook never blocks the agent. Honest by design
// — if no new commits, it logs nothing (never fabricates activity).
async function readSessionCommits(
  sinceSha: string | undefined,
): Promise<{ sha: string; subject: string }[] | null> {
  // First run (no marker): log only HEAD. Session capture never backfills a
  // repository's history. Incremental reads the whole range so the caller can
  // select the oldest contiguous batch; `--max-count` here would select the
  // newest commits and permanently skip an older backlog when advancing.
  const args = sinceSha ? [`${sinceSha}..HEAD`] : ["-1"];
  try {
    if (sinceSha) {
      await execFileAsync(
        "git",
        ["merge-base", "--is-ancestor", sinceSha, "HEAD"],
        {
          cwd: process.cwd(),
        },
      );
    }
    const { stdout } = await execFileAsync(
      "git",
      ["log", ...args, "--no-merges", "--format=%H%x1f%s"],
      { cwd: process.cwd(), maxBuffer: 1024 * 1024 },
    );
    return stdout
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [sha, subject] = line.split("\x1f");
        return { sha: sha ?? "", subject: subject ?? "" };
      })
      .filter((commit) => commit.sha && commit.subject);
  } catch {
    return null;
  }
}

async function currentGitBranch(): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["symbolic-ref", "--quiet", "--short", "HEAD"],
      { cwd: process.cwd() },
    );
    return stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

export async function logSessionCommand(options: CliOptions): Promise<number> {
  const quiet = options.quiet || !process.stdout.isTTY;
  const config = await readConfig();
  const token = await readAuthToken(config);
  const baseUrl = loginBaseUrl(options, config);
  if (!token) {
    if (options.json) {
      printJson({ ok: false, error: "not_connected" });
    }
    return 0;
  }

  let lastSha: string | undefined;
  const branch = await currentGitBranch();
  try {
    const marker = await readCliSession();
    lastSha =
      branch && marker.branch === branch && isString(marker.lastSha)
        ? marker.lastSha
        : undefined;
  } catch {
    lastSha = undefined;
  }

  let commits = await readSessionCommits(lastSha);
  if (commits === null && lastSha) {
    // The marker may refer to a commit removed by rebase or garbage collection.
    // Restart at HEAD so logging resumes without backfilling another branch.
    lastSha = undefined;
    commits = await readSessionCommits(undefined);
  }
  commits ??= [];
  if (!commits.length) {
    if (options.json) {
      printJson({ ok: true, logged: 0 });
    }
    return 0;
  }

  // Oldest-first so the record reads in chronological order. Cap only after
  // reversing: the marker must represent a contiguous prefix after lastSha.
  const ordered = [...commits].reverse().slice(0, 50);
  let logged = 0;
  let lastSuccessfulSha: string | undefined;
  for (const commit of ordered) {
    try {
      const res = await boundedFetch(
        `${baseUrl.replace(/\/+$/g, "")}/api/builder/work-entries`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            title: commit.subject,
            source: "agent",
            // Private unless the builder opted in with
            // `buffalo config set commitVisibility public`.
            visibility: config.commitVisibility ?? "private",
            operationId: `commit:${commit.sha}`,
            projectId: options.project,
          }),
        },
      );
      if (!res.ok) {
        break;
      }
      logged += 1;
      lastSuccessfulSha = commit.sha;
    } catch {
      // Stop at the first gap. operationId makes the successful prefix safe to
      // retry if marker persistence also fails.
      break;
    }
  }

  if (lastSuccessfulSha) {
    try {
      await updateCliSession((current) => ({
        ...current,
        lastSha: lastSuccessfulSha,
        branch,
      }));
    } catch {
      // A missing marker just means the next run re-checks from HEAD — safe,
      // because the API dedupes by operationId.
    }
  }

  if (options.json) {
    printJson({ ok: true, logged });
  } else if (!quiet && logged > 0) {
    ok(`logged ${logged} commit${logged === 1 ? "" : "s"} from this session`);
  }
  return 0;
}

// Wire the self-loop into Claude Code: SessionStart injects your record as
// memory, Stop logs the session's commits. Merges into existing settings
// without clobbering other hooks. `--git` also installs a post-commit hook.
const HOOK_SESSION_START = "buffalo context";
const HOOK_STOP = "buffalo log-session --quiet";
// Project-model coordination: installed when this folder has a Project.
const HOOK_BRIEF = "buffalo brief";
const HOOK_FOCUS = "buffalo focus";
// Pull points: silent unless something changed, or a quiet file refresh.
const HOOK_SINCE = "buffalo brief --since auto --model-only";
const HOOK_CONTEXT_WRITE = "buffalo context --write --quiet";
const BUFFALO_HOOK_COMMANDS = new Set([
  HOOK_SESSION_START,
  HOOK_STOP,
  HOOK_BRIEF,
  HOOK_FOCUS,
  HOOK_SINCE,
  HOOK_CONTEXT_WRITE,
]);
const BUFFALO_HOOK_EVENTS = [
  "SessionStart",
  "Stop",
  "UserPromptSubmit",
  "PreCompact",
  "PostCompact",
];

function claudeSettingsPath(global: boolean): string {
  return global
    ? join(homedir(), ".claude", "settings.json")
    : cwdPath(".claude", "settings.json");
}

interface HookEntry {
  type?: string;
  command?: string;
  timeout?: number;
}
interface HookGroup {
  matcher?: string;
  hooks?: HookEntry[];
}

interface HookSettings {
  hooks?: Record<string, HookGroup[]>;
}

async function installGitHook(): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync("git", ["rev-parse", "--git-dir"], {
      cwd: process.cwd(),
    });
    const hookPath = join(
      resolve(process.cwd(), stdout.trim()),
      "hooks",
      "post-commit",
    );
    const line = "buffalo log-session --quiet >/dev/null 2>&1 || true";
    let existing = "";
    try {
      existing = await readFile(hookPath, "utf8");
    } catch {
      existing = "";
    }
    if (existing.includes("buffalo log-session")) {
      return true;
    }
    const content = existing
      ? `${existing.replace(/\n*$/, "")}\n${line}\n`
      : `#!/bin/sh\n${line}\n`;
    await writeFile(hookPath, content, { mode: 0o755 });
    return true;
  } catch {
    return false;
  }
}

async function installHooks(options: CliOptions): Promise<number> {
  const path = claudeSettingsPath(options.global);
  let settings: HookSettings = {};
  try {
    // SAFETY: Claude settings are JSON; this local contract only reads/writes the hooks field.
    settings = JSON.parse(await readFile(path, "utf8")) as HookSettings;
  } catch (error) {
    if (!isErrnoException(error) || error.code !== "ENOENT") {
      console.error(
        `Could not read Claude settings at ${path}; no changes were made.`,
      );
      return 1;
    }
  }

  const hooks = (settings.hooks ??= {});
  const ensure = (event: string, command: string, timeout?: number) => {
    const groups = (hooks[event] ??= []);
    const already = groups.some((group) =>
      group.hooks?.some((hook) => hook.command === command),
    );
    if (!already) {
      groups.push({
        hooks: [{ type: "command", command, timeout }],
      });
    }
  };
  ensure("SessionStart", HOOK_SESSION_START);
  ensure("Stop", HOOK_STOP);
  const state = await readState();
  const projectLinked = Boolean(options.project ?? state?.projectId);
  if (projectLinked) {
    ensure("SessionStart", HOOK_BRIEF, 10);
    ensure("UserPromptSubmit", HOOK_FOCUS, 5);
    ensure("UserPromptSubmit", HOOK_SINCE, 5);
    ensure("PreCompact", HOOK_CONTEXT_WRITE, 10);
    ensure("PostCompact", HOOK_BRIEF, 10);
  }

  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(settings, null, 2)}\n`, "utf8");

  const gitInstalled = options.git ? await installGitHook() : false;

  if (options.json) {
    printJson({
      ok: true,
      settings: path,
      gitHook: gitInstalled,
      projectModel: projectLinked,
    });
    return 0;
  }
  ok("Buffalo self-loop hooks installed", [
    `Claude Code settings: ${path}`,
    "SessionStart → your record is injected as memory",
    ...(projectLinked
      ? [
          "SessionStart → the Project brief (goals, moves, who else is working)",
          "UserPromptSubmit → this session reports its focus; overlaps and returned tasks surface",
          "UserPromptSubmit → goal, part and move changes appear only when something changed",
          "PreCompact → .buffalo/context.md is refreshed (add `@.buffalo/context.md` to CLAUDE.md)",
          "PostCompact → the live brief is reloaded after the context is trimmed",
        ]
      : [
          "Project brief + focus hooks skipped — no Project in .buffalo/state.json (run `buffalo push`, then reinstall)",
        ]),
    "Stop → this session's commits log themselves",
    ...(gitInstalled ? ["git post-commit → commits log on every commit"] : []),
    "Restart your Claude Code session to activate.",
  ]);
  return 0;
}

async function uninstallHooks(options: CliOptions): Promise<number> {
  const path = claudeSettingsPath(options.global);
  try {
    // SAFETY: Claude settings are JSON; this local contract only reads the hooks field.
    const settings = JSON.parse(await readFile(path, "utf8")) as HookSettings;
    const hooks = settings.hooks;
    if (hooks) {
      for (const event of BUFFALO_HOOK_EVENTS) {
        const groups = hooks[event];
        if (Array.isArray(groups)) {
          hooks[event] = groups.filter(
            (group) =>
              !group.hooks?.some(
                (hook) =>
                  hook.command !== undefined &&
                  BUFFALO_HOOK_COMMANDS.has(hook.command),
              ),
          );
          if (hooks[event]!.length === 0) {
            delete hooks[event];
          }
        }
      }
      await writeFile(path, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
    }
  } catch {
    // Nothing installed / unreadable settings — uninstall is a no-op.
  }
  if (options.json) {
    printJson({ ok: true });
  } else {
    ok("Buffalo hooks removed");
  }
  return 0;
}

export async function hooksCommand(
  subcommand: string | undefined,
  options: CliOptions,
): Promise<number> {
  const action = subcommand ?? "install";
  if (action === "install") {
    return await installHooks(options);
  }
  if (action === "uninstall" || action === "remove") {
    return await uninstallHooks(options);
  }
  printUsageError(
    options,
    "Usage: buffalo hooks install|uninstall [--global] [--git] [--json]",
  );
  return 1;
}
