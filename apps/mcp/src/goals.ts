import { z } from "zod";

import type { Json } from "./hosted.js";

/**
 * Goals (12/17): what a person is trying to get done, read from what Buffalo
 * Projects already holds and never typed in as a goal. An open handoff, the
 * project's next Stage, an open program with a deadline its facts meet, and
 * the applications they track. Each says whose turn it is, what is left and
 * what closes it; most close on what a source shows. Nothing here is stored:
 * a person changes a goal by changing the thing it is read from (cancel the
 * handoff, move the project to the back burner, mark the application).
 * Buffalo Projects derives goals, it never proposes one.
 */

/** Goals listed before the answer says how many more there are. */
export const GOAL_LIMIT = 7;
/** Things done listed, newest first. */
export const DONE_LIMIT = 5;
/** How far back "done lately" reads. */
const DONE_DAYS = 14;
/** Applications named inside the one goal that counts them. */
const APPLICATIONS_NAMED = 3;

export const goalSchema = z.object({
  /** What it was read from. */
  from: z.enum(["handoff", "focus", "stage", "program", "applications"]),
  goal: z.string(),
  /** The project it is on; null for something about the person's week. */
  project: z.string().nullable(),
  /**
   * yours: this agent can act now. your-person: a person has to.
   * an-agent: an agent said in the last half hour that it is on this now.
   * a-source: it moves when a connected source shows it. someone-else: it
   * waits on whoever was asked.
   */
  turn: z.enum([
    "yours",
    "your-person",
    "an-agent",
    "a-source",
    "someone-else",
  ]),
  /** What is still missing, as the record states it. */
  left: z.array(z.string()),
  /** What closes it; null when whoever asked closes it by hand. */
  closes: z.string().nullable(),
  /** The date it has to happen by, when its source gives one. */
  by: z.string().nullable(),
  /** The exact call that acts on it or reads it deeper. */
  call: z.string().nullable(),
  /** A page for the person, when there is one. */
  link: z.string().nullable(),
});
export type Goal = z.infer<typeof goalSchema>;

export const doneSchema = z.object({
  what: z.string(),
  project: z.string().nullable(),
  at: z.string(),
  /** True when a source's own evidence closed it; false when someone said so. */
  shown: z.boolean(),
  /** The evidence that closed it, when a source showed it. */
  evidence: z.string().nullable(),
  link: z.string().nullable(),
});
export type Done = z.infer<typeof doneSchema>;

const handoffRead = z.looseObject({
  id: z.string().optional(),
  projectId: z.string().optional(),
  projectName: z.string().optional(),
  ask: z.string().optional(),
  next: z.string().optional(),
  link: z.string().optional(),
  closesWhen: z.string().nullish(),
});

const handoffsRead = z.looseObject({
  waiting: z.array(handoffRead).default([]),
  forYourPerson: z.array(handoffRead).default([]),
  asked: z.array(handoffRead).default([]),
  delivered: z
    .array(
      z.looseObject({
        ask: z.string(),
        projectName: z.string().nullable().default(null),
        closedAt: z.string(),
        closedBy: z.string(),
        evidence: z
          .looseObject({
            title: z.string(),
            url: z.string().nullable().default(null),
          })
          .nullable()
          .default(null),
      }),
    )
    .default([]),
});

const recordRead = z.looseObject({
  project: z.looseObject({ name: z.string() }).optional(),
  recent: z
    .array(
      z.looseObject({
        kind: z.string(),
        title: z.string().default(""),
        at: z.string(),
        actor: z
          .looseObject({ kind: z.string(), label: z.string().optional() })
          .optional(),
      }),
    )
    .default([]),
  state: z
    .looseObject({
      nextStage: z
        .looseObject({
          to: z.string(),
          items: z
            .array(z.looseObject({ label: z.string(), done: z.boolean() }))
            .default([]),
        })
        .nullish(),
    })
    .optional(),
  measures: z.looseObject({ backBurner: z.boolean().optional() }).nullish(),
});

const fundingRead = z.looseObject({
  programs: z
    .array(
      z.looseObject({
        id: z.string(),
        name: z.string(),
        deadline: z.string().nullable().default(null),
        status: z.string().optional(),
        fit: z.string(),
        sourceUrl: z.string().nullable().default(null),
        submitted: z.boolean().default(false),
      }),
    )
    .default([]),
});
type Program = z.infer<typeof fundingRead>["programs"][number];

const weekRead = z.looseObject({
  applications: z
    .array(
      z.looseObject({
        title: z.string(),
        employer: z.string(),
        answer: z.string(),
        mark: z.string().nullable().default(null),
        posting: z.looseObject({ state: z.string() }).optional(),
      }),
    )
    .default([]),
});

function handoffGoals(
  raw: Json | null,
  names: ReadonlyMap<string, string>,
): Goal[] {
  const read = handoffsRead.safeParse(raw).data;
  const goal =
    (turn: Goal["turn"]) =>
    (item: z.infer<typeof handoffRead>): Goal => ({
      from: "handoff",
      goal: item.ask ?? "A handoff",
      project: item.projectName ?? names.get(item.projectId ?? "") ?? null,
      turn,
      left: [],
      closes: item.closesWhen ?? null,
      by: null,
      call: turn === "yours" ? (item.next ?? null) : null,
      link: item.link ?? null,
    });
  // One a person asked of themselves is in two lists; it is one goal.
  const seen = new Set<string>();
  const once = (item: z.infer<typeof handoffRead>) => {
    if (item.id && seen.has(item.id)) {
      return false;
    }
    if (item.id) {
      seen.add(item.id);
    }
    return true;
  };
  return [
    ...(read?.waiting ?? []).filter(once).map(goal("yours")),
    ...(read?.forYourPerson ?? []).filter(once).map(goal("your-person")),
    ...(read?.asked ?? []).filter(once).map(goal("someone-else")),
  ];
}

/** The kind of source a "linked" step of the next Stage waits on. */
const LINKED = /^A (repo|site) linked$/u;

function stageGoal(
  projectId: string,
  project: string | null,
  raw: Json,
): Goal | null {
  const record = recordRead.safeParse(raw).data;
  const next = record?.state?.nextStage;
  // A project on the back burner is one its person said isn't a goal now.
  if (!next || record.measures?.backBurner === true) {
    return null;
  }
  const left = next.items.filter((item) => !item.done).map((i) => i.label);
  const kind = left.map((label) => LINKED.exec(label)?.[1]).find(Boolean);
  return {
    from: "stage",
    // "Reach used" read as jargon to a first-time agent (12/17): name it a Stage.
    goal: `Reach the ${next.to.charAt(0).toUpperCase()}${next.to.slice(1)} Stage`,
    project,
    turn: "a-source",
    left,
    closes:
      "Its Stage moves when a connected source shows this; nothing typed moves it. After the work, buffalo.attach the same source again to read it now",
    by: null,
    call: kind
      ? `buffalo.attach { projectId: "${projectId}", kind: "${kind}", ref: <its address> }`
      : `buffalo.project { projectId: "${projectId}" }`,
    link: null,
  };
}

/** A focus line is what an agent is doing now; it lapses after this long. */
const FOCUS_MS = 30 * 60_000;

/**
 * What an agent said it is working on in the last half hour, newest per
 * agent: the person's other agents see it and don't start the same thing.
 */
function focusGoals(project: string | null, raw: Json, now: Date): Goal[] {
  const after = new Date(now.getTime() - FOCUS_MS).toISOString();
  const newest = new Map<string, string>();
  for (const event of recordRead.safeParse(raw).data?.recent ?? []) {
    const who = event.actor?.kind === "agent" ? event.actor.label : undefined;
    if (
      event.kind !== "focus" ||
      !who ||
      !event.title ||
      event.at < after ||
      newest.has(who)
    ) {
      continue;
    }
    newest.set(who, event.title);
  }
  return [...newest].map(
    ([who, title]): Goal => ({
      from: "focus",
      goal: `${title} (${who} is on it)`,
      project,
      turn: "an-agent",
      left: [],
      closes:
        "It lapses half an hour after it was said; the work shows when its source is read",
      by: null,
      call: null,
      link: null,
    }),
  );
}

const dated = (program: Program) =>
  program.status === "deadline" &&
  !program.submitted &&
  program.deadline !== null;

function byDeadline(a: Program, b: Program): number {
  return (a.deadline ?? "").localeCompare(b.deadline ?? "");
}

/** Every open program with a deadline that the project's facts meet and nobody applied to. */
function programGoals(
  projectId: string,
  project: string | null,
  raw: Json | null,
): Goal[] {
  const programs = fundingRead.safeParse(raw).data?.programs ?? [];
  return programs
    .filter((program) => program.fit === "open" && dated(program))
    .sort(byDeadline)
    .map(
      (program): Goal => ({
        from: "program",
        goal: `Apply to ${program.name}`,
        project,
        turn: "your-person",
        left: [
          "A draft from its packet",
          "A person reviews it and sends it to the program",
        ],
        closes:
          "A submission recorded with its receipt: buffalo.record kind submission",
        by: program.deadline,
        call: `buffalo.funding { projectId: "${projectId}", programId: "${program.id}" }`,
        link: program.sourceUrl,
      }),
    );
}

/**
 * The dated program closing soonest whose rules wait on a company fact
 * nobody answered: a fact for `now`, not a goal, since nothing says the
 * project may apply.
 */
export function soonestUnknown(raw: Json | null): Program | null {
  const programs = fundingRead.safeParse(raw).data?.programs ?? [];
  return (
    programs
      .filter((program) => program.fit === "unknown" && dated(program))
      .sort(byDeadline)
      .at(0) ?? null
  );
}

function applicationsGoal(raw: Json | null): Goal | null {
  const waiting = (weekRead.safeParse(raw).data?.applications ?? []).filter(
    (application) =>
      application.answer === "applied" &&
      application.mark === null &&
      application.posting?.state !== "closed",
  );
  if (waiting.length === 0) {
    return null;
  }
  return {
    from: "applications",
    goal:
      waiting.length === 1
        ? "Hear back on 1 application"
        : `Hear back on ${waiting.length} applications`,
    project: null,
    turn: "someone-else",
    left: waiting
      .slice(0, APPLICATIONS_NAMED)
      .map((application) => `${application.title} at ${application.employer}`),
    closes:
      "Your person marks each Heard back, or its listing comes down at its source",
    by: null,
    call: "buffalo.week",
    link: null,
  };
}

const TURN_ORDER: Goal["turn"][] = [
  "yours",
  "your-person",
  "an-agent",
  "a-source",
  "someone-else",
];

/** Dated goals first, soonest first; then by whose turn it is. */
function inOrder(a: Goal, b: Goal): number {
  if (a.by !== b.by) {
    return (a.by ?? "9999").localeCompare(b.by ?? "9999");
  }
  return TURN_ORDER.indexOf(a.turn) - TURN_ORDER.indexOf(b.turn);
}

/** Every goal in play, in order. Pure: reads answers other tools already return. */
export function goalsOf(input: {
  readonly handoffs: Json | null;
  readonly week: Json | null;
  readonly focus: {
    readonly id: string;
    readonly record: Json;
    readonly funding?: Json | null;
  } | null;
  /** Project names by id, for a handoff read that carries only the id. */
  readonly names?: ReadonlyMap<string, string>;
  readonly at?: Date;
}): Goal[] {
  const { focus } = input;
  const names = input.names ?? new Map<string, string>();
  const name = focus
    ? (names.get(focus.id) ??
      recordRead.safeParse(focus.record).data?.project?.name ??
      null)
    : null;
  const stage = focus ? stageGoal(focus.id, name, focus.record) : null;
  const applications = applicationsGoal(input.week);
  return [
    ...handoffGoals(input.handoffs, names),
    ...(focus ? focusGoals(name, focus.record, input.at ?? new Date()) : []),
    ...(stage ? [stage] : []),
    ...(focus ? programGoals(focus.id, name, focus.funding ?? null) : []),
    ...(applications ? [applications] : []),
  ].sort(inOrder);
}

/** What their person and their agents finished lately, newest first. */
export function doneOf(handoffs: Json | null, now: Date): Done[] {
  const after = new Date(now.getTime() - DONE_DAYS * 86_400_000).toISOString();
  return (handoffsRead.safeParse(handoffs).data?.delivered ?? [])
    .filter((line) => line.closedAt >= after)
    .sort((a, b) => b.closedAt.localeCompare(a.closedAt))
    .slice(0, DONE_LIMIT)
    .map((line) => ({
      what: line.ask,
      project: line.projectName,
      at: line.closedAt,
      shown: line.closedBy === "evidence",
      evidence: line.evidence?.title ?? null,
      link: line.evidence?.url ?? null,
    }));
}

const TURN_WORDS: Record<Goal["turn"], string> = {
  yours: "your move",
  "your-person": "your person's move",
  "an-agent": "an agent is on it now",
  "a-source": "moves when a source shows it",
  "someone-else": "waits on who was asked",
};

function goalLine(goal: Goal, index: number): string {
  const parts = [
    `${index + 1}. ${goal.goal}${goal.project ? ` (${goal.project})` : ""}`,
    goal.by ? `by ${goal.by}` : null,
    TURN_WORDS[goal.turn],
    goal.left.length ? `left: ${goal.left.join("; ")}` : null,
    goal.closes ? `closes on: ${goal.closes}` : null,
    goal.turn === "your-person" && goal.link ? `give them ${goal.link}` : null,
  ];
  const line = parts.filter((part) => part !== null).join(" · ");
  return goal.call ? `${line}: ${goal.call}` : line;
}

/** Goals and what got done, as text read before the JSON. */
export function goalsSummary(
  goals: readonly Goal[],
  done: readonly Done[],
): string {
  const lines = goals.length
    ? [`Goals in play (${goals.length}):`, ...goals.map(goalLine)]
    : ["No goal is in play: nothing is handed off, due or tracked yet."];
  const finished = done.map(
    (line) =>
      `- ${line.what}${line.project ? ` (${line.project})` : ""}, ${line.at.slice(0, 10)}, ${
        line.shown
          ? `shown by its source${line.evidence ? `: ${line.evidence}` : ""}`
          : "said done, not shown by a source"
      }`,
  );
  return [...lines, ...(finished.length ? ["Done lately:", ...finished] : [])]
    .join("\n")
    .trim();
}
