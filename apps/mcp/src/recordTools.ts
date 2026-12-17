import {
  agentEventInputSchema,
  agentEventKindSchema,
  changesCursorSchema,
  keyConnectorSchema,
  sourceKindSchema,
} from "@buffalo/schema";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { resolveBaseUrl } from "./context.js";
import { content } from "./format.js";
import { registerFundingTools } from "./fundingTools.js";
import { registerHandoffTools } from "./handoffTools.js";
import { call, jsonSchema, projectIdInputSchema, type Json } from "./hosted.js";
import { busiestRow, leanAgents, leanPortfolio, leanRecord } from "./lean.js";
import { nowItemSchema, nowOf, nowSummary } from "./nowRead.js";
import { registerNowTool } from "./nowTool.js";
import { registerOnboardTool } from "./onboardTool.js";
import { registerStartTool } from "./startTool.js";
import { registerTeamTools } from "./teamTools.js";
import { registerWeekTools } from "./weekTools.js";
import { withYourMove } from "./yourMove.js";

/**
 * The project record for agents: four tools over one shared record, plus
 * funding. Every write is idempotent by clientId, attributed to this key, and
 * private.
 */

/**
 * The rule every record tool restates. Kept to one sentence: the server's
 * instructions carry the full version once, and ten copies of a paragraph
 * cost an agent's context more than they teach it.
 */
const RECORD_RULE =
  "Private and attributed to this key; you cannot publish or change a project's ownership or status.";

/** What a changes read returns, kept as JSON for the agent. */
const changesReadSchema = z.object({
  changes: z.array(z.json()),
  cursor: z.string().nullable(),
  more: z.boolean(),
});

/** The brief route's answer: only the Markdown rides along to the agent. */
const briefReadSchema = z.looseObject({ markdown: z.string() });

/** The agent help route's answer; only `agentHelp` rides along. */
const agentHelpReadSchema = z.object({ agentHelp: z.json() });

interface RecordTool<Schema extends z.ZodObject<z.ZodRawShape>> {
  readonly name: string;
  readonly title: string;
  readonly readOnly: boolean;
  readonly description: string;
  readonly schema: Schema;
  readonly handler: (input: z.output<Schema>) => Promise<Json>;
  /** A line read before the JSON, when the result has one. */
  readonly summarize?: (result: Json) => string | undefined;
  /** The MCP App a host draws the result in, when there is one. */
  readonly appUri?: string;
}

function register<Schema extends z.ZodObject<z.ZodRawShape>>(
  server: McpServer,
  tool: RecordTool<Schema>,
): void {
  server.registerTool(
    tool.name,
    {
      title: tool.title,
      description: tool.description,
      inputSchema: tool.schema.shape,
      annotations: tool.readOnly
        ? { readOnlyHint: true }
        : { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      _meta: tool.appUri
        ? { ui: { resourceUri: tool.appUri, visibility: ["model", "app"] } }
        : undefined,
    },
    async (rawInput) => {
      const result = await tool.handler(tool.schema.parse(rawInput));
      return content(result, tool.summarize?.(result));
    },
  );
}

const portfolioSchema = z.looseObject({
  projects: z
    .array(
      z.looseObject({
        project: z.looseObject({ id: z.string(), name: z.string() }),
        state: z
          .looseObject({ activity: z.array(z.number()).optional() })
          .optional(),
      }),
    )
    .default([]),
});

/**
 * The portfolio with the next call spelled out, so a new agent's first result
 * is never a bare empty list: it says where projects come from, or which
 * project to read first.
 */
function withNext(raw: Json): Json {
  const parsed = portfolioSchema.safeParse(raw);
  if (!parsed.success) {
    return raw;
  }
  // The project that moved most, so the first read is never an empty one.
  const first = busiestRow(parsed.data.projects)?.project;
  const site = resolveBaseUrl().replace(/\/+$/u, "");
  const next = first
    ? `Read a project before working on it: buffalo.project { projectId: "${first.id}" } (${first.name}) returns its record, its owners' notes and what moves its Stage next.`
    : `No projects reach this key yet. To bring your person's projects in, call buffalo.onboard with their repos and sites, then buffalo.start with the ones they pick; they can also add one at ${site}/projects. If they have projects, this key was limited to ones that are gone; see ${site}/agents.`;
  return jsonSchema.parse({ ...parsed.data, next });
}

export const RECORD_TOOL_NAMES = [
  "buffalo.project",
  "buffalo.onboard",
  "buffalo.start",
  "buffalo.record",
  "buffalo.attach",
  "buffalo.connect",
  "buffalo.update",
] as const;

const connectLinksSchema = z.looseObject({
  connectLinks: z.record(z.string(), z.string()),
});

/** What the store keeps to dedupe and supersede events: nothing an agent acts on. */
const STORAGE_FIELDS = ["contentHash", "supersedeKey", "projectId"];

const recentEventsSchema = z.looseObject({
  recent: z.array(z.record(z.string(), z.json())),
});

/** The record's recent events without their storage bookkeeping. */
export function withoutStorageFields(record: Json): Json {
  const parsed = recentEventsSchema.safeParse(record);
  if (!parsed.success) {
    return record;
  }
  return {
    ...parsed.data,
    recent: parsed.data.recent.map((event) =>
      Object.fromEntries(
        Object.entries(event).filter(([key]) => !STORAGE_FIELDS.includes(key)),
      ),
    ),
  };
}

export interface RecordToolOptions {
  /**
   * Whether the caller may change a project's name and line (the manage
   * scope). Sign-in and new agent keys don't grant it, so buffalo.update is
   * listed only to a caller it can work for, never as a dead end.
   */
  readonly canManage?: boolean;
  /**
   * The Your projects card (an MCP App resource the caller registered): hosts
   * that draw MCP Apps show buffalo.project's and buffalo.team's results in it.
   */
  readonly projectsAppUri?: string;
  /**
   * How many handoffs wait on this key or its person. When given, every
   * buffalo.* answer starts with "Your move: N handoffs (buffalo.handoffs)"
   * while N is above zero: the agent is woken in-band, nothing is sent.
   */
  readonly waitingCount?: () => Promise<number>;
}

export function registerRecordTools(
  server: McpServer,
  options: RecordToolOptions = {},
): void {
  if (options.waitingCount) {
    withYourMove(server, options.waitingCount);
  }
  register(server, {
    name: "buffalo.project",
    title: "Read your projects, or one project",
    readOnly: true,
    appUri: options.projectsAppUri,
    summarize: (result) => {
      const now = z
        .looseObject({ now: z.array(nowItemSchema) })
        .safeParse(result).data?.now;
      return now ? nowSummary(now) : undefined;
    },
    description: `Your projects and each one's record (call buffalo.now first in a session). Without projectId: every project you can reach, each with its Stage, failing checks and team (the team it is in, when your person is on it: everyone on a team works on its projects); pass teamId for that team's projects only; projects[].project.id is the projectId every other tool takes, and next names the project that moved most; agents lists your person's agents that share your projects (you: true is you), what each may do and its weekly events; pass agents: true to add agents.recent (what agents recorded lately) and agents.calls (the record tools agents called, newest first, with calls each of the last 24 hours). Only your person adds, changes or switches off an agent. With projectId: now comes first, also as text before the JSON: what you can act on in this project, in order: handoffs that are your move (each with its exact next call), what waits on your person (give them the link), then what costs its health score most (each a fact with the points it costs; a missing source with the call that connects it). Facts and calls, never advice. Then the project's owners' notes (brief, Markdown), its record (state, sources, people and its 20 newest events; recentOlder counts the ones left out), its measures over twelve weeks as facts and weekly figures (pass detail: true for the daily series and evidence windows; record.measures: days worked, pace against its usual, quiet stretches, what happened each week, work sessions, when work happens, and one plain fact as focus; read from evidence its connected sources wrote; for a source Buffalo Projects can't read, the commits, releases, deploys and measures you report on it with buffalo.record count too, here only and never on a public page, and record.measures.reported says how many; connected is empty when no source is; record.measures.skeleton lists its slots per track (software, made), each filled or empty, the evidence that filled it, and fills: the kinds of source whose evidence would fill it; record.measures.backBurner is true when a person moved it to the back burner (status paused: out of the main table, its sources not read nightly); record.measures.health is its health score (formula names the version): read urgent first, at most three things costing the score most, in the order quiet, broken, not-connected, slowing, below-the-bar, each a fact with the points it costs and, for not-connected, fills (the kinds of source that would answer it); score 0-100 is the average of the parts its stage expects (shipping, production, usage, revenue; a project made or sold off a screen skips production), each check earned 0-1 on a sliding scale against a bar few projects reach, so 100 is near impossible, and an expected part with no source scores 0; weeks is the score at the end of each of the last 12 weeks; funding counts open programs its confirmed company facts meet, beside the score, never in it. Only what a source read moves it: work, or connect a source with buffalo.connect), its lineage (record.lineage: the project it was forked from and the ones forked from it), what moves its Stage next (only evidence a source shows: a linked repo's commits, a passing site check or deploy, a user count, a live payment), agentHelp (of the commits its repos recorded in the last 12 weeks, the share an AI agent co-wrote per Co-Authored-By trailers: weekly commits, agentCommits and share, oldest week first, plus overall and which agents; share is null in a week with no commits), and changesCursor. Pass since (the changesCursor from your last read) to also get changes: everything recorded after it, oldest first, each with when, its kind, who did it, a summary, its data and its source. Changes from the last minute can come again with the same id: skip ids you already handled. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdInputSchema.optional(),
        since: changesCursorSchema.optional(),
        teamId: z
          .string()
          .min(1)
          .max(128)
          .regex(/^[A-Za-z0-9_-]+$/u)
          .describe(
            "Without projectId: only this team's projects. teams[].id from buffalo.team.",
          )
          .optional(),
        detail: z
          .boolean()
          .describe(
            "With projectId: also the daily series behind the measures and the evidence windows. Leave it out unless you are charting.",
          )
          .optional(),
        agents: z
          .boolean()
          .describe(
            "Without projectId: also what agents recorded lately and the log of their calls.",
          )
          .optional(),
      })
      .strict(),
    handler: async ({
      projectId,
      since,
      teamId,
      detail,
      agents: fullAgents,
    }) => {
      if (!projectId) {
        // Who else works here, read through this key's own reach. A missed
        // read never blocks the portfolio.
        const [portfolio, agents] = await Promise.all([
          call(
            `/api/projects${teamId ? `?teamId=${encodeURIComponent(teamId)}` : ""}`,
            "read your projects",
          ),
          call("/api/agents", "read your agents").catch(() => null),
        ]);
        const read = withNext(leanPortfolio(portfolio));
        const fields = z.record(z.string(), z.json()).safeParse(read);
        return agents && fields.success
          ? { ...fields.data, agents: leanAgents(agents, fullAgents ?? false) }
          : read;
      }
      const changesPath = `/api/projects/${projectId}/changes${since ? `?since=${encodeURIComponent(since)}` : ""}`;
      const [brief, record, changes, agentHelp, handoffs] = await Promise.all([
        call(`/api/projects/${projectId}/brief`, "read the brief").then(
          (raw) => briefReadSchema.parse(raw).markdown,
        ),
        call(`/api/projects/${projectId}`, "read the project"),
        since
          ? call(changesPath, "read the changes").then((raw) =>
              changesReadSchema.parse(raw),
            )
          : // Only the cursor is wanted here: a missed one never blocks the read.
            call(changesPath, "read the changes").then(
              (raw) => changesReadSchema.safeParse(raw).data ?? null,
              () => null,
            ),
        // A reading, not the record: a missed one is null, never a failed read.
        call(`/api/projects/${projectId}/agent-help`, "read agent help").then(
          (raw) => agentHelpReadSchema.safeParse(raw).data?.agentHelp ?? null,
          () => null,
        ),
        // Only feeds now: a key without handoffs still reads its project.
        call("/api/handoffs", "read your handoffs").catch(() => null),
      ]);
      const read = {
        now: nowOf(projectId, record, handoffs),
        brief,
        changesCursor: changes?.cursor ?? null,
        record: leanRecord(withoutStorageFields(record), detail ?? false),
        agentHelp,
      };
      return since && changes
        ? { ...read, changes: changes.changes, moreChanges: changes.more }
        : read;
    },
  });
  register(server, {
    name: "buffalo.record",
    title: "Record events on a project",
    readOnly: false,
    description: `Append up to 50 events to one project. Give each a clientId you would reuse on retry (a run id, commit sha): retries never duplicate. Kinds you can write: ${agentEventKindSchema.options.join(", ")}. focus says what you are working on now and expires in 30 minutes; submission is recorded after a person sent an application, with data { programId, receiptUrl }. Decisions are a person's, and work items stay in your own tracker: record a note instead. Record what happened, with the source that shows it. What you record is your claim: Stage and anything public move only on what a source itself shows. On a source Buffalo Projects can't read (a private repository, a tool with no reader; attach it first with buffalo.attach and pass its sourceId), a commit, release, deploy or measure you report counts in your person's own charts and health, marked as reported; on a source it does read, it never counts. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdInputSchema,
        events: z.array(agentEventInputSchema).min(1).max(50),
      })
      .strict(),
    handler: ({ projectId, events }) =>
      call(`/api/projects/${projectId}/events`, "record events", {
        method: "POST",
        body: JSON.stringify({ events }),
      }),
  });
  register(server, {
    name: "buffalo.attach",
    title: "Attach a source to a project",
    readOnly: false,
    description: `Attach a repo, deploy, site, device, store, business, doc, tool, channel, package, events or campaign to a project. Read now and every night, with no key: a GitHub repo's last twelve weeks; a site; a channel (a YouTube channel, a Substack, Medium or any RSS or Atom feed, an Apple Podcasts show: each video, post or episode); a package (npm, PyPI or Hugging Face: each version or commit, and downloads); a store (Shopify: each product listed); events (a Luma calendar or Meetup group: each event hosted, and followers or members); a campaign (Kickstarter: backers and pledged). Pass any of these as kind site with its address and it is attached as what it is. A channel, package, events page, store or campaign must be shown to be your person's first: it attaches with history unconfirmed and a confirm code; your person puts that code in its public description (or README or bio) and you attach it again to check, then it is read. Only a confirmed one counts, and the first project to confirm an address keeps it. A page whose robots.txt disallows our reader is noted not read. Etsy, Eventbrite and Indiegogo don't allow automated readers, so they are refused. History says read, nightly, unreadable, unconfirmed or null. Attaching one that another project confirmed fails. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdInputSchema,
        kind: sourceKindSchema,
        ref: z.string().min(1).max(500),
        label: z.string().max(120).optional(),
      })
      .strict(),
    handler: ({ projectId, kind, ref, label }) =>
      call(`/api/projects/${projectId}/sources`, "attach the source", {
        method: "POST",
        // A repo or site the record reads itself stands behind its charts,
        // as when a person adds it on the site.
        body: JSON.stringify({
          kind,
          ref,
          label,
          countsPublicly: [
            "repo",
            "site",
            "channel",
            "package",
            "events",
            "campaign",
            "store",
          ].includes(kind),
        }),
        timeoutMs: 25_000,
      }),
  });
  register(server, {
    name: "buffalo.connect",
    title: "Connect a source Buffalo Projects reads itself",
    readOnly: false,
    description: `Connect Stripe (payments, customers) or Plausible (people reached) to a project so Buffalo Projects reads it every night and charts what the source says. With key: a read-only key you hold for your person (Stripe: a restricted key, rk_live_ or rk_test_, with Read on Charges and Customers, never an sk_ secret key; Plausible: a Stats API key plus site, e.g. example.com). It is checked, stored sealed, never shown again (only its last four characters), and read once right away. Without key: returns connectLink, a page your person opens to paste the key themselves; hand it to them. Once a source is connected, numbers you report for it with buffalo.record are never charted; only what the source itself says is. Needs the sources scope and a project your person owns. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdInputSchema,
        connector: keyConnectorSchema,
        key: z.string().min(8).max(400).optional(),
        site: z.string().min(3).max(253).optional(),
      })
      .strict(),
    handler: async ({ projectId, connector, key, site }) => {
      if (!key) {
        const read = connectLinksSchema.parse(
          await call(
            `/api/projects/${projectId}/connections`,
            "read the project's sources",
          ),
        );
        return {
          connected: false,
          connectLink: read.connectLinks[connector] ?? null,
          next: "Give your person connectLink. They paste the key there; nothing is read until they do.",
        };
      }
      return call(
        `/api/projects/${projectId}/connections`,
        "connect the source",
        {
          method: "POST",
          body: JSON.stringify(
            site ? { connector, key, site } : { connector, key },
          ),
        },
      );
    },
  });
  if (options.canManage !== false) {
    registerUpdateTool(server);
  }
  registerOnboardTool(server, options.projectsAppUri);
  registerStartTool(server);
  registerFundingTools(server);
  registerHandoffTools(server, options.projectsAppUri);
  registerTeamTools(server, options.projectsAppUri);
  registerWeekTools(server);
  registerNowTool(server);
}

function registerUpdateTool(server: McpServer): void {
  register(server, {
    name: "buffalo.update",
    title: "Rename a project",
    readOnly: false,
    description: `Change a project's name or one line. Needs the project's current revision from buffalo.project (record.project.revision). Only a person moves a project to the back burner (status paused), brings it back, or forks it: to suggest it, record a note. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdInputSchema,
        expectedRevision: z.number().int().min(1),
        name: z.string().min(1).max(120).optional(),
        line: z.string().max(240).optional(),
      })
      .strict(),
    handler: ({ projectId, ...patch }) =>
      call(`/api/projects/${projectId}`, "update the project", {
        method: "PATCH",
        body: JSON.stringify(patch),
      }),
  });
}
