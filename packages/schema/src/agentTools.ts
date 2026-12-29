import { z } from "zod";

import { KEY_CONNECTORS, keyConnectorSchema } from "./projectRecord";
import { recordIdSchema } from "./recordId";

/*
 * The tools a signed-in agent calls on the record, each once: whether it
 * reads or writes, what the log of calls keeps from its arguments, and the
 * line a person reads about a call. The MCP server registers these names and
 * the site describes calls to them, so a tool missing here doesn't compile.
 */

export const agentToolNameSchema = z.enum([
  "buffalo.project",
  "buffalo.onboard",
  "buffalo.start",
  "buffalo.record",
  "buffalo.attach",
  "buffalo.connect",
  "buffalo.update",
  "buffalo.share",
  "buffalo.funding",
  "buffalo.scout",
  "buffalo.handoffs",
  "buffalo.handoff",
  "buffalo.handoff_rules",
  "buffalo.team",
  "buffalo.column",
  "buffalo.team_ask",
  "buffalo.roles",
  "buffalo.role_draft",
  "buffalo.role_sync",
  "buffalo.week",
  "buffalo.now",
  "buffalo.account",
  "buffalo.save_to_list",
]);
export type AgentToolName = z.infer<typeof agentToolNameSchema>;

/** What the log keeps of one call: the tool and which record, never its arguments' text. */
export const agentCallDetailSchema = z
  .object({
    /** Events sent with buffalo.record, projects with buffalo.start, candidates with buffalo.onboard. */
    count: z.number().int().min(0).max(1000).optional(),
    /** The source kind buffalo.attach attached, what buffalo.team_ask asked, or "move" when buffalo.handoff moved one. */
    kind: z.string().max(40).optional(),
    /** The connector buffalo.connect named. */
    connector: z.string().max(40).optional(),
    /** buffalo.connect sent a key (true) or asked for a link (false). */
    withKey: z.boolean().optional(),
    /** Which fields buffalo.update changed. */
    fields: z
      .array(z.enum(["name", "line"]))
      .max(2)
      .optional(),
  })
  .strict();
export type AgentCallDetail = z.infer<typeof agentCallDetailSchema>;

/** Only shapes and ids from a call's arguments; anything else is dropped. */
export const agentCallArgsSchema = z
  .object({
    projectId: recordIdSchema.optional().catch(undefined),
    teamId: recordIdSchema.optional().catch(undefined),
    events: z.array(z.unknown()).optional().catch(undefined),
    projects: z.array(z.unknown()).optional().catch(undefined),
    candidates: z.array(z.unknown()).optional().catch(undefined),
    kind: z.string().max(40).optional().catch(undefined),
    handoffId: recordIdSchema.optional().catch(undefined),
    connector: z.string().max(40).optional().catch(undefined),
    key: z.string().optional().catch(undefined),
    // buffalo.share: only whether they were sent, never their text.
    text: z.string().optional().catch(undefined),
    off: z.string().optional().catch(undefined),
    orderPage: z.record(z.string(), z.unknown()).optional().catch(undefined),
    // buffalo.scout: only which one was sent.
    look: z.record(z.string(), z.unknown()).optional().catch(undefined),
    answer: z.record(z.string(), z.unknown()).optional().catch(undefined),
    name: z.string().optional().catch(undefined),
    line: z.string().optional().catch(undefined),
  })
  .catch({});
export type AgentCallArgs = z.infer<typeof agentCallArgsSchema>;

/** Each line's opening verb, and how "Tried to …" takes it. */
const VERBS = {
  Read: "read",
  Started: "start",
  Checked: "check",
  Added: "add",
  Attached: "attach",
  Connected: "connect",
  Asked: "ask",
  Renamed: "rename",
  Changed: "change",
  Handed: "hand",
  Moved: "move",
  Filled: "fill",
  Drafted: "draft",
  Made: "make",
  Shared: "share",
  Turned: "turn",
  Used: "use",
} as const;
type Line = readonly [verb: keyof typeof VERBS, rest: string];

interface Call {
  /** The project's name, or "a project" when it is gone or out of reach. */
  readonly p: string;
  readonly whose: string;
  /** The call named a project or a team. */
  readonly named: boolean;
  readonly detail: AgentCallDetail;
}

interface AgentTool {
  /** `writes-outside` also reads an address, or makes a link anyone can open. */
  readonly acts: "reads" | "writes" | "writes-outside";
  /** What the log keeps from its arguments; nothing when absent. */
  readonly keeps?: (args: AgentCallArgs) => AgentCallDetail;
  readonly line: (call: Call) => Line;
}

function counted(n: number | undefined, one: string, many = `${one}s`) {
  const value = n ?? 0;
  return `${value.toLocaleString("en-US")} ${value === 1 ? one : many}`;
}

const countOf = (sent: readonly unknown[] | undefined): AgentCallDetail => ({
  count: Math.min(1000, sent?.length ?? 0),
});
const kindOf = ({ kind }: AgentCallArgs): AgentCallDetail =>
  kind ? { kind } : {};

const TOOLS: Readonly<Record<AgentToolName, AgentTool>> = {
  "buffalo.project": {
    acts: "reads",
    line: ({ named, whose }) => [
      "Read",
      named ? `${whose} page` : "your projects",
    ],
  },
  "buffalo.onboard": {
    acts: "reads",
    keeps: ({ candidates }) => countOf(candidates),
    line: ({ detail }) =>
      detail.count
        ? [
            "Checked",
            `${counted(detail.count, "repo or site", "repos and sites")} to bring in`,
          ]
        : ["Read", "what to bring in"],
  },
  "buffalo.start": {
    acts: "writes-outside",
    keeps: ({ projects }) => countOf(projects),
    line: ({ detail }) => ["Started", counted(detail.count, "project")],
  },
  "buffalo.record": {
    acts: "writes",
    keeps: ({ events }) => countOf(events),
    line: ({ detail, p }) => [
      "Added",
      `${counted(detail.count, "update")} to ${p}`,
    ],
  },
  "buffalo.attach": {
    acts: "writes-outside",
    keeps: kindOf,
    line: ({ detail, p }) => [
      "Attached",
      `a ${detail.kind ?? "source"} to ${p}`,
    ],
  },
  "buffalo.connect": {
    acts: "writes-outside",
    keeps: ({ connector, key }) =>
      connector
        ? { connector, withKey: Boolean(key) }
        : { withKey: Boolean(key) },
    line: ({ detail, p }) => {
      const connector = keyConnectorSchema.safeParse(detail.connector).data;
      const name = connector ? KEY_CONNECTORS[connector].name : "a source";
      return detail.withKey
        ? ["Connected", `${name} to ${p}`]
        : ["Asked", `for a link to connect ${name} to ${p}`];
    },
  },
  "buffalo.update": {
    acts: "writes",
    keeps: (args) => ({
      fields: (["name", "line"] as const).filter(
        (field) => args[field] !== undefined,
      ),
    }),
    line: ({ detail, p, whose }) =>
      detail.fields?.includes("name")
        ? ["Renamed", p]
        : ["Changed", `${whose} line`],
  },
  "buffalo.share": {
    acts: "writes-outside",
    // What it did, never the note's text.
    keeps: ({ off, text, orderPage }) => ({
      kind: orderPage
        ? Object.keys(orderPage).length
          ? "order-page"
          : "orders"
        : off
          ? "off"
          : text
            ? "note"
            : "list",
    }),
    line: ({ detail, p, whose }) =>
      detail.kind === "off"
        ? ["Turned", `off a note shared from ${p}`]
        : detail.kind === "note"
          ? ["Shared", `a note about ${p} by link`]
          : detail.kind === "order-page"
            ? ["Drafted", `${whose} order page`]
            : detail.kind === "orders"
              ? ["Read", `${whose} order page and orders`]
              : ["Read", `the notes shared from ${p}`],
  },
  "buffalo.funding": {
    acts: "reads",
    line: ({ whose }) => ["Read", `${whose} funding packet`],
  },
  "buffalo.scout": {
    acts: "writes",
    // Never what they're making, who they asked or what came back.
    keeps: ({ look, answer }) => ({
      kind: look ? "look" : answer ? "answer" : "read",
    }),
    line: ({ detail, p }) =>
      detail.kind === "look"
        ? ["Changed", `what ${p} is looking for`]
        : detail.kind === "answer"
          ? ["Added", `who someone on ${p} asked`]
          : ["Read", `what fits ${p}`],
  },
  "buffalo.handoffs": {
    acts: "reads",
    line: ({ named, p }) => [
      "Read",
      named ? `handoffs on ${p}` : "its handoffs",
    ],
  },
  "buffalo.handoff": {
    acts: "writes-outside",
    keeps: ({ handoffId }) => (handoffId ? { kind: "move" } : {}),
    line: ({ detail, p }) =>
      detail.kind === "move"
        ? ["Moved", `a handoff on ${p}`]
        : ["Handed", `off work on ${p}`],
  },
  "buffalo.handoff_rules": {
    acts: "writes",
    line: ({ p }) => ["Used", `the handoff rules on ${p}`],
  },
  "buffalo.team": {
    acts: "reads",
    line: ({ named }) => ["Read", named ? "a team’s table" : "your teams"],
  },
  "buffalo.column": {
    acts: "writes",
    line: ({ p }) => ["Filled", `in a team column for ${p}`],
  },
  "buffalo.team_ask": {
    acts: "writes-outside",
    keeps: kindOf,
    line: ({ detail }) =>
      detail.kind === "start"
        ? ["Asked", "you to start a team"]
        : detail.kind === "join"
          ? ["Read", "a team’s join link"]
          : detail.kind === "invite"
            ? ["Made", "an invite to a team"]
            : ["Asked", "you to change a team"],
  },
  "buffalo.roles": {
    acts: "reads",
    line: () => ["Read", "your organization’s jobs"],
  },
  "buffalo.role_draft": {
    acts: "writes",
    line: () => ["Drafted", "a job for your organization"],
  },
  "buffalo.role_sync": {
    acts: "writes-outside",
    line: () => ["Changed", "your organization’s jobs"],
  },
  "buffalo.week": { acts: "reads", line: () => ["Read", "your week"] },
  "buffalo.now": {
    acts: "reads",
    line: () => ["Read", "what needs you now"],
  },
  "buffalo.account": {
    acts: "reads",
    line: () => ["Read", "what is held about you"],
  },
  "buffalo.save_to_list": {
    acts: "writes",
    line: () => ["Changed", "what’s on your list"],
  },
};

export function agentToolActs(tool: AgentToolName): AgentTool["acts"] {
  return TOOLS[tool].acts;
}

/** Tools an agent called before they became one; their calls are still in the log. */
const RETIRED: ReadonlyMap<string, AgentTool> = new Map([
  [
    "buffalo.handoff_state",
    { acts: "writes", line: ({ p }) => ["Moved", `a handoff on ${p}`] },
  ],
]);

function toolCalled(name: string): AgentTool {
  const known = agentToolNameSchema.safeParse(name);
  return known.success
    ? TOOLS[known.data]
    : (RETIRED.get(name) ?? {
        acts: "writes",
        line: () => ["Used", name],
      });
}

/** What the log says a call did, by its tool: only looked, or wrote. */
export function agentCallDid(tool: string): "read" | "changed" {
  return toolCalled(tool).acts === "reads" ? "read" : "changed";
}

/** The counts and kinds a call leaves in the log; a key's text is never kept. */
export function agentCallDetail(
  tool: string,
  args: AgentCallArgs,
): AgentCallDetail {
  return toolCalled(tool).keeps?.(args) ?? {};
}

/**
 * What a call did, in one plain line from the tool and the record it
 * named; "Tried to …" when it was refused or failed. Only what the call
 * itself carried: never a guess at its result.
 */
export function agentCallWords(call: {
  readonly tool: string;
  readonly projectName: string | null;
  /** The call named a project or a team. */
  readonly named: boolean;
  readonly detail: AgentCallDetail;
  readonly ok: boolean;
}): string {
  const { projectName } = call;
  const [verb, rest] = toolCalled(call.tool).line({
    p: projectName ?? "a project",
    whose: projectName ? `${projectName}’s` : "a project’s",
    named: call.named,
    detail: call.detail,
  });
  return call.ok ? `${verb} ${rest}` : `Tried to ${VERBS[verb]} ${rest}`;
}
