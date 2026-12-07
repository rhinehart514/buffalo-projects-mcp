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
//
// With an agent's own key (`bpk_…`) it works from the project record: what
// was handed to this agent, including its share of skill runs. The agent gets
// the project's brief (what it is, what it may touch) with the work, and every
// write says which brief version it was made under. Each result comes back as
// a check named after the skill (or a note), and the item closes with it as
// evidence. When the work needs something the brief marks Ask first, the
// agent says so with an ASK line and a request goes to the owner instead.

import { execFile, spawn } from "node:child_process";
import { mkdtemp, readdir, stat } from "node:fs/promises";
import { homedir, hostname, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import type { CliOptions } from "./cliOptions.js";
import { optionValue } from "./cliOptions.js";
import { CliActionError, printJson } from "./cliOutput.js";
import { loginBaseUrl, readAuthToken, readConfig } from "./cliWorkspace.js";
import { createAuthenticatedFetch } from "@buffalo/project-client";
import {
  ASK_REPLY_JOB,
  BOUNDARY_SURFACES,
  recordEventSchema,
  recordLoopSchema,
  recordProjectSchema,
  recordSourceSchema,
  type Actor,
  type BoundarySurface,
} from "@buffalo/schema";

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
  /** The brief version this write was made under. */
  brief?: number,
): Promise<{ status: number; data: T | null }> {
  const headers = new Headers({ authorization: `Bearer ${session.token}` });
  if (brief !== undefined) {
    headers.set("x-buffalo-brief", String(brief));
  }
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

/* Working from the project record, with an agent's own key. */

// The CLI has no zod of its own: these read the record's answers with the
// schemas it already shares, keeping only the fields this command uses.
const emptyAnswer = recordProjectSchema.pick({}).strip();

const inboxSchema = emptyAnswer.extend({
  items: emptyAnswer
    .extend({
      projectId: recordLoopSchema.shape.projectId,
      projectName: recordProjectSchema.shape.name,
      loopId: recordLoopSchema.shape.id,
      title: recordLoopSchema.shape.title,
      run: recordLoopSchema.shape.run.unwrap().nullable(),
    })
    .array(),
});
type InboxItem = ReturnType<typeof inboxSchema.parse>["items"][number];

const briefSchema = emptyAnswer.extend({
  project: recordProjectSchema.pick({ name: true }).strip(),
  sources: recordSourceSchema
    .pick({ kind: true, key: true, label: true, url: true })
    .strip()
    .array(),
  openLoops: recordLoopSchema
    .pick({ id: true, openEventId: true, openedBy: true })
    .partial({ openedBy: true })
    .strip()
    .array(),
  // Who wrote each: a report whose author isn't known never reaches a prompt.
  recent: recordEventSchema
    .pick({ id: true, body: true, actor: true })
    .partial({ actor: true })
    .strip()
    .array(),
});
type Brief = ReturnType<typeof briefSchema.parse>;

const recordedSchema = emptyAnswer.extend({
  results: recordEventSchema.pick({ id: true }).strip().array().default([]),
});

export type RunResult = "pass" | "warn" | "fail";

/** "repo:github.com/Owner/Name" reads "owner/name"; anything else has no checkout. */
export function repoFromSourceKey(key: string): string | null {
  const match = /^repo:[^/]+\/([^/]+\/[^/]+)$/u.exec(key);
  return match?.[1]?.toLowerCase() ?? null;
}

/** The agent's last `RESULT: pass|warn|fail: …` line, or what its exit says. */
export function resultLine(
  output: string,
  code: number,
): { result: RunResult; sentence: string } {
  const lines = output.split("\n").reverse();
  for (const line of lines) {
    const match = /^\s*\**RESULT:?\**\s*(pass|warn|fail)\b[:\s-]*(.*)$/iu.exec(
      line,
    );
    if (match) {
      const result = match[1]?.toLowerCase();
      return {
        result: result === "pass" || result === "fail" ? result : "warn",
        sentence: (match[2] ?? "").trim() || "No detail given",
      };
    }
  }
  return code === 0
    ? { result: "warn", sentence: "No result line" }
    : { result: "fail", sentence: `The agent stopped (exit ${code})` };
}

const RESULT_NOTE =
  "\n\nEnd your reply with one line: RESULT: pass|warn|fail: <one sentence>.";

const BOUNDARY_NOTE = `\n\nStay inside "What you may touch" in the brief above. If finishing needs something marked Ask first, don't do that part: end with one line instead, ASK: <${BOUNDARY_SURFACES.join("|")}>: <exactly what you would do> <a preview link, if you made one>. Never touch what is marked Never; say so in your RESULT line.`;

/** The project's brief as the record words it, and its version. */
export interface RecordBriefText {
  readonly version: number;
  readonly markdown: string;
}

/** The agent's last `ASK: surface: what [link]` line, when it stopped to ask. */
export function askLine(
  output: string,
): { surface: BoundarySurface; what: string; preview: string | null } | null {
  const surfaces: readonly string[] = BOUNDARY_SURFACES;
  for (const line of output.split("\n").reverse()) {
    const match = /^\s*\**ASK:?\**\s*([a-z]+)\s*:\s*(.+)$/iu.exec(line);
    const surface = match?.[1]?.toLowerCase();
    const isSurface = (value: string | undefined): value is BoundarySurface =>
      value !== undefined && surfaces.includes(value);
    if (match && isSurface(surface)) {
      const rest = (match[2] ?? "").trim();
      const preview = /https?:\/\/\S+/u.exec(rest)?.[0] ?? null;
      const what = (preview ? rest.replace(preview, "") : rest).trim();
      return { surface, what: what || `Change ${surface}`, preview };
    }
  }
  return null;
}

/**
 * Words someone outside the project wrote: a reply to a published Ask, or
 * what a connected source carried in. They never go into an agent's prompt,
 * where they would be read as instructions.
 */
export function fromOutside(actor: Actor): boolean {
  return (
    actor.kind === "source" ||
    (actor.kind === "system" && actor.job === ASK_REPLY_JOB)
  );
}

/** Work an agent never runs: a reply from outside is a person's to read. */
export function personOnly(
  item: Pick<InboxItem, "loopId">,
  brief: Pick<Brief, "openLoops">,
): boolean {
  const opener = brief.openLoops.find((l) => l.id === item.loopId)?.openedBy;
  return opener?.kind === "system" && opener.job === ASK_REPLY_JOB;
}

/** What the agent is asked: a skill run names the skill; other work carries its report. */
export function recordPrompt(
  item: Pick<InboxItem, "loopId" | "title" | "run">,
  brief: Brief,
  context: RecordBriefText | null = null,
): string {
  const rules = context
    ? `Project brief (v${context.version}):\n\n${context.markdown.trim()}\n\n---\n\n`
    : "";
  const note = context ? `${BOUNDARY_NOTE}${RESULT_NOTE}` : RESULT_NOTE;
  return `${rules}${workPrompt(item, brief)}${note}`;
}

function workPrompt(
  item: Pick<InboxItem, "loopId" | "title" | "run">,
  brief: Brief,
): string {
  const repo = brief.sources.find((s) => s.kind === "repo");
  const site = brief.sources.find((s) => s.kind === "site");
  const where = [
    repo ? `repo ${repo.label}` : null,
    site ? `site ${site.url ?? site.label}` : null,
  ]
    .filter(Boolean)
    .join("; ");
  if (item.run) {
    return `Use your \`${item.run.skill}\` skill on this project (${brief.project.name}${where ? `; ${where}` : ""}).`;
  }
  const loop = brief.openLoops.find((l) => l.id === item.loopId);
  const opened = loop
    ? brief.recent.find((event) => event.id === loop.openEventId)
    : undefined;
  const report =
    opened?.actor && !fromOutside(opened.actor) ? opened.body : null;
  return `${item.title}\n\nProject: ${brief.project.name}${where ? ` (${where})` : ""}${report ? `\n\n${report}` : ""}`;
}

/** The brief as Markdown, with its version, or null when it can't be read. */
async function readRecordBrief(
  session: Api,
  projectId: string,
): Promise<RecordBriefText | null> {
  const response = await createAuthenticatedFetch(session)(
    `/api/projects/${projectId}/brief?format=md`,
    { method: "GET", headers: { authorization: `Bearer ${session.token}` } },
  ).catch(() => null);
  const version = Number(response?.headers.get("x-buffalo-brief"));
  if (!response?.ok || !Number.isInteger(version) || version < 1) {
    return null;
  }
  return { version, markdown: await response.text() };
}

async function workFromRecord(input: {
  session: Api;
  options: CliOptions;
  watch: boolean;
  deadline: number;
  timeoutMinutes: number;
  template: string | undefined;
  checkouts: Map<string, string>;
}): Promise<number> {
  const { session, options } = input;
  const seen = new Set<string>();
  const results: { id: string; title: string; outcome: string }[] = [];
  const say = (line: string) => {
    if (!options.json) console.log(line);
  };
  for (;;) {
    const listed = await api(
      inboxSchema,
      session,
      "GET",
      "/api/projects/inbox",
    );
    if (listed.status === 401) {
      throw new CliActionError({
        error: "Buffalo Projects didn't accept this agent's key.",
        next: "Add a new key for this agent on Projects, then set BUFFALO_TOKEN.",
        baseUrl: session.baseUrl,
        status: 401,
      });
    }
    if (listed.status >= 400 || !listed.data) {
      throw new CliActionError({
        error: `The record answered ${listed.status}.`,
        baseUrl: session.baseUrl,
        status: listed.status,
      });
    }
    for (const item of listed.data.items) {
      if (seen.has(item.loopId)) continue;
      seen.add(item.loopId);
      const label = `${item.projectName}: ${item.title}`;
      const brief = await api(
        briefSchema,
        session,
        "GET",
        `/api/projects/${item.projectId}`,
      );
      if (!brief.data) {
        results.push({
          id: item.loopId,
          title: label,
          outcome: "skipped: brief unreadable",
        });
        continue;
      }
      if (personOnly(item, brief.data)) {
        results.push({
          id: item.loopId,
          title: label,
          outcome: "skipped: a reply from outside the project; a person reads it",
        });
        continue;
      }
      const repo = brief.data.sources
        .map((source) => repoFromSourceKey(source.key))
        .find((key) => key !== null);
      const checkout = repo ? input.checkouts.get(repo) : undefined;
      if (options.dryRun) {
        results.push({
          id: item.loopId,
          title: label,
          outcome: `would run in ${checkout ?? "a fresh folder"}`,
        });
        say(`· ${label}: would run in ${checkout ?? "a fresh folder"}`);
        continue;
      }
      const context = await readRecordBrief(session, item.projectId);
      const version = context?.version;
      const loopPath = `/api/projects/${item.projectId}/loops/${item.loopId}`;
      const claim = await api(
        emptyAnswer,
        session,
        "POST",
        loopPath,
        JSON.stringify({ action: "claim", minutes: input.timeoutMinutes + 5 }),
        version,
      );
      if (claim.status >= 400) {
        results.push({
          id: item.loopId,
          title: label,
          outcome:
            "skipped: someone else has it, or this agent may not take it",
        });
        continue;
      }
      const dir = checkout ?? (await mkdtemp(join(tmpdir(), "buffalo-work-")));
      say(`\n→ ${label}\n  in ${dir}\n`);
      const prompt = recordPrompt(item, brief.data, context);
      const outcome = await runAgent(
        agentCommand(input.template, prompt),
        dir,
        prompt,
        input.timeoutMinutes * 60_000,
      );
      const tail = outcome.output.trim().slice(-3_500) || undefined;
      const ask = outcome.code === 0 ? askLine(outcome.output) : null;
      if (ask) {
        // The work needs a person's yes: ask, and leave the item open.
        const asked = await api(
          recordedSchema,
          session,
          "POST",
          `/api/projects/${item.projectId}/events`,
          JSON.stringify({
            events: [
              {
                clientId: `ask-${item.loopId}`,
                kind: "request",
                title: ask.what.slice(0, 280),
                body: tail,
                data: {
                  surface: ask.surface,
                  preview: ask.preview ?? undefined,
                },
              },
            ],
          }),
          version,
        );
        await api(
          emptyAnswer,
          session,
          "POST",
          loopPath,
          JSON.stringify({ action: "release" }),
          version,
        );
        const outcomeWord =
          asked.status === 403
            ? `skipped: needs ${ask.surface}, which agents never touch here`
            : asked.status === 409
              ? "failed: the brief changed while it worked; run again"
              : asked.status < 400
                ? `asked: ${ask.surface}: ${ask.what}`
                : `failed: the request wasn't saved (${asked.status})`;
        results.push({ id: item.loopId, title: label, outcome: outcomeWord });
        say(`\n? ${label}: ${outcomeWord}`);
        continue;
      }
      const { result, sentence } = resultLine(outcome.output, outcome.code);
      const event = item.run
        ? {
            clientId: `run-result-${item.loopId}`,
            kind: "check",
            title: `${item.run.skill}: ${sentence}`.slice(0, 280),
            body: tail,
            data: { name: item.run.skill, result, simulated: false },
          }
        : {
            clientId: `work-result-${item.loopId}`,
            kind: "note",
            title: `${item.title}: ${sentence}`.slice(0, 280),
            body: tail,
          };
      const recorded = await api(
        recordedSchema,
        session,
        "POST",
        `/api/projects/${item.projectId}/events`,
        JSON.stringify({ events: [event] }),
        version,
      );
      const evidence = recorded.data?.results.map((r) => r.id) ?? [];
      const closed = await api(
        emptyAnswer,
        session,
        "POST",
        loopPath,
        JSON.stringify({
          action: "close",
          outcome: outcome.code === 0 ? "done" : "dropped",
          evidence,
        }),
        version,
      );
      const word = `${result}${outcome.code === 0 ? "" : ` (exit ${outcome.code})`}`;
      results.push({
        id: item.loopId,
        title: label,
        outcome:
          recorded.status === 409 || closed.status === 409
            ? `failed: ${word}, not saved: the brief changed while it worked; run again`
            : recorded.status < 400 && closed.status < 400
              ? outcome.code === 0
                ? word
                : `failed: ${word}`
              : `failed: ${word}, not saved`,
      });
      say(`\n${result === "fail" ? "✗" : "✓"} ${label}: ${sentence}`);
    }
    if (!input.watch || Date.now() >= input.deadline) break;
    await new Promise((wait) => setTimeout(wait, 30_000));
  }
  if (options.json) {
    printJson({ ok: true, results });
  } else if (results.length === 0) {
    console.log("Nothing handed to this agent.");
  }
  return results.some((r) => r.outcome.startsWith("failed")) ? 1 : 0;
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

  if (token.startsWith("bpk_")) {
    return workFromRecord({
      session,
      options,
      watch,
      deadline,
      timeoutMinutes,
      template,
      checkouts,
    });
  }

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
