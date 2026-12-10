import {
  agentSkillSchema,
  assigneeSchema,
  boundarySurfaceSchema,
  briefSectionSchema,
  changesCursorSchema,
  COMPANY_FACT_HELP,
  eventInputSchema,
  loopActionSchema,
  runScheduleSchema,
  runTargetSchema,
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
  loopIdInputSchema,
  projectIdInputSchema,
  type Json,
} from "./briefMemory.js";
import { registerRecordToolGroups } from "./recordToolGroups.js";
import { holdForAnswer } from "./signalTools.js";

/**
 * The project record for agents: thirteen tools over one shared record. Every
 * write is idempotent by clientId, attributed to this key, and private, and
 * carries the brief version it was made under. Registered only when
 * BUFFALO_PROJECT_RECORD=1 while the record is in beta.
 */

/**
 * The rule every record tool restates. Kept to one sentence: the server's
 * instructions carry the full version once, and thirteen copies of a paragraph
 * cost an agent's context more than they teach it.
 */
const RECORD_RULE =
  "Private and attributed to this key; you cannot publish, change ownership or status, or close a person's loop. Stay inside the project's brief (Free, Free with undo, Ask first, Never) from buffalo.project.";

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

const loopsSchema = z.looseObject({
  openLoops: z.array(z.looseObject({ id: z.string() })).default([]),
});
const eventsSchema = z.looseObject({
  events: z
    .array(
      z.looseObject({
        kind: z.string(),
        title: z.string(),
        loopId: z.string().nullable().optional(),
      }),
    )
    .default([]),
});

/** Where a request stands: still waiting, or what a person answered. */
async function requestStatus(projectId: string, loopId: string): Promise<Json> {
  const project = loopsSchema.parse(
    await call(`/api/projects/${projectId}`, "read the project"),
  );
  if (project.openLoops.some((loop) => loop.id === loopId)) {
    return { loopId, status: "pending" };
  }
  const { events } = eventsSchema.parse(
    await call(
      `/api/projects/${projectId}/events?limit=200`,
      "read the events",
    ),
  );
  const answer = events.find(
    (event) =>
      event.loopId === loopId &&
      /^(Approved|Declined):|^Closed \((done|dropped)\)/u.test(event.title),
  );
  if (!answer) {
    return {
      loopId,
      status: "unknown",
      why: "Closed, but the answer is older than the last 200 events",
    };
  }
  const approved = /^Approved:|^Closed \(done\)/u.test(answer.title);
  return { loopId, status: approved ? "approved" : "declined" };
}

const idSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u);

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
  stateless: boolean,
): void {
  // A stateless write names its brief version; reads and project-less tools don't.
  const carriesBrief =
    stateless && !tool.readOnly && "projectId" in tool.schema.shape;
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
    ? `Read a project before working on it: buffalo.project { projectId: "${first.id}" } (${first.name}) returns its brief, what you may touch and its briefVersion, which every write must carry. Then buffalo.inbox for work handed to you.`
    : `No projects reach this key yet. Its person adds one by pasting a repo or site at ${site}/check and continuing with GitHub, or the key was limited to projects that are gone; see ${site}/app/settings#agents. Nothing else here has anything to act on until then; tell your person.`;
  return jsonSchema.parse({ ...parsed.data, next });
}

export const RECORD_TOOL_NAMES = [
  "buffalo.portfolio",
  "buffalo.project",
  "buffalo.record",
  "buffalo.loop",
  "buffalo.attach",
  "buffalo.update",
  "buffalo.inbox",
  "buffalo.hand",
  "buffalo.run",
  "buffalo.runs",
  "buffalo.skills",
  "buffalo.propose",
  "buffalo.ask",
] as const;

export function projectRecordEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return env["BUFFALO_PROJECT_RECORD"] === "1";
}

export function registerRecordTools(
  server: McpServer,
  stateless = false,
): void {
  const briefs = new BriefMemory(stateless);
  const add = <Schema extends z.ZodObject<z.ZodRawShape>>(
    tool: RecordTool<Schema>,
  ): void => register(server, tool, briefs, stateless);
  add({
    name: "buffalo.portfolio",
    title: "Read the portfolio",
    readOnly: true,
    description: `Start here. Every project you can reach, each with its stage, status, open loops, failing checks and what needs a person, sorted with what needs attention first; projects[].project.id is the projectId every other tool takes. The result's next says what to call after it. ${RECORD_RULE}`,
    schema: z.object({}).strict(),
    handler: async () =>
      withNext(await call("/api/projects", "read the portfolio")),
  });
  add({
    name: "buffalo.project",
    title: "Read one project's brief",
    readOnly: true,
    description: `One project's brief first: what it is, what you may touch (Free, Free with undo, Ask first, Never) and what's left before its next stage, with its version. Then its state, sources, open loops (with ids you can claim), latest events, board (each person's week, last done and Next, who holds what, and the funding open to it), and joinAsks: people who asked to work on it, whom only a person on the project adds, on the site. Read it before working on a project; your writes carry this version. Pass since (the changesCursor from your last read) to get changes: everything recorded after it, oldest first, each with when, its kind, who did it, a summary, its data, its source and when that source last stood behind it. Keep the returned changesCursor for next time. Changes from the last minute can come again with the same id, so a slow write is never skipped: skip ids you already handled. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdInputSchema,
        since: changesCursorSchema.optional(),
      })
      .strict(),
    handler: async ({ projectId, since }) => {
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
    description: `Append up to 50 events to one project. Give each a clientId you would reuse on retry (a run id, commit sha, finding id): retries never duplicate. Kinds: note, decision, finding, task, question, check, measure, release, deploy, commit, focus, submission (after a person sent an application: data { programId, receiptUrl }). A finding or task opens a loop any agent can take; a question or your decision opens one only a person can close. When you ship on a Free-with-undo surface, record the deploy or release with data { surface, undo } saying how to take it back. To cross an Ask-first boundary use buffalo.ask instead. ${RECORD_RULE}`,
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
    name: "buffalo.loop",
    title: "Claim, release or close a loop",
    readOnly: false,
    description: `Claim an open loop before working on it (a lease of 1 to 1440 minutes, 30 by default, so two agents never do the same work), release it if you stop, or close it as done or dropped with the ids of events that show it. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdInputSchema,
        loopId: loopIdInputSchema,
        change: loopActionSchema,
      })
      .strict(),
    handler: ({ projectId, loopId, change }) =>
      briefs.write(
        projectId,
        `/api/projects/${projectId}/loops/${loopId}`,
        "change the loop",
        {
          method: "POST",
          body: JSON.stringify(change),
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
  add({
    name: "buffalo.inbox",
    title: "Read what was handed to you",
    readOnly: true,
    description: `Open items handed to this agent by name or to its person, across every project, oldest first. A skill run's share shows its skill. Claim one with buffalo.loop before working on it. Scheduled runs that are due go out when you read this. ${RECORD_RULE}`,
    schema: z.object({}).strict(),
    handler: () => call("/api/projects/inbox", "read the inbox"),
  });
  add({
    name: "buffalo.hand",
    title: "Hand an open item to someone",
    readOnly: false,
    description: `Hand an open item to a person or one of their agents by name (label), or take it back with null. Only they, or a person, can then take it. Handing to a person (label null) shows it in their "Your call". You can hand on your own items, items handed to you, and work another agent or a source raised; a person's own work reaches you only when someone hands it over. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdInputSchema,
        loopId: loopIdInputSchema,
        to: assigneeSchema.nullable(),
      })
      .strict(),
    handler: ({ projectId, loopId, to }) =>
      briefs.write(
        projectId,
        `/api/projects/${projectId}/loops/${loopId}`,
        "hand the item on",
        {
          method: "POST",
          body: JSON.stringify({ action: "assign", to }),
        },
      ),
  });
  add({
    name: "buffalo.run",
    title: "Run a skill across projects",
    readOnly: false,
    description: `Hand one skill to one runner (a person's agent, by holderId and label) on every project, a group, or a list of project ids, once or every day or week. Each project gets a task in the runner's inbox; results come back as checks named after the skill. Paused and archived projects are skipped and say why. ${RECORD_RULE}`,
    schema: z
      .object({
        skill: z.string().min(1).max(80),
        runner: z
          .object({
            holderId: idSchema.describe(
              "The person whose agent runs it: a key of buffalo.portfolio's people, or an activeAgents[].holderId.",
            ),
            label: z.string().min(1).max(60),
          })
          .strict(),
        target: runTargetSchema,
        every: runScheduleSchema.nullable().default(null),
        clientId: z.string().min(1).max(200).optional(),
      })
      .strict(),
    handler: (input) =>
      call("/api/projects/runs", "start the run", {
        method: "POST",
        body: JSON.stringify(input),
      }),
  });
  add({
    name: "buffalo.runs",
    title: "Read recent skill runs",
    readOnly: true,
    description: `Recent skill runs on your projects: the skill, its runner, its schedule, and per project whether it is waiting, running, done, dropped or skipped (with why). ${RECORD_RULE}`,
    schema: z.object({}).strict(),
    handler: () => call("/api/projects/runs", "read the runs"),
  });
  add({
    name: "buffalo.propose",
    title: "Propose a line for a project's brief",
    readOnly: false,
    description: `Propose one line for a section of a project's brief (the problem, who it's for, what we promise users, what must not break, and so on) when you learned something an owner should know. It shows faded on the project until a person accepts or dismisses it; it is never a rule until accepted. Say why in reason. Section company holds facts programs ask about, one "key: value" per line: ${Object.entries(
      COMPANY_FACT_HELP,
    )
      .map(([key, help]) => `${key} (${help})`)
      .join(
        "; ",
      )}. Propose one only from what a person told you; the owners hear about it and confirm it. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdInputSchema,
        section: briefSectionSchema,
        text: z.string().min(1).max(400),
        reason: z.string().max(400).optional(),
      })
      .strict(),
    handler: ({ projectId, section, text, reason }) =>
      briefs.write(
        projectId,
        `/api/projects/${projectId}/brief`,
        "propose the line",
        {
          method: "POST",
          body: JSON.stringify({
            op: "propose",
            section,
            text,
            reason,
          }),
        },
      ),
  });
  add({
    name: "buffalo.ask",
    title: "Ask a person before crossing a boundary",
    readOnly: false,
    description: `When the brief says Ask first for what you are about to touch (repo, site, users, money, outreach, public), ask here instead of doing it: give a title saying exactly what you will do, the surface, and a preview link where the person can see the result. It shows in the owner's "Your call"; you get a loopId back. Give wait (seconds, up to 600) to hold this call open until a person answers; if your client can open a link, its person is offered the project page to answer there. Call again with projectId and loopId (and wait) to see whether it is pending, approved or declined, and only go ahead once approved. You can never approve your own request. A Never surface is refused: don't ask, don't do it. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdInputSchema,
        loopId: loopIdInputSchema
          .optional()
          .describe(
            "To check a request you already made: the loopId it returned.",
          ),
        title: z.string().min(1).max(280).optional(),
        surface: boundarySurfaceSchema.optional(),
        preview: z.string().url().max(2048).optional(),
        body: z.string().max(4000).optional(),
        clientId: z.string().min(1).max(200).optional(),
        wait: z.number().int().min(0).max(600).default(0),
      })
      .strict(),
    handler: async ({
      projectId,
      loopId,
      title,
      surface,
      preview,
      body,
      clientId,
      wait,
    }) => {
      const hold = (asked: string, what: string) =>
        holdForAnswer(server, {
          projectId,
          loopId: asked,
          title: what,
          seconds: wait,
          status: () => requestStatus(projectId, asked),
        });
      if (loopId) {
        return wait
          ? hold(loopId, title ?? "the request")
          : requestStatus(projectId, loopId);
      }
      if (!title || !surface) {
        throw new Error(
          "To ask, give a title and the surface; to check one, give its loopId",
        );
      }
      const result = await briefs.write(
        projectId,
        `/api/projects/${projectId}/events`,
        "ask",
        {
          method: "POST",
          body: JSON.stringify({
            events: [
              {
                clientId: clientId ?? `ask-${surface}-${title}`.slice(0, 200),
                kind: "request",
                title,
                body,
                data: { surface, preview },
              },
            ],
          }),
        },
      );
      const recorded = z
        .looseObject({
          results: z.array(
            z.looseObject({ loopId: z.string().nullable().optional() }),
          ),
        })
        .safeParse(result);
      const asked = recorded.success
        ? recorded.data.results[0]?.loopId
        : undefined;
      if (asked && wait) {
        return hold(asked, title);
      }
      return asked
        ? {
            loopId: asked,
            status: "pending",
            next: "Wait; check again with this loopId before acting.",
          }
        : result;
    },
  });
  add({
    name: "buffalo.skills",
    title: "Say what this agent can do",
    readOnly: false,
    description: `Report this agent's skills (name, one line, a short hash, and the check keys it posts), replacing the list it sent before. People see them and can run them across projects. Never send a skill's instructions. ${RECORD_RULE}`,
    schema: z.object({ skills: z.array(agentSkillSchema).max(300) }).strict(),
    handler: ({ skills }) =>
      call("/api/agent-keys/self/skills", "report the skills", {
        method: "PUT",
        body: JSON.stringify({ skills }),
      }),
  });
  registerRecordToolGroups(server, stateless);
}
