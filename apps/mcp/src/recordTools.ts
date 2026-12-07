import {
  agentSkillSchema,
  assigneeSchema,
  boundarySurfaceSchema,
  briefSectionSchema,
  eventInputSchema,
  loopActionSchema,
  runScheduleSchema,
  runTargetSchema,
  sourceKindSchema,
} from "@buffalo/schema";
import { hostedRequestError } from "@buffalo/project-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { content } from "./format.js";
import { hostedFetch } from "./hosted.js";
import { registerRecordToolGroups } from "./recordToolGroups.js";
import { holdForAnswer } from "./signalTools.js";

/**
 * The project record for agents: thirteen tools over one shared record. Every
 * write is idempotent by clientId, attributed to this key, and private, and
 * carries the brief version it was made under. Registered only when
 * BUFFALO_PROJECT_RECORD=1 while the record is in beta.
 */

const RECORD_RULE =
  "Everything you record is private and attributed to this agent key. You cannot publish, change who owns a project, change its status, or close a loop that needs a person; those wait for the owner. Each project's brief says what it is and what you may touch (Free, Free with undo, Ask first, Never): read it with buffalo.project first and stay inside it. Writes made under an older brief are refused until you read the new one.";

/** The header every write carries: the brief version this session last read. */
const BRIEF_HEADER = "x-buffalo-brief";

const jsonSchema = z.json();
type Json = z.infer<typeof jsonSchema>;

async function call(
  path: string,
  action: string,
  init: { method?: string; body?: string; brief?: number } = {},
): Promise<Json> {
  const response = await send(path, init);
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw hostedRequestError(response, action, detail || undefined);
  }
  return jsonSchema.parse(await response.json());
}

function send(
  path: string,
  init: { method?: string; body?: string; brief?: number },
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (init.body) {
    headers["content-type"] = "application/json";
  }
  if (init.brief !== undefined) {
    headers[BRIEF_HEADER] = String(init.brief);
  }
  const request: RequestInit = { headers };
  if (init.method) {
    request.method = init.method;
  }
  if (init.body) {
    request.body = init.body;
  }
  return hostedFetch(path, request);
}

const briefResponseSchema = z.looseObject({
  version: z.number().int(),
  markdown: z.string(),
});

/**
 * The brief versions this session has read, per project. A write goes out
 * under the version read; when the brief moved on, the record refuses it and
 * the agent gets the new brief instead of a silent retry.
 */
export class BriefMemory {
  private readonly versions = new Map<string, number>();

  async read(
    projectId: string,
  ): Promise<{ version: number; markdown: string }> {
    const brief = briefResponseSchema.parse(
      await call(`/api/projects/${projectId}/brief`, "read the brief"),
    );
    this.versions.set(projectId, brief.version);
    return { version: brief.version, markdown: brief.markdown };
  }

  async write(
    projectId: string,
    path: string,
    action: string,
    init: { method: string; body: string },
  ): Promise<Json> {
    const known =
      this.versions.get(projectId) ?? (await this.read(projectId)).version;
    const response = await send(path, { ...init, brief: known });
    if (response.status === 409) {
      const detail = await response.text().catch(() => "");
      if (/brief changed/iu.test(detail)) {
        const fresh = await this.read(projectId);
        return {
          written: false,
          why: `The brief changed while you worked (v${known} to v${fresh.version}). Nothing was written. Read the brief below, check your work still fits it, then try again.`,
          briefVersion: fresh.version,
          brief: fresh.markdown,
        };
      }
      throw hostedRequestError(response, action, detail || undefined);
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw hostedRequestError(response, action, detail || undefined);
    }
    return jsonSchema.parse(await response.json());
  }
}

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

const projectIdSchema = z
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

export function registerRecordTools(server: McpServer): void {
  const briefs = new BriefMemory();
  register(server, {
    name: "buffalo.portfolio",
    title: "Read the portfolio",
    readOnly: true,
    description: `Every project you can reach, each with its stage, status, open loops, failing checks and what needs a person, sorted with what needs attention first. Call this at the start of a session to see where things stand. ${RECORD_RULE}`,
    schema: z.object({}).strict(),
    handler: () => call("/api/projects", "read the portfolio"),
  });
  register(server, {
    name: "buffalo.project",
    title: "Read one project's brief",
    readOnly: true,
    description: `One project's brief first: what it is, what you may touch (Free, Free with undo, Ask first, Never) and what's left before its next stage, with its version. Then its state, sources, open loops (with ids you can claim) and latest events. Read it before working on a project; your writes carry this version. ${RECORD_RULE}`,
    schema: z.object({ projectId: projectIdSchema }).strict(),
    handler: async ({ projectId }) => {
      const brief = await briefs.read(projectId);
      const record = await call(
        `/api/projects/${projectId}`,
        "read the project",
      );
      return { briefVersion: brief.version, brief: brief.markdown, record };
    },
  });
  register(server, {
    name: "buffalo.record",
    title: "Record events on a project",
    readOnly: false,
    description: `Append up to 50 events to one project. Give each a clientId you would reuse on retry (a run id, commit sha, finding id): retries never duplicate. Kinds: note, decision, finding, task, question, check, measure, release, deploy, commit, focus. A finding or task opens a loop any agent can take; a question or your decision opens one only a person can close. When you ship on a Free-with-undo surface, record the deploy or release with data { surface, undo } saying how to take it back. To cross an Ask-first boundary use buffalo.ask instead. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdSchema,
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
  register(server, {
    name: "buffalo.loop",
    title: "Claim, release or close a loop",
    readOnly: false,
    description: `Claim an open loop before working on it (a lease of 1 to 1440 minutes, 30 by default, so two agents never do the same work), release it if you stop, or close it as done or dropped with the ids of events that show it. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdSchema,
        loopId: projectIdSchema,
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
  register(server, {
    name: "buffalo.attach",
    title: "Attach a source to a project",
    readOnly: false,
    description: `Attach a repo, deploy, site, device, store, business, doc or tool to a project. One source belongs to one project; attaching one that another project holds fails. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdSchema,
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
  register(server, {
    name: "buffalo.update",
    title: "Rename a project",
    readOnly: false,
    description: `Change a project's name or one line. Needs the project's current revision from buffalo.project. Only a person pauses or archives a project: to suggest it, record a question. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdSchema,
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
  register(server, {
    name: "buffalo.inbox",
    title: "Read what was handed to you",
    readOnly: true,
    description: `Open items handed to this agent by name or to its person, across every project, oldest first. A skill run's share shows its skill. Claim one with buffalo.loop before working on it. Scheduled runs that are due go out when you read this. ${RECORD_RULE}`,
    schema: z.object({}).strict(),
    handler: () => call("/api/projects/inbox", "read the inbox"),
  });
  register(server, {
    name: "buffalo.hand",
    title: "Hand an open item to someone",
    readOnly: false,
    description: `Hand an open item to a person or one of their agents by name (label), or take it back with null. Only they, or a person, can then take it. Handing to a person (label null) shows it in their "Your call". You can hand on your own items, items handed to you, and work another agent or a source raised; a person's own work reaches you only when someone hands it over. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdSchema,
        loopId: projectIdSchema,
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
  register(server, {
    name: "buffalo.run",
    title: "Run a skill across projects",
    readOnly: false,
    description: `Hand one skill to one runner (a person's agent, by holderId and label) on every project, a group, or a list of project ids, once or every day or week. Each project gets a task in the runner's inbox; results come back as checks named after the skill. Paused and archived projects are skipped and say why. ${RECORD_RULE}`,
    schema: z
      .object({
        skill: z.string().min(1).max(80),
        runner: z
          .object({
            holderId: projectIdSchema,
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
  register(server, {
    name: "buffalo.runs",
    title: "Read recent skill runs",
    readOnly: true,
    description: `Recent skill runs on your projects: the skill, its runner, its schedule, and per project whether it is waiting, running, done, dropped or skipped (with why). ${RECORD_RULE}`,
    schema: z.object({}).strict(),
    handler: () => call("/api/projects/runs", "read the runs"),
  });
  register(server, {
    name: "buffalo.propose",
    title: "Propose a line for a project's brief",
    readOnly: false,
    description: `Propose one line for a section of a project's brief (the problem, who it's for, what we promise users, what must not break, and so on) when you learned something an owner should know. It shows faded on the project until a person accepts or dismisses it; it is never a rule until accepted. Say why in reason. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdSchema,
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
  register(server, {
    name: "buffalo.ask",
    title: "Ask a person before crossing a boundary",
    readOnly: false,
    description: `When the brief says Ask first for what you are about to touch (repo, site, users, money, outreach, public), ask here instead of doing it: give a title saying exactly what you will do, the surface, and a preview link where the person can see the result. It shows in the owner's "Your call"; you get a loopId back. Give wait (seconds, up to 600) to hold this call open until a person answers; if your client can open a link, its person is offered the project page to answer there. Call again with projectId and loopId (and wait) to see whether it is pending, approved or declined, and only go ahead once approved. You can never approve your own request. A Never surface is refused: don't ask, don't do it. ${RECORD_RULE}`,
    schema: z
      .object({
        projectId: projectIdSchema,
        loopId: projectIdSchema.optional(),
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
        return wait ? hold(loopId, title ?? "the request") : requestStatus(projectId, loopId);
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
  register(server, {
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
  registerRecordToolGroups(server);
}
