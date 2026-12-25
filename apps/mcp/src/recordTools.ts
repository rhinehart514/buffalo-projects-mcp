import { recordRoutes } from "@buffalo/project-client";
import {
  agentHelpAnswerSchema,
  briefAnswerSchema,
  changesAnswerSchema,
  connectionsAnswerSchema,
  portfolioAnswerSchema,
  agentEventInputSchema,
  agentEventKindSchema,
  changesCursorSchema,
  FOCUS_MINUTES,
  handoffArtifactSchema,
  keyConnectorSchema,
  SHARED_NOTE_LIMITS,
  readInPublic,
  sourceKindSchema,
  type AgentToolName,
} from "@buffalo/schema";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { resolveBaseUrl } from "./context.js";
import { cardMeta, hintsFor } from "./annotations.js";
import { content } from "./format.js";
import { registerFundingTools } from "./fundingTools.js";
import { registerHandoffTools } from "./handoffTools.js";
import { call, jsonSchema, projectIdInputSchema, type Json } from "./hosted.js";
import { busiestRow, leanAgents, leanPortfolio, leanRecord } from "./lean.js";
import { nowItemSchema, nowOf, nowSummary } from "./nowRead.js";
import { registerAccountTool } from "./accountTool.js";
import { orderPageCall, orderPageInput } from "./orderPageTool.js";
import { withPreview } from "./preview.js";
import { registerNowTool } from "./nowTool.js";
import { registerOnboardTool } from "./onboardTool.js";
import { registerStartTool } from "./startTool.js";
import { registerScoutTool } from "./scoutTool.js";
import { registerTeamTools } from "./teamTools.js";
import { registerRoleTools } from "./roleTools.js";
import { registerWeekTools } from "./weekTools.js";
import { withYourMove } from "./yourMove.js";

/**
 * The project record for agents: every buffalo.* tool over one shared record.
 * Every write is idempotent by clientId, attributed to this key, and
 * private.
 */

/**
 * The rule every record tool restates. Kept to one sentence: the server's
 * instructions carry the full version once, and ten copies of a paragraph
 * cost an agent's context more than they teach it.
 */
const RECORD_RULE =
  "Private and attributed to this key; you cannot publish or change a project's ownership or status.";

interface RecordTool<Schema extends z.ZodObject<z.ZodRawShape>> {
  readonly name: AgentToolName;
  readonly title: string;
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
      annotations: hintsFor(tool.name),
      _meta: cardMeta(tool.appUri),
    },
    async (rawInput) => {
      const result = await tool.handler(tool.schema.parse(rawInput));
      return content(result, tool.summarize?.(result));
    },
  );
}

/** A tool's own types, kept while it waits to be registered. */
const tool = <Schema extends z.ZodObject<z.ZodRawShape>>(
  each: RecordTool<Schema>,
) => each;

const jsonObjectSchema = z.record(z.string(), jsonSchema);

/**
 * The portfolio with the next call spelled out, so a new agent's first result
 * is never a bare empty list: it says where projects come from, or which
 * project to read first.
 */
function withNext(raw: Json): Json {
  const parsed = portfolioAnswerSchema.safeParse(raw);
  if (!parsed.success) {
    return raw;
  }
  // The project that moved most, so the first read is never an empty one.
  const first = busiestRow(parsed.data.projects)?.project;
  const site = resolveBaseUrl();
  const next = first
    ? `Read a project before working on it: buffalo.project { projectId: "${first.id}" } (${first.name}) returns its record, its owners' notes and what moves its Stage next.`
    : `No projects reach this key yet. To bring your person's projects in, call buffalo.onboard with their repos and sites, then buffalo.start with the ones they pick; they can also add one at ${site}/projects. If they have projects, this key was limited to ones that are gone; see ${site}/agents.`;
  return { ...jsonObjectSchema.parse(raw), next };
}

export const RECORD_TOOL_NAMES = [
  "buffalo.project",
  "buffalo.onboard",
  "buffalo.start",
  "buffalo.record",
  "buffalo.attach",
  "buffalo.connect",
  "buffalo.update",
  "buffalo.share",
] as const satisfies readonly AgentToolName[];

/** What the store keeps to dedupe and supersede events: nothing an agent acts on. */
const STORAGE_FIELDS = ["contentHash", "supersedeKey", "projectId"];

const recentEventsSchema = z.looseObject({
  recent: z.array(jsonObjectSchema),
});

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

/** buffalo.share: one note, by link. */
const shareTool = tool({
  name: "buffalo.share",
  title: "Share a note about a project by link, without the project",
  description: `Share one note about a project (an update, a milestone, a question) on an unlisted link, without sharing the project. With text, and up to ${SHARED_NOTE_LIMITS.links} links: returns note.link for your person to send; you never send it. Whoever opens it sees the project's name, the note, its links and who wrote it, nothing else. Write only what your person asked to share and the record supports. With off (a note's token): that link stops working. With neither: the notes shared so far. Your person must own the project. Attributed to this key; you still cannot publish the project or change its ownership or status.`,
  schema: z
    .object({
      projectId: projectIdInputSchema,
      text: z
        .string()
        .trim()
        .min(1)
        .max(SHARED_NOTE_LIMITS.text)
        .describe(
          "The note, as your person would send it. Plain text; line breaks are kept.",
        )
        .optional(),
      links: z
        .array(handoffArtifactSchema)
        .max(SHARED_NOTE_LIMITS.links)
        .describe(
          "With text: links shown under the note, e.g. a release or a demo.",
        )
        .optional(),
      off: z
        .string()
        .regex(/^[\w-]{32}$/u)
        .describe("A shared note's token (notes[].token) to turn off.")
        .optional(),
    })
    .strict(),
  handler: async ({ projectId, text, links, off }) => {
    if (off && text) {
      throw new Error(
        "Pass text to share a note or off to turn one off, not both.",
      );
    }
    if (off) {
      return call(
        recordRoutes.sharedNotes(projectId, { token: off }),
        "turn the note off",
        {
          method: "DELETE",
        },
      );
    }
    if (!text) {
      return call(recordRoutes.sharedNotes(projectId), "read the shared notes");
    }
    return call(recordRoutes.sharedNotes(projectId), "share the note", {
      method: "POST",
      body: JSON.stringify({ text, links: links ?? [] }),
    });
  },
});

/** The note, and the order page beside it while order pages are open. */
function registerShareTool(server: McpServer, orderPages: boolean): void {
  if (!orderPages) {
    register(server, shareTool);
    return;
  }
  register(server, {
    ...shareTool,
    title: "Share a note about a project by link, or draft its order page",
    schema: shareTool.schema.extend({ orderPage: orderPageInput }),
    handler: async ({ orderPage, ...note }) => {
      if (!orderPage) {
        return shareTool.handler(note);
      }
      if (note.text || note.links || note.off) {
        throw new Error("Pass orderPage on its own, without a note.");
      }
      return orderPageCall(note.projectId, orderPage);
    },
  });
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
  /** Order pages are open (ORDER_PAGES_OPEN): buffalo.share reads and drafts them. */
  readonly orderPages?: boolean;
  /** Agents keeping jobs current is open: buffalo.role_sync is listed. */
  readonly agentPosting?: boolean;
  /** The scout is open to this caller (PROJECT_SCOUT_OPEN): buffalo.scout is listed. */
  readonly scout?: boolean;
  /**
   * How many handoffs wait on this key or its person. When given, every
   * buffalo.* answer starts with "Waiting on you or your person: N handoffs (buffalo.handoffs)"
   * while N is above zero: the agent is woken in-band, nothing is sent.
   */
  readonly waitingCount?: () => Promise<number>;
  /** buffalo.week also takes a cursor and answers what is new since it. */
  readonly weekCursor?: boolean;
}

export function registerRecordTools(
  server: McpServer,
  options: RecordToolOptions = {},
): void {
  if (options.waitingCount) {
    withYourMove(server, options.waitingCount);
  }
  withPreview(server);
  register(server, {
    name: "buffalo.project",
    title: "Read your projects, or one project",
    appUri: options.projectsAppUri,
    summarize: (result) => {
      const now = z
        .looseObject({ now: z.array(nowItemSchema) })
        .safeParse(result).data?.now;
      return now ? nowSummary(now) : undefined;
    },
    description: `Your projects, or one project's record (call buffalo.now first in a session).
- No projectId: every project you can reach with its Stage, failing checks and team; projects[].project.id is the projectId every other tool takes, and next names the one that moved most. agents lists your person's agents here; agents: true adds agents.recent and agents.calls, the log of what they called.
- projectId: now (what is your move with the exact call, what waits on your person with its link, what holds it back), brief (the owners' notes), record (state, sources, people, its 20 newest events, lineage, and added: jobs, events and funding its people kept, and photos: the days and words of the pictures its people added themselves, which are what they say and never evidence), agentHelp (the share of commits an AI co-wrote) and changesCursor. Pass that back as since for everything recorded after it.
record.measures is twelve weeks as facts, read from its connected sources: record.measures.reported counts what you reported on a source we can't read, record.measures.skeleton lists the slots a project fills and the kinds of source that fill each, and backBurner is true when a person moved it to the back burner. Only what a source read moves its Stage: do the work, or connect a source. ${RECORD_RULE}`,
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
            "With projectId: also the daily series behind the measures, the evidence windows and every photo. Leave it out unless you are charting.",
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
          call(recordRoutes.projects({ teamId }), "read your projects"),
          call(recordRoutes.agents(), "read your agents").catch(() => null),
        ]);
        const read = withNext(leanPortfolio(portfolio));
        const fields = z.record(z.string(), z.json()).safeParse(read);
        return agents && fields.success
          ? { ...fields.data, agents: leanAgents(agents, fullAgents ?? false) }
          : read;
      }
      const changesPath = recordRoutes.changes(projectId, { since });
      const [brief, record, changes, agentHelp, handoffs] = await Promise.all([
        call(recordRoutes.brief(projectId), "read the brief").then(
          (raw) => briefAnswerSchema.parse(raw).markdown,
        ),
        call(recordRoutes.project(projectId), "read the project"),
        since
          ? call(changesPath, "read the changes").then((raw) =>
              changesAnswerSchema.parse(raw),
            )
          : // Only the cursor is wanted here: a missed one never blocks the read.
            call(changesPath, "read the changes").then(
              (raw) => changesAnswerSchema.safeParse(raw).data ?? null,
              () => null,
            ),
        // A reading, not the record: a missed one is null, never a failed read.
        call(recordRoutes.agentHelp(projectId), "read agent help").then(
          (raw) =>
            jsonSchema.parse(
              agentHelpAnswerSchema.safeParse(raw).data?.agentHelp ?? null,
            ),
          () => null,
        ),
        // Only feeds now: a key without handoffs still reads its project.
        call(recordRoutes.handoffs(), "read your handoffs").catch(() => null),
      ]);
      const read = {
        now: nowOf(projectId, record, handoffs),
        brief,
        changesCursor: changes?.cursor ?? null,
        record: leanRecord(withoutStorageFields(record), detail ?? false),
        agentHelp,
      };
      return since && changes
        ? {
            ...read,
            changes: z.array(jsonSchema).parse(changes.changes),
            moreChanges: changes.more,
          }
        : read;
    },
  });
  register(server, {
    name: "buffalo.record",
    title: "Record events on a project",
    description: `Record what happened on one project, up to 50 events a call. Give each a clientId you would reuse on retry (a run id, commit sha): retries never duplicate. Kinds you can write: ${agentEventKindSchema.options.join(", ")}. focus says what you are on now and expires in ${FOCUS_MINUTES} minutes; submission is for after a person sent an application, with data { programId, receiptUrl }. Decisions are a person's and work items stay in your own tracker: record a note instead. What you record is your claim: Stage and anything public move only on what a source shows. On a source we can't read (attach it with buffalo.attach and pass its sourceId), a commit, release, deploy or measure counts in your person's own charts, marked as reported. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdInputSchema,
        events: z.array(agentEventInputSchema).min(1).max(50),
      })
      .strict(),
    handler: ({ projectId, events }) =>
      call(recordRoutes.events(projectId), "record events", {
        method: "POST",
        body: JSON.stringify({ events }),
      }),
  });
  register(server, {
    name: "buffalo.attach",
    title: "Attach a source to a project",
    description: `Attach a source to a project, read now and every night with no key: a GitHub repo (twelve weeks of history), a site, a channel (YouTube, Substack, Medium, a podcast, any RSS), a package (npm, PyPI, Hugging Face), a store (Shopify), events (a Luma calendar or Meetup group), a campaign (Kickstarter), a doc, tool, device or business. Not sure which? Pass kind site with the address (kind repo for a repository) and it is attached as what it is. Attach one again to read it now.
The answer's history says what happened: read, nightly, unreadable, unconfirmed or null.
- unconfirmed, with a confirm code: your person puts the code in its public description, README or bio, then you attach it again. Channels, packages, events, stores and campaigns aren't read until then. A GitHub repo is read right away but counts for your person alone until then (gh repo edit --description, with their yes).
- unreadable with install: a private repo. Your person installs the GitHub app at that link, on only the repositories they pick, then you attach it again.
Etsy, Eventbrite and Indiegogo don't allow readers and are refused, as is a source another project confirmed. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdInputSchema,
        kind: sourceKindSchema,
        ref: z.string().min(1).max(500),
        label: z.string().max(120).optional(),
      })
      .strict(),
    handler: ({ projectId, kind, ref, label }) =>
      call(recordRoutes.sources(projectId), "attach the source", {
        method: "POST",
        // A repo or site the record reads itself stands behind its charts,
        // as when a person adds it on the site.
        body: JSON.stringify({
          kind,
          ref,
          label,
          countsPublicly: readInPublic(kind),
        }),
        timeoutMs: 25_000,
      }),
  });
  register(server, {
    name: "buffalo.connect",
    title: "Connect a source Buffalo Projects reads itself",
    description: `Connect Stripe (payments, customers) or Plausible (people reached) so Buffalo Projects reads it every night. Without key: returns connectLink, the page where your person pastes the key themselves; prefer this. With key: a read-only key your person gave you (Stripe: a restricted key, rk_live_ or rk_test_, with Read on Charges and Customers, never an sk_ secret key; Plausible: a Stats API key plus site, e.g. example.com). It is checked, stored sealed and never shown again. Once connected, numbers you report for that source are never charted. Needs the sources scope and a project your person owns. ${RECORD_RULE}`,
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
        const read = connectionsAnswerSchema.parse(
          await call(
            recordRoutes.connections(projectId),
            "read the project's sources",
          ),
        );
        return {
          connected: false,
          connectLink: read.connectLinks[connector] ?? null,
          next: "Give your person connectLink. They paste the key there; nothing is read until they do.",
        };
      }
      return call(recordRoutes.connections(projectId), "connect the source", {
        method: "POST",
        body: JSON.stringify(
          site ? { connector, key, site } : { connector, key },
        ),
      });
    },
  });
  registerShareTool(server, options.orderPages === true);
  if (options.canManage !== false) {
    registerUpdateTool(server);
  }
  registerOnboardTool(server, options.projectsAppUri);
  registerStartTool(server);
  registerFundingTools(server);
  if (options.scout) {
    registerScoutTool(server);
  }
  registerHandoffTools(server, options.projectsAppUri);
  registerTeamTools(server, options.projectsAppUri);
  registerRoleTools(server, { sync: options.agentPosting === true });
  registerWeekTools(server, { cursor: options.weekCursor });
  registerNowTool(server);
  registerAccountTool(server);
}

function registerUpdateTool(server: McpServer): void {
  register(server, {
    name: "buffalo.update",
    title: "Rename a project",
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
      call(recordRoutes.project(projectId), "update the project", {
        method: "PATCH",
        body: JSON.stringify(patch),
      }),
  });
}
