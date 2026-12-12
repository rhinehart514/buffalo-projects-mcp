import {
  changesCursorSchema,
  eventInputSchema,
  sourceKindSchema,
} from "@buffalo/schema";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { resolveBaseUrl } from "./context.js";
import { content } from "./format.js";
import {
  BriefMemory,
  briefVersionInputSchema,
  call,
  jsonSchema,
  projectIdInputSchema,
  type Json,
} from "./briefMemory.js";
import { registerFundingTools } from "./fundingTools.js";

/**
 * The project record for agents: four tools over one shared record, plus
 * funding. Every write is idempotent by clientId, attributed to this key, and
 * private, and carries the brief version it was made under.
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

/** The team board, checked only for its shape: it rides along as the route gave it. */
const boardReadSchema = z.looseObject({
  lanes: z.array(z.json()),
  items: z.array(z.json()),
  money: z.json(),
});

interface RecordTool<Schema extends z.ZodObject<z.ZodRawShape>> {
  readonly name: string;
  readonly title: string;
  readonly readOnly: boolean;
  readonly description: string;
  readonly schema: Schema;
  readonly handler: (input: z.output<Schema>) => Promise<Json>;
}

const statelessWriteSchema = z.looseObject({
  projectId: projectIdInputSchema,
  briefVersion: briefVersionInputSchema,
});

function register<Schema extends z.ZodObject<z.ZodRawShape>>(
  server: McpServer,
  tool: RecordTool<Schema>,
  briefs: BriefMemory,
): void {
  // A write names its brief version; reads and project-less tools don't.
  const carriesBrief = !tool.readOnly && "projectId" in tool.schema.shape;
  server.registerTool(
    tool.name,
    {
      title: tool.title,
      description: tool.description,
      inputSchema: carriesBrief
        ? { ...tool.schema.shape, briefVersion: briefVersionInputSchema }
        : tool.schema.shape,
      annotations: tool.readOnly
        ? { readOnlyHint: true }
        : { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (rawInput) => {
      if (!carriesBrief) {
        return content(await tool.handler(tool.schema.parse(rawInput)));
      }
      const { projectId, briefVersion, ...rest } =
        statelessWriteSchema.parse(rawInput);
      if (briefVersion !== undefined) {
        briefs.remember(projectId, briefVersion);
      }
      return content(
        await tool.handler(tool.schema.parse({ ...rest, projectId })),
      );
    },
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
    ? `Read a project before working on it: buffalo.project { projectId: "${first.id}" } (${first.name}) returns its record, what moves its Stage next and its briefVersion, which every write must carry.`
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
  const briefs = new BriefMemory();
  const add = <Schema extends z.ZodObject<z.ZodRawShape>>(
    tool: RecordTool<Schema>,
  ): void => register(server, tool, briefs);
  add({
    name: "buffalo.project",
    title: "Read your projects, or one project",
    readOnly: true,
    description: `Start here. Without projectId: every project you can reach, each with its Stage and failing checks; projects[].project.id is the projectId every other tool takes, and next says what to call after it. With projectId: the project's brief (its owners' notes, with its briefVersion, which every write carries), its state, sources, latest events, what moves its Stage next (only evidence a source shows: a linked repo's commits, a passing site check or deploy, a user count, a live payment), and the funding open to it. Pass since (the changesCursor from your last read) to get changes: everything recorded after it, oldest first, each with when, its kind, who did it, a summary, its data, its source and when that source last stood behind it. Keep the returned changesCursor for next time. Changes from the last minute can come again with the same id, so a slow write is never skipped: skip ids you already handled. ${RECORD_RULE}`,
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
      const brief = await briefs.read(projectId);
      const changesPath = `/api/projects/${projectId}/changes${since ? `?since=${encodeURIComponent(since)}` : ""}`;
      const [record, changes, board] = await Promise.all([
        call(`/api/projects/${projectId}`, "read the project"),
        since
          ? call(changesPath, "read the changes").then((raw) =>
              changesReadSchema.parse(raw),
            )
          : // Only the cursor is wanted here: a missed one never blocks reading the brief.
            call(changesPath, "read the changes").then(
              (raw) => changesReadSchema.safeParse(raw).data ?? null,
              () => null,
            ),
        // The board rides along; a missed one never blocks reading the brief.
        call(`/api/projects/${projectId}/board`, "read the board").then(
          (raw) => (boardReadSchema.safeParse(raw).success ? raw : null),
          () => null,
        ),
      ]);
      const read = {
        briefVersion: brief.version,
        brief: brief.markdown,
        changesCursor: changes?.cursor ?? null,
        record,
        board,
      };
      return since && changes
        ? { ...read, changes: changes.changes, moreChanges: changes.more }
        : read;
    },
  });
  add({
    name: "buffalo.record",
    title: "Record events on a project",
    readOnly: false,
    description: `Append up to 50 events to one project. Give each a clientId you would reuse on retry (a run id, commit sha, finding id): retries never duplicate. Kinds: note, finding, check, measure, release, deploy, commit, submission (after a person sent an application: data { programId, receiptUrl }). Record what happened, with the source that shows it; what you record is your claim, and Stage moves only on what a source itself shows. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdInputSchema,
        events: z.array(eventInputSchema).min(1).max(50),
      })
      .strict(),
    handler: ({ projectId, events }) =>
      briefs.write(
        projectId,
        `/api/projects/${projectId}/events`,
        "record events",
        {
          method: "POST",
          body: JSON.stringify({ events }),
        },
      ),
  });
  add({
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
      briefs.write(
        projectId,
        `/api/projects/${projectId}/sources`,
        "attach the source",
        {
          method: "POST",
          body: JSON.stringify({ kind, ref, label }),
        },
      ),
  });
  add({
    name: "buffalo.update",
    title: "Rename a project",
    readOnly: false,
    description: `Change a project's name or one line. Needs the project's current revision from buffalo.project. Only a person pauses or archives a project: to suggest it, record a question. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdInputSchema,
        expectedRevision: z.number().int().min(1),
        name: z.string().min(1).max(120).optional(),
        line: z.string().max(240).optional(),
      })
      .strict(),
    handler: ({ projectId, ...patch }) =>
      briefs.write(
        projectId,
        `/api/projects/${projectId}`,
        "update the project",
        {
          method: "PATCH",
          body: JSON.stringify(patch),
        },
      ),
  });
  registerFundingTools(server);
}
