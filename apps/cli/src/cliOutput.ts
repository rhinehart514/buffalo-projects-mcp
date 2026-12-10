import {
  type HostedFailureKind,
  hostedRequestError,
} from "@buffalo/project-client";
import type { CliOptions } from "./cliOptions.js";

export function usage(): string {
  return [
    "Buffalo CLI: your projects' record, for you and the agents you work with.",
    "",
    "Start here, in order:",
    "  1. buffalo login    sign in through the browser, once per machine",
    "  2. buffalo check    no account needed: this folder's stage, site health, what shipped, one next step",
    "  3. buffalo setup    in a project's folder: link it, write .buffalo/context.md (the brief your agents read) and add the Claude Code hooks",
    "",
    "Every command:",
    "  buffalo check [path] [--url <url>] [--days <n>] [--markdown] [--json]   (no account: stage, site health, what shipped, one next step)",
    "  buffalo check --all [dir] [--days <n>] [--json]   (every project under dir, one row each)",
    "  buffalo setup [--project <id>] [--global] [--git] [--json]   (link this folder, write the brief, add the hooks; the project comes from --project, .buffalo/state.json or this repo's origin)",
    '  buffalo work [--watch] [--dry-run] [--agent "<cmd {prompt}>"] [--roots a,b]   (do the work handed to you on the record, with Claude Code here)',
    "  buffalo skills sync [--dir <path>] [--dry-run] [--json]   (with an agent's own key: tell your team what that agent can do, SKILL.md names and descriptions only, never the instructions)",
    "  buffalo skills list [--json]   (the skills each agent on your projects reported)",
    "  buffalo login [--json]",
    "  buffalo auth [--json]",
    "  buffalo config [get <key> | set <key> <value>] [--json]",
    "  buffalo scan [--days <n>] [--dry-run] [--yes] [--json]",
    "",
    "On the project record (the project is --project <id>, else the folder's link from buffalo setup):",
    "  buffalo brief [--path .buffalo/context.md] [--dry-run] [--quiet] [--json]   (the brief, as a file every agent here reads)",
    "  buffalo log <what happened> [--note <text>] [--json]   (a note on the project's timeline)",
    "  buffalo recall <query> [--limit <n>] [--json]          (search the project's timeline)",
    "  buffalo context [--limit <n>] [--json]                 (your projects, with their ids, and this one's recent timeline, as agent memory)",
    "  buffalo log-session [--json]                           (this session's commits join the timeline)",
    "  buffalo hooks install|uninstall [--global] [--git] [--json]",
    "",
    "Hooks `buffalo setup` and `buffalo hooks install` add to Claude Code:",
    "  SessionStart          buffalo context, and buffalo brief --quiet when the folder has a project",
    "  Stop                  buffalo log-session --quiet",
    "",
    "Agents that speak MCP connect to https://buffaloprojects.com/api/agent/mcp and sign in in the browser; no key to paste.",
  ].join("\n");
}

export function printJson<T>(value: T): void {
  console.log(JSON.stringify(value, null, 2));
}

export function printJsonOr<T>(
  options: Pick<CliOptions, "json">,
  value: T,
  renderText: () => void,
): void {
  if (options.json) {
    printJson(value);
    return;
  }
  renderText();
}

// Machine output bypasses these confirmations so piped JSON stays parseable.
export function ok(title: string, details: string[] = []): void {
  console.log(`\n  ✓ ${title}`);
  for (const detail of details) {
    console.log(`    ${detail}`);
  }
}

/** Strip protocol/trailing slash so a URL reads cleanly on a terminal line. */
export function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/\/+$/, "");
}

export function loginRequiredMessage(): string {
  return [
    "Not logged in.",
    "Run `buffalo login` to connect your Buffalo Projects account, or set BUFFALO_TOKEN for CI/MCP.",
  ].join(" ");
}

/** A hosted failure with a human next action and stable JSON fields. */
export class CliActionError extends Error {
  readonly next?: string;
  readonly status?: number;
  readonly baseUrl?: string;

  constructor(opts: {
    error: string;
    next?: string;
    status?: number;
    baseUrl?: string;
  }) {
    super(opts.error);
    this.name = "CliActionError";
    this.next = opts.next;
    this.status = opts.status;
    this.baseUrl = opts.baseUrl;
  }
}

/** No usable token in env, keychain, or config — nothing was attempted. */
export function notConnectedError(baseUrl?: string): CliActionError {
  return new CliActionError({
    error: "Not connected to Buffalo Projects.",
    next: "Run `buffalo login` or set BUFFALO_TOKEN.",
    baseUrl: baseUrl ? displayUrl(baseUrl) : undefined,
  });
}

/** What to do next, by what kind of failure it was. */
const NEXT_AFTER: Readonly<Record<HostedFailureKind, string>> = {
  unauthorized:
    "Your login works, but this act isn't yours to do here (a person's call, or a boundary on the project). Ask the project's owner.",
  not_found:
    "Check the project id: `buffalo context` lists your projects with their ids.",
  invalid: "Fix what the server named and run the command again.",
  conflict: "It changed since you read it: run the command again.",
  firewall:
    'A bot-protection rule is blocking API clients — set Buffalo\'s bot_protection rule to "log" (see the MCP README), then retry.',
  rate_limited: "Wait a few seconds and retry.",
  server: "Buffalo had a server error — retry shortly.",
  unknown:
    "Retry shortly; if it persists, check your connection and Buffalo status.",
};

/** Convert a failed hosted response into a stable CLI error contract. */
export function hostedActionError(
  response: { status: number; headers: { get(name: string): string | null } },
  action: string,
  baseUrl: string,
  detail?: string,
): CliActionError {
  const classified = hostedRequestError(response, action, detail);
  const host = displayUrl(baseUrl);
  // 401 is a bad login; 403 is a working login this act isn't allowed for.
  if (classified.status === 401) {
    return new CliActionError({
      error: "Not connected to Buffalo Projects.",
      next: "Your saved login was rejected — run `buffalo login` again or set a fresh BUFFALO_TOKEN.",
      status: classified.status,
      baseUrl: host,
    });
  }

  return new CliActionError({
    error: classified.message,
    next: NEXT_AFTER[classified.kind],
    status: classified.status,
    baseUrl: host,
  });
}

export function usageResult(
  message = "Invalid Buffalo CLI command or arguments.",
): { ok: false; error: string; usage: string } {
  return { ok: false, error: message, usage: usage() };
}

export function printUsageError(options: CliOptions, message?: string): void {
  const result = usageResult(message);
  if (options.json) {
    printJson(result);
    return;
  }
  console.error(result.usage);
}
