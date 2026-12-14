import {
  agentEventInputSchema,
  agentEventKindSchema,
  changesCursorSchema,
  sourceKindSchema,
} from "@buffalo/schema";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { resolveBaseUrl } from "./context.js";
import { content } from "./format.js";
import { registerFundingTools } from "./fundingTools.js";
import { call, jsonSchema, projectIdInputSchema, type Json } from "./hosted.js";
import { registerTeamTools } from "./teamTools.js";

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
    },
    async (rawInput) =>
      content(await tool.handler(tool.schema.parse(rawInput))),
  );
}

const portfolioSchema = z.looseObject({
  projects: z
    .array(
      z.looseObject({
        project: z.looseObject({ id: z.string(), name: z.string() }),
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
  const first = parsed.data.projects[0]?.project;
  const site = resolveBaseUrl().replace(/\/+$/u, "");
  const next = first
    ? `Read a project before working on it: buffalo.project { projectId: "${first.id}" } (${first.name}) returns its record, its owners' notes and what moves its Stage next.`
    : `No projects reach this key yet. Its person adds one by pasting a repo or site at ${site}/check and continuing with GitHub, or the key was limited to projects that are gone; see ${site}/app/settings#agents. Nothing else here has anything to act on until then; tell your person.`;
  return jsonSchema.parse({ ...parsed.data, next });
}

export const RECORD_TOOL_NAMES = [
  "buffalo.project",
  "buffalo.record",
  "buffalo.attach",
  "buffalo.update",
] as const;

export function registerRecordTools(server: McpServer): void {
  register(server, {
    name: "buffalo.project",
    title: "Read your projects, or one project",
    readOnly: true,
    description: `Start here. Without projectId: every project you can reach, each with its Stage and failing checks; projects[].project.id is the projectId every other tool takes, and next says what to call after it. With projectId: the project's owners' notes (brief, Markdown), its record (state, sources, latest events, people), its measures over twelve weeks (record.measures: days worked, pace against its usual, quiet stretches, what happened each week, work sessions, when work happens, and one plain fact as focus; read only from evidence its connected sources wrote, never typed numbers; connected is empty when no source is; record.measures.skeleton lists its slots per track (software, made), each filled or empty, the evidence that filled it, and fills: the kinds of source whose evidence would fill it; record.measures.backBurner is true when a person moved it to the back burner (status paused: out of the main table, its sources not read nightly)), its lineage (record.lineage: the project it was forked from and the ones forked from it), what moves its Stage next (only evidence a source shows: a linked repo's commits, a passing site check or deploy, a user count, a live payment), agentHelp (of the commits its repos recorded in the last 12 weeks, the share an AI agent co-wrote per Co-Authored-By trailers: weekly commits, agentCommits and share, oldest week first, plus overall and which agents; share is null in a week with no commits), and changesCursor. Pass since (the changesCursor from your last read) to also get changes: everything recorded after it, oldest first, each with when, its kind, who did it, a summary, its data and its source. Changes from the last minute can come again with the same id: skip ids you already handled. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdInputSchema.optional(),
        since: changesCursorSchema.optional(),
      })
      .strict(),
    handler: async ({ projectId, since }) => {
      if (!projectId) {
        return withNext(await call("/api/projects", "read your projects"));
      }
      const changesPath = `/api/projects/${projectId}/changes${since ? `?since=${encodeURIComponent(since)}` : ""}`;
      const [brief, record, changes, agentHelp] = await Promise.all([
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
      ]);
      const read = {
        brief,
        changesCursor: changes?.cursor ?? null,
        record,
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
    description: `Append up to 50 events to one project. Give each a clientId you would reuse on retry (a run id, commit sha): retries never duplicate. Kinds you can write: ${agentEventKindSchema.options.join(", ")}. focus says what you are working on now and expires in 30 minutes; submission is recorded after a person sent an application, with data { programId, receiptUrl }. Decisions are a person's, and work items stay in your own tracker: record a note instead. Record what happened, with the source that shows it; what you record is your claim, and Stage moves only on what a source itself shows. ${RECORD_RULE}`,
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
    description: `Attach a repo, deploy, site, device, store, business, doc or tool to a project. One source belongs to one project; attaching one that another project holds fails. ${RECORD_RULE}`,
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
        body: JSON.stringify({ kind, ref, label }),
      }),
  });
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
  registerFundingTools(server);
  registerTeamTools(server);
}
