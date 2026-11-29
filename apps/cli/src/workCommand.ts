import { repoFromRemote } from "@buffalo/scanner";
import type { JsonParser } from "@buffalo/schema";
import {
  handoffsResponseSchema,
  handoffErrorSchema,
  type HandoffReport,
} from "@buffalo/schema";
// `buffalo work`: take work queued on your Buffalo Projects grid and do it
// with the agent already on this machine.
//
//   buffalo work                 run each queued handoff once, then exit
//   buffalo work --watch         keep checking (every 30s, up to --for minutes)
//   buffalo work --dry-run       show what would run where, change nothing
//   buffalo work --agent "codex exec {prompt}"   use another agent CLI
//
// For each handoff it finds the repository's checkout on this machine (by
// its GitHub remote), claims it so no other agent takes it too, runs the
// agent in that folder with the brief, and reports the outcome back. The
// agent runs here, on your plan; Buffalo Projects only stores the result.

import { execFile, spawn } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import { homedir, hostname } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import type { CliOptions } from "./cliOptions.js";
import { optionValue } from "./cliOptions.js";
import { CliActionError, printJson } from "./cliOutput.js";
import { loginBaseUrl, readAuthToken, readConfig } from "./cliWorkspace.js";
import { createAuthenticatedFetch } from "@buffalo/project-client";

const run = promisify(execFile);

interface Api {
  baseUrl: string;
  token: string;
}

const DEFAULT_ROOTS = [
  "Desktop",
  "code",
  "Code",
  "Projects",
  "projects",
  "dev",
  "src",
  "GitHub",
  "repos",
  "work",
];
const SELF_REPORT_NOTE =
  "\n\n---\nYou're running under `buffalo work` in the repository's checkout. Don't call the report URL; when you finish, end with a short summary of what you found and changed, and the draft PR URL if you opened one. `buffalo work` reports it.";

/** Every git checkout up to two levels under the given roots, keyed by owner/repo. Worktrees and copies keep the first found. */
export async function findCheckouts(
  roots: string[],
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const visit = async (dir: string, depth: number) => {
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch {
      return;
    }
    if (entries.includes(".git")) {
      try {
        const { stdout } = await run(
          "git",
          ["-C", dir, "config", "--get", "remote.origin.url"],
          { timeout: 5_000 },
        );
        const repo = repoFromRemote(stdout);
        if (repo && !found.has(repo)) found.set(repo, dir);
      } catch {
        // No origin: not something the grid knows about.
      }
      return;
    }
    if (depth === 0) return;
    await Promise.all(
      entries
        .filter((name) => !name.startsWith(".") && name !== "node_modules")
        .map(async (name) => {
          const path = join(dir, name);
          try {
            if ((await stat(path)).isDirectory()) await visit(path, depth - 1);
          } catch {
            // Unreadable folder: skip.
          }
        }),
    );
  };
  await Promise.all(roots.map((root) => visit(resolve(root), 2)));
  return found;
}

/** The command to run. Default: Claude Code, non-interactive, allowed to edit files in the checkout. */
export function agentCommand(
  template: string | undefined,
  prompt: string,
): { command: string; args: string[]; shell: boolean } {
  if (!template) {
    return {
      command: "claude",
      args: ["-p", prompt, "--permission-mode", "acceptEdits"],
      shell: false,
    };
  }
  // A custom template runs through the shell; the prompt goes in as an
  // environment variable so its text is never parsed as shell syntax.
  return {
    command: template.replaceAll("{prompt}", '"$BUFFALO_HANDOFF_PROMPT"'),
    args: [],
    shell: true,
  };
}

export function prUrlIn(output: string): string | undefined {
  return /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/.exec(output)?.[0];
}

async function api<T>(
  schema: JsonParser<T>,
  session: Api,
  method: "GET" | "POST",
  path: string,
  /** JSON request body, already serialized with JSON.stringify. */
  body?: string,
): Promise<{ status: number; data: T | null }> {
  const headers = new Headers({ authorization: `Bearer ${session.token}` });
  const init: RequestInit = { method, headers };
  if (body) {
    headers.set("content-type", "application/json");
    init.body = body;
  }
  const response = await createAuthenticatedFetch(session)(path, init);
  const data = await response
    .json()
    .then((value) => schema.parse(value))
    .catch(() => null);
  return { status: response.status, data };
}

function runAgent(
  plan: { command: string; args: string[]; shell: boolean },
  cwd: string,
  prompt: string,
  timeoutMs: number,
): Promise<{ code: number; output: string }> {
  return new Promise((done) => {
    const child = spawn(plan.command, plan.args, {
      cwd,
      shell: plan.shell,
      env: { ...process.env, BUFFALO_HANDOFF_PROMPT: prompt },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const keep = (chunk: Buffer) => {
      process.stdout.write(chunk);
      output = (output + chunk.toString()).slice(-20_000);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    const timer = setTimeout(() => {
      output += `\n[buffalo work] stopped after ${Math.round(timeoutMs / 60_000)} minutes`;
      child.kill("SIGTERM");
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      done({ code: 127, output: `${output}\n${error.message}` });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ code: code ?? 1, output });
    });
  });
}

export async function workCommand(
  argv: string[],
  options: CliOptions,
): Promise<number> {
  const config = await readConfig();
  const token = await readAuthToken(config);
  const baseUrl = loginBaseUrl(options, config);
  if (!token) {
    throw new CliActionError({
      error: "Not signed in to Buffalo Projects.",
      next: "Run `buffalo login` first.",
      baseUrl,
    });
  }
  const session: Api = { baseUrl, token };
  const watch = argv.includes("--watch");
  const forMinutes = Number(optionValue(argv, "--for") ?? 120);
  const timeoutMinutes = Number(optionValue(argv, "--timeout") ?? 30);
  const template = optionValue(argv, "--agent");
  const roots = (
    optionValue(argv, "--roots")?.split(",") ?? [
      process.cwd(),
      ...DEFAULT_ROOTS.map((root) => join(homedir(), root)),
    ]
  ).filter(Boolean);
  const me = `cli:${hostname().split(".")[0]}`;
  const deadline = Date.now() + forMinutes * 60_000;
  const seen = new Set<string>();
  const results: { id: string; title: string; outcome: string }[] = [];

  if (!options.json)
    console.log(`Looking for your repositories under ${roots.length} folders…`);
  const checkouts = await findCheckouts(roots);
  if (!options.json) console.log(`Found ${checkouts.size} checkouts.`);

  for (;;) {
    const listed = await api(
      handoffsResponseSchema,
      session,
      "GET",
      "/api/project-import/handoffs?status=queued",
    );
    if (listed.status === 401) {
      throw new CliActionError({
        error: "Buffalo Projects didn't accept your sign-in.",
        next: "Run `buffalo login` again.",
        baseUrl,
        status: 401,
      });
    }
    if (listed.status >= 400 || !listed.data) {
      throw new CliActionError({
        error: listed.data?.error ?? `The grid answered ${listed.status}.`,
        baseUrl,
        status: listed.status,
      });
    }
    const queue = listed.data.handoffs.filter(
      (handoff) => !seen.has(handoff.id),
    );

    for (const handoff of queue) {
      seen.add(handoff.id);
      const dir = checkouts.get(handoff.repo.toLowerCase());
      if (!dir) {
        results.push({
          id: handoff.id,
          title: handoff.title,
          outcome: `skipped: no checkout of ${handoff.repo} found`,
        });
        if (!options.json)
          console.log(
            `· ${handoff.title}: no checkout of ${handoff.repo} on this machine (use --roots).`,
          );
        continue;
      }
      if (options.dryRun) {
        results.push({
          id: handoff.id,
          title: handoff.title,
          outcome: `would run in ${dir}`,
        });
        if (!options.json)
          console.log(`· ${handoff.title}: would run in ${dir}`);
        continue;
      }
      const claim = await api(
        handoffErrorSchema,
        session,
        "POST",
        `/api/project-import/handoffs/${handoff.id}/claim`,
        JSON.stringify({ agent: me }),
      );
      if (claim.status >= 400) {
        results.push({
          id: handoff.id,
          title: handoff.title,
          outcome: `skipped: ${claim.data?.error ?? "someone else took it"}`,
        });
        continue;
      }
      if (!options.json) console.log(`\n→ ${handoff.title}\n  in ${dir}\n`);
      const prompt = handoff.brief + SELF_REPORT_NOTE;
      const outcome = await runAgent(
        agentCommand(template, prompt),
        dir,
        prompt,
        timeoutMinutes * 60_000,
      );
      const summary =
        outcome.output.trim().slice(-3_500) ||
        "The agent finished without output.";
      const url = prUrlIn(outcome.output);
      const result: HandoffReport = {
        status: outcome.code === 0 ? "done" : "failed",
        summary,
      };
      if (url) {
        result.url = url;
      }
      const report = await api(
        handoffErrorSchema,
        session,
        "POST",
        `/api/project-import/handoffs/${handoff.id}/result`,
        JSON.stringify(result),
      );
      const label =
        outcome.code === 0 ? "done" : `failed (exit ${outcome.code})`;
      results.push({
        id: handoff.id,
        title: handoff.title,
        outcome: report.status < 400 ? label : `${label}, report not saved`,
      });
      if (!options.json)
        console.log(
          `\n${outcome.code === 0 ? "✓" : "✗"} ${handoff.title}: ${label}${url ? ` ${url}` : ""}`,
        );
    }

    if (!watch || Date.now() >= deadline) break;
    await new Promise((wait) => setTimeout(wait, 30_000));
  }

  if (options.json) {
    printJson({ ok: true, results });
  } else if (results.length === 0) {
    console.log(
      "Nothing queued. Queue work from your grid with “Fix with your agent”.",
    );
  }
  return results.some((result) => result.outcome.startsWith("failed")) ? 1 : 0;
}
