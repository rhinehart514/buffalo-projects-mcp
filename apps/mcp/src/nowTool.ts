import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { briefingText } from "./briefing.js";
import { resolveBaseUrl } from "./context.js";
import { READS } from "./annotations.js";
import { content } from "./format.js";
import { call, projectIdInputSchema, type Json } from "./hosted.js";
import {
  doneOf,
  GOAL_LIMIT,
  goalsOf,
  goalsSummary,
  soonestUnknown,
  type Done,
  type Goal,
} from "./goals.js";
import { busiestRow } from "./lean.js";
import {
  cardsOf,
  cardsSummary,
  nowOf,
  nowSummary,
  type NowCards,
  type NowItem,
} from "./nowRead.js";

/**
 * buffalo.now: the first call of a session, small enough to hold. The goals
 * in play across everything its person has (goals.ts), what got done
 * lately, the facts about the project that moved most, and what is new in
 * the person's week. It composes reads the other tools already make and
 * writes nothing.
 */

export const NOW_TOOL_NAMES = ["buffalo.now"] as const;

const portfolioRead = z.looseObject({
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

const weekRead = z.looseObject({
  since: z.string().nullable().default(null),
  searches: z
    .array(
      z.looseObject({
        rows: z.array(z.looseObject({ firstSeenAt: z.string() })).default([]),
      }),
    )
    .default([]),
  savedChanges: z.array(z.json()).default([]),
  applications: z.array(z.json()).default([]),
});

/**
 * A dated program whose rules wait on a company fact nobody answered: a fact,
 * since nothing says yet that the project may apply.
 */
function waitsOnFacts(raw: Json | null, projectId: string): NowItem | null {
  const program = soonestUnknown(raw);
  return program
    ? {
        kind: "open",
        what: `${program.name} closes ${program.deadline}; whether its stated rules admit this project waits on company facts nobody has answered`,
        call: `buffalo.funding { projectId: "${projectId}", programId: "${program.id}" }`,
        link: program.sourceUrl,
      }
    : null;
}

/** Nights and interests the first answer names; the rest are counted. */
const PERSON_LIMIT = 5;

const personRead = z.looseObject({
  going: z
    .array(
      z.looseObject({
        event: z.string(),
        date: z.string(),
        venue: z.string().nullable().default(null),
        link: z.string(),
        bringing: z.string().nullable().default(null),
      }),
    )
    .default([]),
  interests: z
    .array(
      z.looseObject({
        kind: z.string(),
        what: z.string(),
        level: z.string(),
        link: z.string(),
      }),
    )
    .default([]),
});

/** What their person already said about themselves: where they're going, what they asked to hear about. */
export interface NowPerson {
  readonly going: z.infer<typeof personRead>["going"];
  readonly interests: z.infer<typeof personRead>["interests"];
  /** Nights and interests past the ones listed. */
  readonly more: number;
}

function personOf(raw: Json | null): NowPerson | null {
  const person = personRead.safeParse(raw).data;
  if (!person) {
    return null;
  }
  const going = person.going.slice(0, PERSON_LIMIT);
  const interests = person.interests.slice(0, PERSON_LIMIT);
  return {
    going,
    interests,
    more:
      person.going.length +
      person.interests.length -
      going.length -
      interests.length,
  };
}

/** Plain lines for the nights and interests, so an agent never suggests what they already chose. */
export function personSummary(person: NowPerson | null): string | null {
  if (!person || person.going.length + person.interests.length === 0) {
    return null;
  }
  const lines = [
    ...person.going.map(
      (night) =>
        `- Going: ${night.event}, ${night.date}${night.venue ? ` at ${night.venue}` : ""}${night.bringing ? `, bringing ${night.bringing}` : ""} (${night.link})`,
    ),
    ...person.interests.map(
      (interest) =>
        `- ${interest.kind === "organization" ? "Follows" : "Asked to hear about"}: ${interest.what} (${interest.link})`,
    ),
    ...(person.more > 0
      ? [`- ${person.more} more: buffalo.account counts them all.`]
      : []),
  ];
  return ["Already theirs, so don't offer these as new:", ...lines].join("\n");
}

/** The repo the agent is working in, as the record sees it. */
export interface NowHere {
  readonly repo: string;
  /** yours: on one of their projects. new: on nobody's. taken: on someone else's. unread: it isn't a repository address. */
  readonly status: "yours" | "new" | "taken" | "unread";
  readonly projectId: string | null;
  readonly says: string;
  /** The start that brings it in, only once their person says yes. */
  readonly call: {
    readonly tool: "buffalo.start";
    readonly arguments: {
      readonly projects: { clientId: string; name: string; repo: string }[];
    };
  } | null;
}

const herePlan = z.object({
  candidates: z
    .array(
      z.looseObject({
        status: z.enum(["new", "yours", "taken", "invalid"]),
        projectId: z.string().nullable().default(null),
      }),
    )
    .min(1),
});

/** One candidate for POST /api/projects/plan: the repo an agent says it is in. */
export function hereCandidate(repo: string) {
  const path = repo
    .replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//iu, "")
    .replace(/\.git$/u, "")
    .replace(/\/+$/u, "");
  return {
    clientId: `github:${path.toLowerCase()}`,
    name: path.split("/").at(-1) || path,
    repo,
  };
}

/**
 * How a new repo gets picked up without an import: the agent names the repo
 * it is in, and the first read says whether it is already theirs. Null when
 * the plan could not be read, so the first call never fails on it.
 */
export function hereOf(repo: string, raw: Json | null): NowHere | null {
  const [planned] = herePlan.safeParse(raw).data?.candidates ?? [];
  if (!planned) {
    return null;
  }
  const candidate = hereCandidate(repo);
  if (planned.status === "yours") {
    return {
      repo,
      status: "yours",
      projectId: planned.projectId,
      says: planned.projectId
        ? `${repo} is on one of their projects, and the facts here are about it.`
        : `${repo} is on one of their projects, outside this key's reach.`,
      call: null,
    };
  }
  if (planned.status === "new") {
    return {
      repo,
      status: "new",
      projectId: null,
      says: `${repo} is not on Buffalo Projects. Ask your person once whether to bring it in, and leave it if they say no; with a yes, send call as it is. Nothing was written.`,
      call: { tool: "buffalo.start", arguments: { projects: [candidate] } },
    };
  }
  return {
    repo,
    status: planned.status === "taken" ? "taken" : "unread",
    projectId: null,
    says:
      planned.status === "taken"
        ? `${repo} is on someone else's project; whose stays private. If it is a teammate's, their team's join link brings it to your person: buffalo.team_ask { kind: "join", link }.`
        : `${repo} is not a GitHub repository address, so nothing says whether it is theirs. Send it as owner/name or a github.com URL; a private repo is fine.`,
    call: null,
  };
}

export interface NowWeek {
  /** Saved searches the person keeps. */
  readonly searches: number;
  /** Rows first published after their last look (all of them on a first look). */
  readonly new: number;
  /** Things they saved whose listing changed or came down. */
  readonly savedChanges: number;
  /** Jobs whose apply link they opened. */
  readonly applications: number;
}

export interface NowAnswer {
  /** What their person is trying to get done, read from the record. */
  readonly goals: readonly Goal[];
  /** What they and their agents finished in the last two weeks. */
  readonly done: readonly Done[];
  /** Facts about the focus project that are not goals. */
  readonly now: readonly NowItem[];
  /** The project the facts in `now` are about; null with no project. */
  readonly project: { readonly id: string; readonly name: string } | null;
  readonly projects: number;
  /** Null when this key may not read the person's week. */
  readonly week: NowWeek | null;
  /**
   * Needs you, as their Projects screen shows it: the same cards in the same
   * order. Null when it could not be read.
   */
  readonly cards: NowCards | null;
  /** Null when this key may not read its person, or reaches some projects only. */
  readonly person: NowPerson | null;
  /** The repo the agent said it is in; null when it named none. */
  readonly here: NowHere | null;
  readonly next: string;
}

function weekOf(raw: Json | null): NowWeek | null {
  const week = weekRead.safeParse(raw).data;
  if (!week) {
    return null;
  }
  const rows = week.searches.flatMap((search) => search.rows);
  const { since } = week;
  return {
    searches: week.searches.length,
    new: since
      ? rows.filter((row) => row.firstSeenAt > since).length
      : rows.length,
    savedChanges: week.savedChanges.length,
    applications: week.applications.length,
  };
}

/**
 * The first answer, from reads already made: the goals in play on every
 * project, what got done lately, then the focus project's own facts. Pure,
 * so the protocol test reads it without a network.
 */
export function nowAnswer(input: {
  readonly site: string;
  readonly portfolio: Json | null;
  readonly handoffs: Json | null;
  readonly week: Json | null;
  /** GET /api/queue: the cards on their Projects screen. */
  readonly queue?: Json | null;
  /** GET /api/agents/person: their nights and interests. */
  readonly person?: Json | null;
  readonly here?: NowHere | null;
  /** The project the facts are about, its record and its funding read. */
  readonly focus: {
    readonly id: string;
    readonly record: Json;
    readonly funding?: Json | null;
  } | null;
  readonly at?: Date;
}): NowAnswer {
  const rows = portfolioRead.safeParse(input.portfolio).data?.projects ?? [];
  const nameOf = new Map(rows.map((row) => [row.project.id, row.project.name]));
  const goals = goalsOf({ ...input, names: nameOf });
  const focus = input.focus;
  const week = weekOf(input.week);
  const project = focus
    ? { id: focus.id, name: nameOf.get(focus.id) ?? focus.id }
    : null;
  return {
    goals: goals.slice(0, GOAL_LIMIT),
    done: doneOf(input.handoffs, input.at ?? new Date()),
    now: [
      // Handoffs are goals, so none are passed here.
      ...(focus ? nowOf(focus.id, focus.record, null) : []),
      ...(focus ? [waitsOnFacts(focus.funding ?? null, focus.id)] : []).filter(
        (item) => item !== null,
      ),
    ],
    project,
    projects: rows.length,
    week,
    cards: cardsOf(input.queue ?? null),
    person: personOf(input.person ?? null),
    here: input.here ?? null,
    next: nextOf({
      site: input.site,
      project,
      more: goals.length - GOAL_LIMIT,
      week,
    }),
  };
}

function nextOf(input: {
  readonly site: string;
  readonly project: NowAnswer["project"];
  readonly more: number;
  readonly week: NowWeek | null;
}): string {
  const { project, week } = input;
  const lines = [
    input.more > 0
      ? `${input.more} more goals are in play: buffalo.handoffs lists every handoff.`
      : null,
    project
      ? `The facts above are about ${project.name}: buffalo.project { projectId: "${project.id}" } reads its record, and buffalo.project with no arguments lists the rest.`
      : `No project reaches this key yet. Ask your person what they are working on now, one thing: a sentence starts it as an idea (buffalo.start with a name), and a repo or site starts it already read (buffalo.onboard with that one, then buffalo.start once they say yes), or ${input.site}/projects.`,
    week && week.new + week.savedChanges > 0
      ? `Their week has ${week.new} new for their saved searches and ${week.savedChanges} changed on what they saved: buffalo.week.`
      : null,
    week && week.searches === 0
      ? "They follow no jobs or events search yet: search_jobs and search_events read what is open in Buffalo today."
      : null,
  ];
  return lines.filter((line) => line !== null).join(" ");
}

/** The check-in's own reads: it skips the week, the cards and the person. */
async function readBriefing(projectId: string | undefined): Promise<string> {
  // Without the project list there is nothing true to say, so this one throws.
  const [portfolio, handoffs] = await Promise.all([
    call("/api/projects", "read your projects"),
    call("/api/handoffs", "read your handoffs").catch(() => null),
  ]);
  const rows = portfolioRead.parse(portfolio).projects;
  const row = projectId
    ? rows.find((candidate) => candidate.project.id === projectId)
    : busiestRow(rows);
  if (projectId && !row) {
    throw new Error(
      `No project ${projectId} reaches this key. buffalo.project with no arguments lists the ones that do.`,
    );
  }
  const [record, funding] = row
    ? await Promise.all([
        call(`/api/projects/${row.project.id}`, "read the project").catch(
          () => null,
        ),
        call(`/api/projects/${row.project.id}/funding`, "read funding").catch(
          () => null,
        ),
      ])
    : [null, null];
  return briefingText({
    site: resolveBaseUrl().replace(/\/+$/u, ""),
    handoffs,
    focus: row ? { name: row.project.name, record, funding } : null,
    at: new Date(),
  });
}

export function registerNowTool(server: McpServer): void {
  const schema = z
    .object({
      projectId: projectIdInputSchema
        .describe(
          "Read the facts about this project instead of the one that moved most.",
        )
        .optional(),
      repo: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .optional()
        .describe(
          "The repo you are working in right now, owner/name or its GitHub URL. Its project becomes the one the facts are about; a repo not here yet is offered once.",
        ),
      brief: z
        .boolean()
        .optional()
        .describe(
          "true for a check-in your person did not ask for just now, such as a morning brief or a scheduled run: a few lines of text and no JSON, with one change, one deadline and one thing only they can answer. repo is not read.",
        ),
    })
    .strict();
  server.registerTool(
    "buffalo.now",
    {
      title: "What needs you now",
      description:
        "Call this first in a session: one short answer across everything your person has here, as text and JSON. `goals`: what is in play (open handoffs, the next Stage of `project`, program deadlines, tracked applications, and what another agent is on right now, so you don't start it too), dated ones first. Each says whose `turn` it is (yours: act with `call`; your-person: give them `link`; a-source: it closes when a connected source shows the work), what is `left` and what `closes` it. `cards`: the Needs you cards on their Projects screen, in the same order; act on one only when they say so. `done`: finished in the last two weeks. `now`: facts about the project. `week`: how much is new for their saved searches. `person`: nights they're going to and what they follow, so you don't offer those as new. A part is null when this key may not read it. Pass `repo`, the one you are working in: `here` says whether it is already a project, or new (ask your person once, then send its `call`). For a morning brief or a scheduled check-in, pass `brief: true`: a few lines instead of all this. Facts and calls, never advice. Reads only.",
      inputSchema: schema.shape,
      annotations: READS,
    },
    async (rawInput) => {
      const { projectId, repo, brief } = schema.parse(rawInput);
      if (brief) {
        return {
          content: [{ type: "text", text: await readBriefing(projectId) }],
        };
      }
      // Each read is someone's whole answer elsewhere; here a missed one
      // leaves its part out and never fails the first call.
      const [portfolio, handoffs, week, person, queue, planned] =
        await Promise.all([
        call("/api/projects", "read your projects").catch(() => null),
        call("/api/handoffs", "read your handoffs").catch(() => null),
        call("/api/week", "read your person's week").catch(() => null),
        call("/api/agents/person", "read your person").catch(() => null),
        call("/api/queue", "read their cards").catch(() => null),
        repo
          ? call("/api/projects/plan", "check the repo you are in", {
              method: "POST",
              body: JSON.stringify({ candidates: [hereCandidate(repo)] }),
              timeoutMs: 15_000,
            }).catch(() => null)
          : null,
      ]);
      const here = repo ? hereOf(repo, planned) : null;
      const focusId =
        projectId ??
        here?.projectId ??
        busiestRow(portfolioRead.safeParse(portfolio).data?.projects ?? [])
          ?.project.id;
      const [record, funding] = focusId
        ? await Promise.all([
            call(`/api/projects/${focusId}`, "read the project").catch(
              () => null,
            ),
            call(`/api/projects/${focusId}/funding`, "read funding").catch(
              () => null,
            ),
          ])
        : [null, null];
      const answer = nowAnswer({
        site: resolveBaseUrl().replace(/\/+$/u, ""),
        portfolio,
        handoffs,
        week,
        queue,
        person,
        here,
        focus: focusId && record ? { id: focusId, record, funding } : null,
      });
      const theirs = personSummary(answer.person);
      const cards = cardsSummary(answer.cards);
      return content(
        answer,
        [
          goalsSummary(answer.goals, answer.done),
          ...(answer.now.length ? [nowSummary(answer.now)] : []),
          ...(cards ? [cards] : []),
          ...(theirs ? [theirs] : []),
          ...(here ? [here.says] : []),
          answer.next,
        ].join("\n"),
      );
    },
  );
}
