import { hostedRequestError } from "@buffalo/project-client";
import { projectTemplateTypes } from "@buffalo/projectmd";
import type { CliOptions } from "./cliOptions.js";

export function usage(): string {
  return [
    "Buffalo CLI",
    "",
    "Usage:",
    "  buffalo check [path] [--url <url>] [--days <n>] [--markdown] [--json]   (no account: stage, site health, what shipped, one next step)",
    "  buffalo check --all [dir] [--days <n>] [--json]   (every project under dir, one row each)",
    '  buffalo work [--watch] [--dry-run] [--agent "<cmd {prompt}>"] [--roots a,b]   (do the work queued on your grid with Claude Code here)',
    "  buffalo skills sync [--dir <path>] [--dry-run] [--json]   (tell your team what your agents can do: SKILL.md names and descriptions only, never the instructions)",
    "  buffalo skills list [--json]   (what Buffalo Projects has of yours)",
    "  buffalo init [--template <type>] [--json]",
    "  buffalo new --from <example-id> [--json]",
    "  buffalo login [--json]",
    "  buffalo auth [--json]",
    "  buffalo config [get <key> | set <key> <value>] [--json]",
    "  buffalo lint [project.md] [--json]",
    "  buffalo add evidence <file-or-url> [--caption <text>] [--milestone <id>] [--json]",
    "  buffalo add milestone <title> [--note <text>] [--json]   (edits LOCAL project.md only — does not touch your record)",
    "  buffalo log <what you shipped> [--note <text>] [--project <id>] [--json]   (persists to your record — the verb that actually publishes work)",
    "  buffalo record [--days <n>] [--save] [--markdown] [--json]",
    "  buffalo context [--limit <n>] [--json]            (your record as agent memory)",
    "  buffalo recall <query> [--limit <n>] [--json]     (ask your past work)",
    "  buffalo log-session [--project <id>] [--json]     (log this session's commits)",
    "  buffalo hooks install|uninstall [--global] [--git] [--json]  (self-loop)",
    "",
    "Project model (uses the Project in .buffalo/state.json, or --project <id>):",
    "  buffalo brief [--budget <chars>] [--json]          (goals, parts, moves, who else is working)",
    "  buffalo focus [summary] [--json]                   (report this session; print only what changed)",
    "  buffalo brief --since <auto|revision|ISO time> [--model-only] [--json]   (print only what changed; nothing when nothing did)",
    "  buffalo context --write [--path .buffalo/context.md] [--budget <chars>] [--gitignore] [--dry-run] [--quiet] [--json]",
    "                                                     (the Project's live context as a file any agent can read; unchanged = not rewritten)",
    '  buffalo goal set <id> "<title>" --target <n> --unit <unit> [--by YYYY-MM-DD] [--current <n>]',
    "  buffalo goal observe <id> <value>",
    '  buffalo part set <id> "<name>" [--progress <0-100>] [--state <text>] [--gap <text>]... [--goal <id>]...',
    '  buffalo move add "<text>" --goal <id> [--why <text>]',
    "  buffalo move done|drop <id>",
    "  buffalo agent connect claude-routine --routine <id> --token <t> [--repo owner/name] [--label <name>]",
    "  buffalo agent connect cursor --key <k> [--repo owner/name] [--label <name>]",
    "  buffalo agent list [--json]",
    "  buffalo task request <moveId> [--agent <connectionId>] [--repo owner/name] [--note <text>]",
    "  buffalo task list [--json]                         (syncs your started tasks first)",
    "  buffalo task start|cancel|accept|reject <taskId> [--note <text>]",
    "  buffalo task returned <taskId> <prUrl> [--note <summary>]",
    "",
    "  buffalo export mentor-update|profile-draft|json [--json]",
    "  buffalo scan [--days <n>] [--dry-run] [--yes] [--json]",
    "  buffalo capture [--days <n>] [--accept <id,id|all>] [--json]",
    "  buffalo diff [--remote <path>] [--json]",
    "  buffalo preview [--json]",
    "  buffalo push [--remote <path>] [--force] [--json]",
    "  buffalo pull [--remote <path>] [--force] [--json]",
    "  buffalo status [--json]",
    "  buffalo ci [--push] [--json]",
    "  buffalo examples <type> [--json]",
    "",
    "When agents pull the Project (installed by `buffalo hooks install`):",
    "  moment                what is pulled                                   why",
    "  SessionStart          buffalo brief (budgeted, full)                   start with goals, parts, moves, who else is here",
    "  UserPromptSubmit      buffalo focus + brief --since auto --model-only  report focus; hear only what changed (silent if nothing)",
    "  PreCompact            buffalo context --write --quiet                  the file is fresh before the summary is made",
    "  PostCompact           buffalo brief                                    reload the live model once context is trimmed",
    "  Stop                  buffalo log-session --quiet                      this session's commits join your record",
    "",
    `Template types: ${projectTemplateTypes.join(", ")}`,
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

/** Optional public profile URL — returned only as a shareable output pointer. */
export function publicPageUrl(baseUrl: string, handle: string): string {
  return `${displayUrl(baseUrl)}/b/${handle}`;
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

/** Convert a failed hosted response into a stable CLI error contract. */
export function hostedActionError(
  response: { status: number; headers: { get(name: string): string | null } },
  action: string,
  baseUrl: string,
  detail?: string,
): CliActionError {
  const classified = hostedRequestError(response, action, detail);
  const host = displayUrl(baseUrl);
  if (classified.kind === "unauthorized") {
    return new CliActionError({
      error: "Not connected to Buffalo Projects.",
      next: "Your saved login was rejected — run `buffalo login` again or set a fresh BUFFALO_TOKEN.",
      status: classified.status,
      baseUrl: host,
    });
  }

  const next =
    classified.kind === "firewall"
      ? 'A bot-protection rule is blocking API clients — set Buffalo\'s bot_protection rule to "log" (see the MCP README), then retry.'
      : classified.kind === "rate_limited"
        ? "Wait a few seconds and retry."
        : classified.kind === "server"
          ? "Buffalo had a server error — retry shortly."
          : "Retry shortly; if it persists, check your connection and Buffalo status.";
  return new CliActionError({
    error: classified.message,
    next,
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
