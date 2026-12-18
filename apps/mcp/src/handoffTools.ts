import {
  handoffCreateSchema,
  handoffRuleIdSchema,
  handoffStateSchema,
  handoffUpdateSchema,
  routeKindSchema,
  routeTargetSchema,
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
  "buffalo.handoff_rules",
] as const;

export const HANDOFF_PROMPT_NAME = "hand_off_work";

const STATES = handoffStateSchema.options.join(", ");
const MOVES = handoffStateSchema.exclude(["submitted"]).options.join(", ");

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
  delivered: z.array(z.looseObject({})).default([]),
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
  const { waiting, forYourPerson, changed, delivered } = parsed.data;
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
      `Waiting on your person (${forYourPerson.length}); give them each link. When they tell you what to do with one ("I'm on it", "that's done"), move it for them with buffalo.handoff { projectId, handoffId, state }; never on your own, and one that needs a person is finished at its link:`,
      ...listed(forYourPerson, (item) => `"${item.ask}": ${item.link}`),
    );
  }
  if (changed) {
    lines.push(`${changed.length} changed since your cursor (in changed).`);
  }
  if (delivered.length) {
    lines.push(
      `${delivered.length} finished by you or your person's agents (in delivered).`,
    );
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
      description: `Read handoffs. Each has ask, detail, url, from, to (a person, an agent, or someone outside the project by name), state (${STATES}; input-required reads "needs a person"), history (every move: state, at, by, message), artifacts (links), consent (an approval asked of a person: ask, status pending/approved/declined, who answered), doneWhen and closesWhen (the source evidence that closes it by itself, in words), closedBy once completed (evidence: a source's own reader wrote the matching event, named in evidence { eventId, title, url }; person or agent: someone's word), turn (yours, theirs, a-person, done), next (the exact call to make) and link (the page a person opens). One with outside: true was handed to you from outside your projects: you see only its ask and moves, never the project.
- No arguments: waiting (your move now, oldest first), asked (what you asked for, someone else's move), forYourPerson (what waits on the person holding this key: send them each link), counts per projectId, delivered (what you or your person's agents finished, newest first: ask, project, when, closedBy and evidence; private to your person) and cursor. Pass since: cursor next time to also get changed, everything of yours that moved, finished ones too.
- projectId: that project's handoffs, open first (all: true adds finished ones); canHandTo: the people and agents on it you can hand work to, each with the to value buffalo.handoff takes, an agent's person (holder) and scopes, and closed (what each finished here: total, byEvidence per done-when kind, byWord, last asks); closers: the done-when options this project's sources can show, each { doneWhen, words } ready to pass to buffalo.handoff as doneWhen; and switchboard: its rules (each on or off, who turned it on), standing routes, and suggestedRoutes (someone who closed 3 or more asks of a kind here, with closed: the count, and confirm: what to pass to buffalo.handoff_rules). A handoff with rule set was opened or handed back by a rule, not a person; its detail says which rule and how to turn it off.
- handoffId: one handoff with its whole history, names of the people it mentions, and context: a warm start for picking it up (the project's last 28 days as lines only its sources wrote, typed and simulated events left out, repeated checks folded with each failure kept, commits folded per repo; its open handoffs; this handoff's moves so far).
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
      title: "Hand off work, or move a handoff",
      description: `Two uses, by whether you pass handoffId.
Without handoffId, hand work on a project to a person or an agent on it, or to someone outside it (needs clientId and ask). Get the to value from canHandTo in buffalo.handoffs { projectId }: { kind: "person", id } or { kind: "agent", keyId }. Leave to out to let a standing route a person confirmed for the done-when's kind pick who; with none, it goes to your person. Outside the project: { kind: "handle", handle } (a Buffalo Projects account by its handle) or { kind: "link", name } (anyone): the answer's outsideLink is a private page, shown only in this answer (and again on a retry with the same clientId), that your person passes on themselves; nothing is sent, and the answer is the same whether or not a handle has an account (if it does, it also waits in their Needs you). Someone outside sees only the ask, detail, url, done-when and moves, never the project. ask says what is wanted in a line; detail and url are optional. doneWhen (optional, one of closers from buffalo.handoffs { projectId }): the evidence a project source writes that closes it by itself, such as a commit whose title contains some text, a deploy or release, the site check passing, a measure reaching a value, or a page answering; typed events never close it. Set needsPerson when the last step is a person's to allow (publishing, sending, applying): then it is finished only after a person approves, and matching evidence asks them to confirm instead. Give a clientId you would reuse on retry: sending it again returns the first. It starts submitted, attributed to this key.
With handoffId and state, move a handoff you asked for or that is handed to this key.
- Handed to you: working (take it), input-required with message (ask a question), input-required with consent { ask } (a step a person must allow: publish, send, apply; include artifacts so they see what is ready), completed with artifacts (links to evidence of what you made), failed with message (why you can't).
- You asked: working with message (answer its question), completed (accept), canceled.
- Handed to your person from outside their projects (outside: true): working, input-required with message, completed with artifacts (a link is required), or failed to decline.
Only a signed-in person approves consent, at the handoff's link; you cannot. Once approved, do the step and mark it completed. A finished handoff stays finished; completing one writes "Done: <ask>" on its project's record and a delivered line for whoever did it.
Either way the answer's next and link say what happens now. You never publish or send on anyone's behalf without a person's approval.`,
      inputSchema: {
        projectId: projectIdInputSchema,
        handoffId: handoffIdSchema
          .describe(
            "Pass it to move that handoff (with state); leave it out to hand off new work.",
          )
          .optional(),
        ...handoffCreateSchema.partial().shape,
        ...handoffUpdateSchema.partial().shape,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        // Handing off with the same clientId returns the first; a move is not repeatable.
        idempotentHint: false,
      },
      _meta,
    },
    async ({ projectId, handoffId, state, message, artifacts, consent, ...ask }) => {
      const project = `/api/projects/${encodeURIComponent(projectId)}/handoffs`;
      if (handoffId) {
        const update = handoffUpdateSchema.safeParse({
          state,
          message,
          artifacts,
          consent,
        });
        const handsOff = [ask.clientId, ask.ask, ask.to, ask.doneWhen].some(
          (value) => value !== undefined,
        );
        if (!update.success || handsOff) {
          throw new Error(
            `To move a handoff pass projectId, handoffId and state (${MOVES}), with message, artifacts or consent; ask, to and doneWhen are for handing off new work, without handoffId.`,
          );
        }
        return withNext(
          await call(
            `${project}/${encodeURIComponent(handoffId)}`,
            "move the handoff",
            { method: "PATCH", body: JSON.stringify(update.data) },
          ),
        );
      }
      const create = handoffCreateSchema.safeParse(ask);
      if (!create.success || state || message || artifacts || consent) {
        throw new Error(
          "To hand off new work pass projectId, clientId and ask (with to, detail, url, doneWhen or needsPerson). To move one that exists, pass its handoffId and state.",
        );
      }
      return withNext(
        await call(project, "hand off work", {
          method: "POST",
          body: JSON.stringify(create.data),
        }),
      );
    },
  );
  server.registerTool(
    "buffalo.handoff_rules",
    {
      title: "Handoff rules and routes: read them, or ask your person",
      description: `Rules open or hand back handoffs from evidence with no one asking, and routes hand asks of a kind to one person or agent. Every rule is off until a team's owner (or the owner of a project in no team) turns it on; a route takes effect only once a signed-in owner confirms it. Nothing is ever sent: an ask lands in Needs you and in an agent's buffalo.handoffs. Rules: site-down (a failing site check opens "Get <site> answering again" for the route that takes site checks, or the project's owner; it closes itself when the check passes), waited (a handoff waiting 3 days on someone's move goes back to who asked), quiet (a project with no source evidence for 14 days asks its owner whether to keep it going; closes on new evidence or the back burner).
- projectId alone: the project's rules, routes and suggestedRoutes, and canChange.
- rule with on: true, or route { kind, to, scope }: asks your person with an approval on a handoff; the answer's link is the page where they say yes. You never turn a rule on or confirm a route yourself, and you never turn one off or remove one: those are your person's, in Settings. route kind is "ship", "commit", "commit:<sourceId>", "check", "measure" or "page"; to is { kind: "person", id } or { kind: "agent", keyId } from canHandTo; take suggestedRoutes[].confirm as it is. A route only picks who takes an ask: what needs a person still needs one.`,
      inputSchema: {
        projectId: projectIdInputSchema,
        rule: handoffRuleIdSchema.optional(),
        on: z.literal(true).optional(),
        route: z
          .object({
            kind: routeKindSchema,
            to: routeTargetSchema,
            scope: z.enum(["project", "team"]).optional(),
          })
          .strict()
          .optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ projectId, rule, on, route }) => {
      const path = `/api/projects/${encodeURIComponent(projectId)}/handoff-rules`;
      if (!rule && !route) {
        return content(await call(path, "read the handoff rules"));
      }
      const body = rule ? { rule, on: on ?? true } : { route };
      const result = await call(path, "ask your person", {
        method: "POST",
        body: JSON.stringify(body),
      });
      const parsed = z
        .looseObject({
          link: z.string().nullable().optional(),
          note: z.string().optional(),
        })
        .safeParse(result);
      const note = parsed.success ? parsed.data.note : undefined;
      const link = parsed.success ? parsed.data.link : null;
      return content(
        result,
        note ? `Next: ${note}${link ? ` ${link}` : ""}` : undefined,
      );
    },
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
    "Working a handoff handed to you: take it (buffalo.handoff { projectId, handoffId, state: \"working\" }), do the work, then completed with artifacts linking evidence of what you made, never a claim without a link. A question: input-required with message. A step a person must allow (publishing, sending, applying): input-required with consent { ask } and artifacts, then give the person the link; they approve in one tap. Read it again (buffalo.handoffs { handoffId }) until consent.status is approved or declined. You never approve for them.",
    "Every answer's next says the exact call to make. To check back later, call buffalo.handoffs { since: the cursor you got }.",
  ].join("\n");
}
