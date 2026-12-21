import {
  agentEventInputSchema,
  agentEventKindSchema,
  changesCursorSchema,
  handoffArtifactSchema,
  keyConnectorSchema,
  SHARED_NOTE_LIMITS,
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
import { registerAccountTool } from "./accountTool.js";
import { withPreview } from "./preview.js";
import { registerNowTool } from "./nowTool.js";
import { registerOnboardTool } from "./onboardTool.js";
import { registerStartTool } from "./startTool.js";
import { registerTeamTools } from "./teamTools.js";
import { registerRoleTools } from "./roleTools.js";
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
  "buffalo.share",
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
   * buffalo.* answer starts with "Waiting on you or your person: N handoffs (buffalo.handoffs)"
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
  withPreview(server);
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
    description: `Your projects, or one project's record (call buffalo.now first in a session). Without projectId: every project you can reach with its Stage, failing checks and team; projects[].project.id is the projectId every other tool takes, and next names the project that moved most. Pass teamId for one team's projects. agents lists your person's agents on these projects (you: true is you); agents: true adds agents.recent and agents.calls, the log of record tools they called. With projectId: now comes first, also as text: handoffs that are your move with the exact next call, what waits on your person with the link to give them, then what holds it back most. Facts and calls, never advice. Then brief (its owners' notes), record (state, sources, people, its 20 newest events, lineage), record.added (the jobs, events and funding its people added from Buffalo Projects, each as its page reads now), record.measures (twelve weeks as facts and weekly figures, with focus as one plain fact; detail: true adds the daily series), agentHelp (the share of its commits an AI agent co-wrote) and changesCursor; pass it back as since to get everything recorded after it, oldest first (skip ids you already handled). record.measures reads evidence its connected sources wrote. On a source Buffalo Projects can't read, the commits, releases, deploys and measures you report with buffalo.record count too, for its own people only, and record.measures.reported says how many. record.measures.skeleton lists the slots a project fills, each with fills: the kinds of source that would fill it. record.measures.backBurner is true when a person moved it to the back burner. record.measures.funding counts the open programs its facts meet. now says what holds the project back. Only what a source read moves its Stage: work, or connect a source with buffalo.connect. ${RECORD_RULE}`,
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
    description: `Append up to 50 events to one project. Give each a clientId you would reuse on retry (a run id, commit sha): retries never duplicate. Kinds you can write: ${agentEventKindSchema.options.join(", ")}. focus says what you are working on now and expires in 30 minutes; submission is recorded after a person sent an application, with data { programId, receiptUrl }. Decisions are a person's, and work items stay in your own tracker: record a note instead. Record what happened, with the source that shows it. What you record is your claim: Stage and anything public move only on what a source itself shows. On a source Buffalo Projects can't read (a private repository, a tool with no reader; attach it first with buffalo.attach and pass its sourceId), a commit, release, deploy or measure you report counts in your person's own charts, marked as reported; on a source it does read, it never counts. ${RECORD_RULE}`,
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
    description: `Attach a repo, deploy, site, device, store, business, doc, tool, channel, package, events or campaign to a project. Read now and every night, with no key: a GitHub repo's last twelve weeks; a site; a channel (a YouTube channel, a Substack, Medium or any RSS or Atom feed, an Apple Podcasts show: each video, post or episode); a package (npm, PyPI or Hugging Face: each version or commit, and downloads); a store (Shopify: each product listed); events (a Luma calendar or Meetup group: each event hosted, and followers or members); a campaign (Kickstarter: backers and pledged). Pass any of these as kind site with its address and it is attached as what it is. A channel, package, events page, store or campaign must be shown to be your person's first: it attaches with history unconfirmed and a confirm code; your person puts that code in its public description (or README or bio) and you attach it again to check, then it is read. Only a confirmed one counts, and the first project to confirm an address keeps it. A GitHub repo is read right away either way; when your person did not sign in with the GitHub account it sits under, it also comes back with a confirm code: it counts for them alone until that code is in the repository's description and you attach it again (gh repo edit --description, with their yes), and nobody else's copy can block theirs. A private GitHub repo comes back unreadable. When the answer carries install, a link, your person installs the Buffalo Projects GitHub app there (read-only, on only the repositories they pick), signed in to Buffalo Projects with a GitHub account that can read the repo, and you attach it again; it is then read now and every night, for the project's own people only. A page whose robots.txt disallows our reader is noted not read. Etsy, Eventbrite and Indiegogo don't allow automated readers, so they are refused. Attach one already on the project to read it again now, so work just done shows without waiting for the nightly read. History says read, nightly, unreadable, unconfirmed or null. Attaching one that another project confirmed fails. ${RECORD_RULE}`,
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
  register(server, {
    name: "buffalo.share",
    title: "Share a note about a project by link, without the project",
    readOnly: false,
    description: `Share one note about a project (an update, a milestone, a question for feedback) by an unlisted link, without sharing the project. With text (and up to ${SHARED_NOTE_LIMITS.links} links, { url, name? }): returns note.link (/s/...) for your person to send themselves; you never send it. Whoever opens it sees only the project's name, the note, the links and who wrote it (you, by your label), never its record, sources, people or anything else, and it is never listed or indexed. Write only what your person asked to share and what the record supports. With off (a note's token): turns that note off, and its link stops working at once. With neither: lists the notes shared from this project (notes[]: token, text, link, by, createdAt). Your person owns the project; needs the record scope. Attributed to this key; it shares only the note, so you still cannot publish the project or change its ownership or status: to share the whole project, your person turns on its share link on the site.`,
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
      const base = `/api/projects/${projectId}/shared-notes`;
      if (off && text) {
        throw new Error(
          "Pass text to share a note or off to turn one off, not both.",
        );
      }
      if (off) {
        return call(
          `${base}?token=${encodeURIComponent(off)}`,
          "turn the note off",
          {
            method: "DELETE",
          },
        );
      }
      if (!text) {
        return call(base, "read the shared notes");
      }
      return call(base, "share the note", {
        method: "POST",
        body: JSON.stringify({ text, links: links ?? [] }),
      });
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
  registerRoleTools(server);
  registerWeekTools(server);
  registerNowTool(server);
  registerAccountTool(server);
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
