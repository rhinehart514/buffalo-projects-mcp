import { RECORD_LIMITS } from "@buffalo/schema";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { content } from "./format.js";
import { call, type Json } from "./hosted.js";

/**
 * What a person can do about a repo on someone else's project: a teammate's
 * is reached by joining their team, never by starting it again.
 */
export const TAKEN_HINT = `If it is a teammate's, ask them for their team's join link, then call buffalo.team_ask { kind: "join", link }; their projects come with the team.`;

/** The record's own refusal, when it gave one: { error, code }. */
const refusalSchema = z.object({ error: z.string(), code: z.string() });

/**
 * A refusal in the record's own words. A taken repo is final, so it never
 * reads as "conflict, retry" the way a generic 409 does.
 */
function refusal(message: string): string {
  const said = /Server said: (\{.*\})$/su.exec(message)?.[1];
  const parsed = said
    ? refusalSchema.safeParse(
        (() => {
          try {
            return JSON.parse(said);
          } catch {
            return null;
          }
        })(),
      )
    : null;
  if (!parsed?.success) {
    return message;
  }
  return parsed.data.code === "taken"
    ? `${parsed.data.error}. It is not on any project of your person's, so retrying or reading their projects won't help, and whose it is stays private. Tell your person. ${TAKEN_HINT}`
    : parsed.data.error;
}

/**
 * buffalo.start: bring a person's projects in from their own agent. Each
 * project is private, owned by the key's own person, and its repo and site
 * are read before the call returns, so its charts fill the same day.
 */

/** Projects in one call. Each reads its repo's twelve weeks, so a call stays short. */
export const START_MAX = 10;
/** No new project is begun after this long, so the call ends inside the server's limit. */
const START_BUDGET_MS = 20_000;
/** One start reads a repository's history; it may take longer than a plain call. */
const START_TIMEOUT_MS = 25_000;

const startItemSchema = z
  .object({
    clientId: z
      .string()
      .trim()
      .min(1)
      .max(RECORD_LIMITS.clientId)
      .describe(
        'Your stable id for this project, reused on retry: e.g. "github:owner/name". The same clientId never makes a second project.',
      ),
    name: z.string().trim().min(1).max(RECORD_LIMITS.nameLength),
    line: z
      .string()
      .trim()
      .max(RECORD_LIMITS.lineLength)
      .optional()
      .describe(
        "One line: what it is. Leave it out to use the repo's GitHub description.",
      ),
    repo: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .describe(
        "owner/name or a GitHub URL. Its last twelve weeks are read now.",
      ),
    site: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .describe("The project's public site (https://...). Checked now."),
  })
  .strict();

const startedSchema = z.looseObject({
  project: z.looseObject({
    id: z.string(),
    name: z.string(),
    line: z.string().optional(),
  }),
  started: z.boolean(),
  sources: z
    .array(
      z.looseObject({
        label: z.string(),
        history: z.string().nullable(),
        confirm: z
          .object({ code: z.string(), service: z.string(), place: z.string() })
          .nullable()
          .optional(),
        install: z.string().nullable().optional(),
      }),
    )
    .default([]),
});

type Outcome =
  | {
      clientId: string;
      projectId: string;
      name: string;
      line: string;
      started: boolean;
      sources: Json;
    }
  | { clientId: string; error: string };

const REPORT_IT =
  "If you can read it yourself, report its commits with buffalo.record (sourceId from buffalo.project) and they count for your person, marked as reported.";

/**
 * What a source's history means for the person, when it wasn't read now.
 * install: where our GitHub App is installed so a private repo is read.
 */
function historySays(
  history: string | null,
  confirm?: { code: string; service: string; place: string } | null,
  install?: string | null,
): string | null {
  if (history === "unconfirmed" && confirm) {
    return `Not confirmed yet: your person adds ${confirm.code} to ${confirm.place} on ${confirm.service}, then attach it again to check. Nothing is read or shown until then.`;
  }
  if (history === "nightly") {
    return "GitHub asked us to wait; tonight's read fills its twelve weeks. Nothing to do.";
  }
  if (history === "unreadable" && install) {
    return `GitHub doesn't show it publicly, so nothing is read from it yet. If it is private, your person can have it read: they install the Buffalo Projects GitHub app on it at ${install} (read-only, on only the repositories they pick), signed in to Buffalo Projects with a GitHub account that can read it, and then you attach it again with buffalo.attach. Its twelve weeks are read then and every night, for their project's own people only. If it was renamed or misspelled, attach the right address instead. Until then: ${REPORT_IT}`;
  }
  if (history === "unreadable") {
    return `GitHub doesn't show it publicly (private, renamed or misspelled), so no history is read from it. ${REPORT_IT}`;
  }
  if (confirm) {
    return `Read, and private to your person. Not shown to be theirs yet, so it counts for them alone and holds no address: they sign in to Buffalo Projects with the GitHub account it sits under, or add ${confirm.code} to ${confirm.place} on ${confirm.service} (gh repo edit --description, with their yes), then you attach it again with buffalo.attach to check. Nothing waits on this.`;
  }
  return null;
}

function nextStep(outcomes: Outcome[], remaining: string[]): string {
  const done = outcomes.filter(
    (o): o is Extract<Outcome, { projectId: string }> => "projectId" in o,
  );
  const parts: string[] = [];
  if (remaining.length) {
    parts.push(
      `${remaining.length} not reached yet: call buffalo.start again with the same list (clientIds make repeats safe) or only these: ${remaining.join(", ")}.`,
    );
  }
  if (outcomes.some((o) => "error" in o)) {
    parts.push(
      "Some weren't started; each error says why. Nothing else to call for those: tell your person.",
    );
  }
  const first = done[0];
  if (first && !remaining.length) {
    parts.push(
      `Done. Tell your person they're at /projects, private to them. To check one: buffalo.project { projectId: "${first.projectId}" } (${first.name}); record.measures holds the charts its sources fill.`,
    );
  }
  return parts.join(" ");
}

export function registerStartTool(server: McpServer): void {
  server.registerTool(
    "buffalo.start",
    {
      title: "Start projects",
      description: `Bring your person's projects into Buffalo Projects: up to ${START_MAX} per call, each with a name, one line, and optionally its GitHub repo and site, attached and read now so its charts (twelve weeks of commits, releases and deploys) fill today. Call buffalo.onboard first: it says which of their repos and sites are new, and start only the ones your person picked from that list, never your own pick, and never a sample or test project to see if it works. Each project is private and owned by your person; nothing becomes public. Idempotent by clientId. A repo already on one of their projects returns that project (started: false); one another project has shown to be its own is refused. A repo your person did not sign in to GitHub as the owner of is still read, and its sources entry says what shows it is theirs. A private repo comes back unreadable; when its sources entry carries install, that link is where your person installs the Buffalo Projects GitHub app so it is read, and its says gives the steps. If remaining is not empty, call again. You cannot publish or change a project's ownership or status.`,
      inputSchema: {
        projects: z.array(startItemSchema).min(1).max(START_MAX),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async (rawInput) => {
      const { projects } = z
        .object({ projects: z.array(startItemSchema).min(1).max(START_MAX) })
        .parse(rawInput);
      const began = Date.now();
      const outcomes: Outcome[] = [];
      const remaining: string[] = [];
      for (const item of projects) {
        if (Date.now() - began > START_BUDGET_MS) {
          remaining.push(item.clientId);
          continue;
        }
        try {
          const raw = await call("/api/projects", "start the project", {
            method: "POST",
            body: JSON.stringify(item),
            timeoutMs: START_TIMEOUT_MS,
          });
          const started = startedSchema.parse(raw);
          outcomes.push({
            clientId: item.clientId,
            projectId: started.project.id,
            name: started.project.name,
            line: started.project.line ?? "",
            started: started.started,
            sources: started.sources.map((source) => ({
              label: source.label,
              history: source.history,
              confirm: source.confirm ?? null,
              install: source.install ?? null,
              says: historySays(source.history, source.confirm, source.install),
            })),
          });
        } catch (error) {
          outcomes.push({
            clientId: item.clientId,
            error:
              error instanceof Error ? refusal(error.message) : String(error),
          });
        }
      }
      const next = nextStep(outcomes, remaining);
      // The plain line first: a host that draws no card shows it, not JSON.
      return content({ results: outcomes, remaining, next }, next || undefined);
    },
  );
}
