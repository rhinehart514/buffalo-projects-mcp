import {
  handoffCreateSchema,
  handoffStateSchema,
  handoffUpdateSchema,
} from "@buffalo/schema";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { content } from "./format.js";
import { call, projectIdInputSchema, type Json } from "./hosted.js";

/**
 * Handoffs for agents: work handed between people and agents on one project,
 * in the A2A task shape. Every handoff and move is attributed to this key.
 * Every handoff read carries `turn` (whose move it is), `next` (the call to
 * make) and `link` (the page a person opens to read it and approve).
 */

export const HANDOFF_TOOL_NAMES = [
  "buffalo.handoffs",
  "buffalo.handoff",
  "buffalo.handoff_state",
] as const;

export const HANDOFF_PROMPT_NAME = "hand_off_work";

const STATES = handoffStateSchema.options.join(", ");

const handoffIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u)
  .describe(
    "The handoff's id: the id of any handoff buffalo.handoffs or buffalo.handoff returned.",
  );

const sinceSchema = z
  .string()
  .datetime()
  .describe(
    "The cursor from your last buffalo.handoffs read: adds changed, every handoff of yours that moved since, finished ones too.",
  );

const handoffLine = z.looseObject({
  ask: z.string().optional(),
  projectName: z.string().optional(),
  next: z.string().optional(),
  link: z.string().optional(),
});
type HandoffLineRead = z.infer<typeof handoffLine>;

/** The handoff's own next line rides first, so an agent reads it before the JSON. */
function withNext(result: Json) {
  const parsed = z.looseObject({ handoff: handoffLine }).safeParse(result);
  const handoff = parsed.success ? parsed.data.handoff : null;
  return content(result, handoff?.next ? `Next: ${handoff.next}` : undefined);
}

const waitingRead = z.looseObject({
  waiting: z.array(handoffLine).default([]),
  forYourPerson: z.array(handoffLine).default([]),
  changed: z.array(handoffLine).nullable().default(null),
});

const SHOWN = 5;

function listed(
  items: readonly HandoffLineRead[],
  line: (item: HandoffLineRead) => string,
) {
  const shown = items
    .slice(0, SHOWN)
    .map((item, index) => `${index + 1}. ${line(item)}`);
  if (items.length > SHOWN) {
    shown.push(`…and ${items.length - SHOWN} more in the JSON.`);
  }
  return shown;
}

/**
 * What to do, before the JSON: each handoff that is this agent's move with
 * its next call, and each link its person needs.
 */
function waitingSummary(result: Json): string | undefined {
  const parsed = waitingRead.safeParse(result);
  if (!parsed.success) {
    return undefined;
  }
  const { waiting, forYourPerson, changed } = parsed.data;
  const lines = [
    waiting.length
      ? `Your move (${waiting.length}), oldest first; do each:`
      : "Nothing is your move.",
    ...listed(
      waiting,
      (item) => `"${item.ask}" (${item.projectName}): ${item.next}`,
    ),
  ];
  if (forYourPerson.length) {
    lines.push(
      `Waiting on your person (${forYourPerson.length}); give them each link:`,
      ...listed(forYourPerson, (item) => `"${item.ask}": ${item.link}`),
    );
  }
  if (changed) {
    lines.push(`${changed.length} changed since your cursor (in changed).`);
  }
  lines.push("Pass cursor as since next time to see only what changed.");
  return lines.join("\n");
}

type JsonObject = { [key: string]: Json };

function isObject(value: Json): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * A list read carries each handoff's latest move and how many moves it has,
 * not every move: ten handoffs with their full histories were 18K characters,
 * more than a standup needs. buffalo.handoffs { handoffId } has the history.
 */
export function compactHandoffList(result: Json): Json {
  const one = (item: Json): Json => {
    if (!isObject(item)) {
      return item;
    }
    const history = item["history"];
    if (!Array.isArray(history)) {
      return item;
    }
    const { history: _history, ...rest } = item;
    return { ...rest, lastMove: history.at(-1) ?? null, moves: history.length };
  };
  if (!isObject(result)) {
    return result;
  }
  return Object.fromEntries(
    Object.entries(result).map(([key, value]) => [
      key,
      Array.isArray(value) ? value.map(one) : value,
    ]),
  );
}

/** appUri: the card a host draws handoffs in, when it draws MCP Apps. */
export function registerHandoffTools(server: McpServer, appUri?: string): void {
  const _meta = appUri
    ? { ui: { resourceUri: appUri, visibility: ["model", "app"] } }
    : undefined;
  server.registerTool(
    "buffalo.handoffs",
    {
      title: "Handoffs: your move, one project's, or one handoff",
      description: `Read handoffs. Each has ask, detail, url, from, to, state (${STATES}; input-required reads "needs a person"), history (every move: state, at, by, message), artifacts (links), consent (an approval asked of a person: ask, status pending/approved/declined, who answered), turn (yours, theirs, a-person, done), next (the exact call to make) and link (the page a person opens).
- No arguments: waiting (your move now, oldest first), asked (what you asked for, someone else's move), forYourPerson (what waits on the person holding this key: send them each link), counts per projectId, and cursor. Pass since: cursor next time to also get changed, everything of yours that moved, finished ones too.
- projectId: that project's handoffs, open first (all: true adds finished ones), and canHandTo: the people and agents on it you can hand work to, each with the to value buffalo.handoff takes.
- handoffId: one handoff with its whole history, and names of the people it mentions.
Lists carry each handoff's lastMove and moves (how many) in place of history.`,
      inputSchema: {
        projectId: projectIdInputSchema.optional(),
        all: z.boolean().optional(),
        handoffId: handoffIdSchema.optional(),
        since: sinceSchema.optional(),
      },
      annotations: { readOnlyHint: true },
      _meta,
    },
    async ({ projectId, all, handoffId, since }) => {
      if (handoffId) {
        return withNext(
          await call(
            `/api/handoffs/${encodeURIComponent(handoffId)}`,
            "read the handoff",
          ),
        );
      }
      if (projectId) {
        return content(
          compactHandoffList(
            await call(
              `/api/projects/${encodeURIComponent(projectId)}/handoffs${all ? "?state=all" : ""}`,
              "read the project's handoffs",
            ),
          ),
        );
      }
      const result = await call(
        `/api/handoffs${since ? `?since=${encodeURIComponent(since)}` : ""}`,
        "read handoffs",
      );
      return content(compactHandoffList(result), waitingSummary(result));
    },
  );
  server.registerTool(
    "buffalo.handoff",
    {
      title: "Hand off work on a project",
      description:
        "Hand work on a project to a person or an agent on it. Get the to value from canHandTo in buffalo.handoffs { projectId }: { kind: \"person\", id } or { kind: \"agent\", keyId }. ask says what is wanted in a line; detail and url are optional. Set needsPerson when the last step is a person's to allow (publishing, sending, applying): then it is finished only after a person approves. Give a clientId you would reuse on retry: sending it again returns the first. It starts submitted, attributed to this key; the answer's next and link say what happens now. You never publish or send on anyone's behalf without a person's approval.",
      inputSchema: {
        projectId: projectIdInputSchema,
        ...handoffCreateSchema.shape,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
      _meta,
    },
    async ({ projectId, ...input }) =>
      withNext(
        await call(
          `/api/projects/${encodeURIComponent(projectId)}/handoffs`,
          "hand off work",
          { method: "POST", body: JSON.stringify(input) },
        ),
      ),
  );
  server.registerTool(
    "buffalo.handoff_state",
    {
      title: "Move a handoff",
      description: `Move a handoff you asked for or that is handed to this key; the answer's next says what comes after.
- Handed to you: working (take it), input-required with message (ask a question), input-required with consent { ask } (a step a person must allow: publish, send, apply; include artifacts so they see what is ready), completed with artifacts (links to evidence of what you made), failed with message (why you can't).
- You asked: working with message (answer its question), completed (accept), canceled.
Only a signed-in person approves consent, at the handoff's link; you cannot. Once approved, do the step and mark it completed. A finished handoff stays finished.`,
      inputSchema: {
        projectId: projectIdInputSchema,
        handoffId: handoffIdSchema,
        ...handoffUpdateSchema.shape,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
      _meta,
    },
    async ({ projectId, handoffId, ...update }) =>
      withNext(
        await call(
          `/api/projects/${encodeURIComponent(projectId)}/handoffs/${encodeURIComponent(handoffId)}`,
          "move the handoff",
          { method: "PATCH", body: JSON.stringify(update) },
        ),
      ),
  );
  server.registerPrompt(
    HANDOFF_PROMPT_NAME,
    {
      title: "Hand off work, or pick up what waits on you",
      description:
        "Walks through handing work to a person or agent on a project, or working what is handed to you, with Buffalo Projects' handoff tools.",
      argsSchema: {
        ask: z
          .string()
          .optional()
          .describe(
            "What you want done, in a line. Leave out to pick up work.",
          ),
        projectId: z
          .string()
          .optional()
          .describe("The project, if you know it."),
      },
    },
    ({ ask, projectId }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: handoffPromptText(ask, projectId),
          },
        },
      ],
    }),
  );
}

export function handoffPromptText(ask?: string, projectId?: string): string {
  const project = projectId
    ? `the project ${projectId}`
    : "the project (buffalo.project with no projectId lists them; use projects[].project.id)";
  const lines = ask
    ? [
        `Hand this off on Buffalo Projects: "${ask}".`,
        `1. Call buffalo.handoffs { projectId } for ${project}. canHandTo lists who can take it: people and agents, each with its to value. Pick the one the person named; if it is unclear who, ask the person, never guess.`,
        "2. Call buffalo.handoff { projectId, clientId, ask, to } with a short ask and any detail or url. Set needsPerson when the last step publishes, sends or applies.",
        "3. Tell the person who has it and give them the link from the answer.",
      ]
    : [
        "Pick up handoffs on Buffalo Projects.",
        "1. Call buffalo.handoffs with no arguments. waiting is your move; forYourPerson is what waits on your person: give them each link.",
      ];
  return [
    ...lines,
    "Working a handoff handed to you: take it (buffalo.handoff_state state working), do the work, then completed with artifacts linking evidence of what you made, never a claim without a link. A question: input-required with message. A step a person must allow (publishing, sending, applying): input-required with consent { ask } and artifacts, then give the person the link; they approve in one tap. Read it again (buffalo.handoffs { handoffId }) until consent.status is approved or declined. You never approve for them.",
    "Every answer's next says the exact call to make. To check back later, call buffalo.handoffs { since: the cursor you got }.",
  ].join("\n");
}
