import {
  createAuthenticatedFetch,
  listProjects,
  recordRoutes,
} from "@buffalo/project-client";
import {
  RECORD_LIMITS,
  recordEventSchema,
  recordIdSchema,
  type EventInput,
} from "@buffalo/schema";
import { readCliSession, updateCliSession } from "./cliSession.js";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { CliOptions } from "./cliOptions.js";
import {
  hostedActionError,
  notConnectedError,
  ok,
  printJson,
  printJsonOr,
  printUsageError,
} from "./cliOutput.js";
import {
  connect,
  cwdPath,
  folderProject,
  projectIdFor,
  readState,
  rememberProject,
  whichProjectError,
} from "./cliWorkspace.js";
import { recordBriefCommand } from "./recordBrief.js";

const execFileAsync = promisify(execFile);

interface Session {
  baseUrl: string;
  token: string;
}

function isErrnoException(value: unknown): value is NodeJS.ErrnoException {
  return value instanceof Error && "code" in value;
}

/** POST /api/projects/:id/events. Idempotent by each event's clientId. */
export function recordEvents(
  session: Session,
  projectId: string,
  events: EventInput[],
): Promise<Response> {
  return createAuthenticatedFetch(session)(recordRoutes.events(projectId), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ events }),
  });
}

/** `buffalo log`: a note on the project's timeline. */
export async function logWork(
  title: string,
  options: CliOptions,
): Promise<number> {
  const trimmed = title.trim();
  if (!trimmed) {
    printUsageError(
      options,
      'Missing note. Try: buffalo log "shipped the onboarding flow".',
    );
    return 1;
  }

  const session = await connect(options);
  if (!session) {
    throw notConnectedError();
  }
  const projectId = await projectIdFor(options);
  if (!projectId) {
    throw await whichProjectError(session);
  }

  const response = await recordEvents(session, projectId, [
    {
      clientId: `cli:${randomUUID()}`,
      kind: "note",
      title: trimmed.slice(0, RECORD_LIMITS.title),
      body: options.note?.slice(0, RECORD_LIMITS.body),
    },
  ]);

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw hostedActionError(
      response,
      "note this on the project",
      session.baseUrl,
      detail || undefined,
    );
  }

  printJsonOr(
    options,
    { ok: true, logged: { title: trimmed, note: options.note, projectId } },
    () => ok("noted on the project", [trimmed]),
  );
  return 0;
}

const timelineSchema = recordEventSchema
  .pick({})
  .strip()
  .extend({
    events: recordEventSchema
      .pick({ id: true, kind: true, title: true, body: true, at: true })
      .strip()
      .array(),
  });
type TimelineEvent = ReturnType<typeof timelineSchema.parse>["events"][number];

/** The project's timeline, newest first; null on any failure. */
async function readEvents(
  session: Session,
  projectId: string,
  limit: number,
): Promise<TimelineEvent[] | null> {
  try {
    const response = await createAuthenticatedFetch(session)(
      recordRoutes.events(projectId, {
        limit: Math.min(200, Math.max(1, limit)),
      }),
    );
    return response.ok
      ? timelineSchema.parse(await response.json()).events
      : null;
  } catch {
    return null;
  }
}

/** Relative-time label kept short for terminal + context lines. */
function eventWhen(event: TimelineEvent): string {
  const date = new Date(event.at);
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
// fail quiet and always exit 0: a memory read may never block a session.
export async function contextCommand(options: CliOptions): Promise<number> {
  const session = await connect(options);
  if (!session) {
    if (options.json) {
      printJson({ ok: false, error: "not_connected" });
    }
    return 0;
  }

  const limit = options.limit && options.limit > 0 ? options.limit : 15;
  const projectId = await projectIdFor(options);
  const [read, events] = await Promise.all([
    listProjects(session).catch(() => null),
    projectId ? readEvents(session, projectId, limit) : null,
  ]);
  const projects = read ?? [];
  const recent = events ?? [];

  if (options.json) {
    const answer = { ok: true, projects, projectId, recent };
    printJson(read ? answer : { ...answer, projectsUnread: true });
    return 0;
  }

  const lines: string[] = [
    "# Buffalo Projects: this builder's record (memory)",
    "What already happened, for context. Build on it; don't redo what's already done.",
    'Note something with `buffalo log "<what>"`; search the project with `buffalo recall "<topic>"`.',
  ];
  if (!read) {
    lines.push("", "(Your projects could not be read just now.)");
  }
  if (projects.length) {
    lines.push("", "## Projects");
    for (const project of projects.slice(0, 8)) {
      lines.push(
        `- ${project.name} [${project.id}]${project.id === projectId ? " (this folder)" : ""}${project.line ? `: ${project.line}` : ""}`,
      );
    }
  }
  if (recent.length) {
    lines.push("", "## Recently on this project");
    for (const event of recent.slice(0, limit)) {
      const when = eventWhen(event);
      lines.push(`- ${event.title}${when ? ` (${when})` : ""} [${event.kind}]`);
    }
  }
  if (read && !projects.length && !recent.length) {
    lines.push("", "(Nothing recorded yet: this is a fresh record.)");
  }
  if (projects.length && !projectId) {
    lines.push(
      "",
      "This folder isn't linked to a project: `buffalo setup --project <id>` links it and writes .buffalo/context.md.",
    );
  }
  console.log(lines.join("\n"));
  return 0;
}

// "Have I done this before?": search this project's timeline. A term-overlap
// rank over its recent events; no server search needed.
export async function recallCommand(
  query: string,
  options: CliOptions,
): Promise<number> {
  const trimmed = query.trim();
  if (!trimmed) {
    printUsageError(options, 'Missing query. Try: buffalo recall "auth flow".');
    return 1;
  }
  const session = await connect(options);
  if (!session) {
    throw notConnectedError();
  }
  const projectId = await projectIdFor(options);
  if (!projectId) {
    throw await whichProjectError(session);
  }

  const all = (await readEvents(session, projectId, 200)) ?? [];
  const terms = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
  const max = options.limit && options.limit > 0 ? options.limit : 8;
  const matches = all
    .map((event) => {
      const hay = `${event.title} ${event.body ?? ""}`.toLowerCase();
      const score = terms.reduce(
        (sum, t) => (hay.includes(t) ? sum + 1 : sum),
        0,
      );
      return { event, score };
    })
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, max);

  if (options.json) {
    printJson({
      ok: true,
      query: trimmed,
      matches: matches.map((m) => m.event),
    });
    return 0;
  }
  if (!matches.length) {
    console.log(`Nothing on this project matches "${trimmed}".`);
    return 0;
  }
  console.log(`\n  On this project, matching "${trimmed}":`);
  for (const { event } of matches) {
    const when = eventWhen(event);
    console.log(`  • ${event.title}${when ? ` (${when})` : ""}`);
    if (event.body) {
      console.log(`    ${event.body.slice(0, 120)}`);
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
  const session = await connect(options);
  const projectId = await projectIdFor(options);
  if (!session || !projectId) {
    if (options.json) {
      printJson({
        ok: false,
        error: session ? "no_project" : "not_connected",
      });
    }
    return 0;
  }

  let lastSha: string | undefined;
  const branch = await currentGitBranch();
  try {
    const marker = await readCliSession();
    lastSha =
      branch && marker.branch === branch
        ? recordIdSchema.safeParse(marker.lastSha).data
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
      const res = await recordEvents(session, projectId, [
        {
          clientId: `commit:${commit.sha}`,
          kind: "commit",
          title: commit.subject.slice(0, RECORD_LIMITS.title),
        },
      ]);
      if (!res.ok) {
        break;
      }
      logged += 1;
      lastSuccessfulSha = commit.sha;
    } catch {
      // Stop at the first gap. The clientId makes the successful prefix safe to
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
      // because the record dedupes by clientId.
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
// memory (and, in a folder with a project, writes its notes), Stop records the
// session's commits. Merges into existing settings without clobbering other
// hooks. `--git` also installs a post-commit hook.
const HOOK_SESSION_START = "buffalo context";
const HOOK_STOP = "buffalo log-session --quiet";
const HOOK_BRIEF = "buffalo brief --quiet";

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

interface HooksWritten {
  settings: string;
  gitHook: boolean;
  brief: boolean;
}

/** Merge the hooks into Claude Code's settings; null when they can't be read safely. */
async function writeHooks(options: CliOptions): Promise<HooksWritten | null> {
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
      return null;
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
  const projectLinked = Boolean(
    options.project ?? (await readState())?.projectId,
  );
  if (projectLinked) {
    ensure("SessionStart", HOOK_BRIEF, 10);
  }

  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(settings, null, 2)}\n`, "utf8");

  const gitHook = options.git ? await installGitHook() : false;
  return { settings: path, gitHook, brief: projectLinked };
}

function hookLines(written: HooksWritten): string[] {
  return [
    `Claude Code settings: ${written.settings}`,
    "SessionStart → your record is injected as memory",
    ...(written.brief
      ? [
          "SessionStart → .buffalo/context.md is rewritten with the project's notes and what moves its Stage next",
        ]
      : [
          "Notes hook skipped: this folder isn't linked to a project (run `buffalo setup`)",
        ]),
    "Stop → this session's commits join the project's timeline",
    ...(written.gitHook
      ? ["git post-commit → commits log on every commit"]
      : []),
  ];
}

async function installHooks(options: CliOptions): Promise<number> {
  if (options.project) {
    await rememberProject(options.project);
  }
  const written = await writeHooks(options);
  if (!written) {
    return 1;
  }
  if (options.json) {
    printJson({ ok: true, ...written });
    return 0;
  }
  ok("Buffalo self-loop hooks installed", [
    ...hookLines(written),
    "Restart your Claude Code session to activate.",
  ]);
  return 0;
}

const CONTEXT_IMPORT = "@.buffalo/context.md";

/** Claude Code reads CLAUDE.md, and an @ line pulls the notes in with it. */
async function importBriefInClaudeMd(): Promise<
  "added" | "present" | "created"
> {
  const path = cwdPath("CLAUDE.md");
  let existing: string | null = null;
  try {
    existing = await readFile(path, "utf8");
  } catch {
    existing = null;
  }
  if (existing?.split("\n").some((line) => line.trim() === CONTEXT_IMPORT)) {
    return "present";
  }
  await writeFile(
    path,
    existing
      ? `${existing.replace(/\n*$/u, "")}\n\n${CONTEXT_IMPORT}\n`
      : `${CONTEXT_IMPORT}\n`,
    "utf8",
  );
  return existing === null ? "created" : "added";
}

/**
 * `buffalo setup`: everything an agent in this folder needs, in one command.
 * Links the folder to its project (from --project, .buffalo/state.json or the
 * repo's origin on the record), writes its notes to .buffalo/context.md,
 * imports it from CLAUDE.md, and adds the Claude Code hooks that keep both
 * current.
 */
export async function setupCommand(options: CliOptions): Promise<number> {
  const session = await connect(options);
  if (!session) {
    throw notConnectedError();
  }
  const found = await folderProject(session, options);
  if (!found) {
    throw await whichProjectError(session);
  }
  await rememberProject(found.projectId);
  await recordBriefCommand(
    [],
    { ...options, json: false, quiet: true, dryRun: false },
    session,
    found.projectId,
  );
  const claudeMd = await importBriefInClaudeMd();
  const written = await writeHooks({ ...options, project: found.projectId });
  if (!written) {
    return 1;
  }
  if (options.json) {
    printJson({
      ok: true,
      projectId: found.projectId,
      linkedFrom: found.from,
      context: ".buffalo/context.md",
      claudeMd,
      ...written,
    });
    return 0;
  }
  ok(`This folder is set up for project ${found.projectId}`, [
    found.from === "git-remote"
      ? "Linked by this repo's origin; saved in .buffalo/state.json"
      : "Linked in .buffalo/state.json",
    "Wrote .buffalo/context.md: the project's notes and what moves its Stage next",
    claudeMd === "present"
      ? "CLAUDE.md already imports it"
      : `CLAUDE.md ${claudeMd === "created" ? "created" : "now"} imports it (${CONTEXT_IMPORT})`,
    ...hookLines(written),
    "Other agents (Codex, Cursor): point them at .buffalo/context.md.",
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
      for (const event of Object.keys(hooks)) {
        const groups = hooks[event];
        if (Array.isArray(groups)) {
          hooks[event] = groups.filter(
            (group) =>
              // Every `buffalo …` hook, including ones older versions installed.
              !group.hooks?.some((hook) =>
                hook.command?.startsWith("buffalo "),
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
