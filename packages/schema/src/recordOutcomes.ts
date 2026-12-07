import { z } from "zod";

import {
  groupNameSchema,
  recordStageSchema,
  runTargetSchema,
} from "./projectRecord";

/**
 * Two things the record learns from work already recorded, with nothing
 * inferred: one call across many projects read back as one table (fan-out),
 * and what each measure, check and serious count read before and after a
 * ship (outcomes). An outcome says what moved after, never why.
 */

const id = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u);
const iso = z.string().datetime();

/* Fan-out */

/** The skill a question run is filed under, so its answers read as one check. */
export const FANOUT_QUESTION_SKILL = "answer";

export const fanoutInputSchema = z
  .object({
    /** A skill the runner has, or leave it out and ask a plain question. */
    skill: z.string().trim().min(1).max(80).optional(),
    question: z.string().trim().min(1).max(500).optional(),
    target: runTargetSchema,
    /** Who does it; an agent asking defaults to itself. */
    runner: z
      .object({ holderId: id, label: z.string().trim().min(1).max(60) })
      .strict()
      .optional(),
    clientId: z.string().trim().min(1).max(200).optional(),
  })
  .strict()
  .refine((input) => Boolean(input.skill) !== Boolean(input.question), {
    message: "Send a skill or a question, not both",
  });
export type FanoutInput = z.infer<typeof fanoutInputSchema>;

export const fanoutRowSchema = z
  .object({
    projectId: id,
    projectName: z.string(),
    status: z.enum(["waiting", "running", "done", "dropped", "skipped"]),
    /** The check named after the skill, when the runner recorded one. */
    result: z.enum(["pass", "warn", "fail"]).nullable(),
    /** The runner's one line: the check's title, or why it was skipped. */
    line: z.string().nullable(),
    by: z.string().nullable(),
    at: iso.nullable(),
  })
  .strict();
export type FanoutRow = z.infer<typeof fanoutRowSchema>;

const RESULT_ORDER = { fail: 0, warn: 1, pass: 2 } as const;

/** Failures first, then warnings, passes, and what hasn't answered yet. */
export function sortFanoutRows(rows: readonly FanoutRow[]): FanoutRow[] {
  return [...rows].sort(
    (a, b) =>
      (a.result ? RESULT_ORDER[a.result] : 3) -
        (b.result ? RESULT_ORDER[b.result] : 3) ||
      a.projectName.localeCompare(b.projectName),
  );
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** Counts by result, the failures named: the summary when no model writes one. */
export function fanoutSummary(rows: readonly FanoutRow[]): string {
  const count = (test: (row: FanoutRow) => boolean) => rows.filter(test).length;
  const parts = [
    [count((r) => r.result === "pass"), "pass"],
    [count((r) => r.result === "warn"), "to watch"],
    [count((r) => r.result === "fail"), "failing"],
    [
      count(
        (r) =>
          r.result === null && (r.status === "waiting" || r.status === "running"),
      ),
      "waiting",
    ],
    [count((r) => r.status === "skipped"), "skipped"],
  ] as const;
  const counts = parts
    .filter(([n]) => n > 0)
    .map(([n, word]) => `${n} ${word}`)
    .join(", ");
  const failing = rows
    .filter((r) => r.result === "fail")
    .map((r) => (r.line ? `${r.projectName} (${r.line})` : r.projectName));
  return [
    `${plural(rows.length, "project")}: ${counts || "nothing back yet"}.`,
    failing.length ? `Failing: ${failing.join("; ")}.` : null,
  ]
    .filter(Boolean)
    .join(" ");
}

/** What a caller's own model is asked, with the table as the only source. */
export function fanoutPrompt(skill: string, rows: readonly FanoutRow[]): string {
  const table = rows
    .map(
      (r) =>
        `- ${r.projectName}: ${r.result ?? r.status}${r.line ? ` — ${r.line}` : ""}`,
    )
    .join("\n");
  return [
    `Results of "${skill}" across ${plural(rows.length, "project")}:`,
    table,
    "",
    "Summarize in at most three short lines for a founder: what failed and where, what's still waiting, and anything most projects share. Use only the lines above; don't guess causes or add advice.",
  ].join("\n");
}

/* Outcomes */

/** A measure's kind, the only part of its name the shared pool keeps. */
export const measureCategorySchema = z.enum([
  "users",
  "signups",
  "revenue",
  "traffic",
]);
export type MeasureCategory = z.infer<typeof measureCategorySchema>;

const CATEGORY_WORDS: readonly [MeasureCategory, RegExp][] = [
  ["signups", /\b(sign[- ]?ups?|waitlist|registrations?|leads?)\b/iu],
  [
    "users",
    /\b(users?|customers?|installs?|members?|subscribers?|families|units in field)\b/iu,
  ],
  ["revenue", /\b(revenue|mrr|arr|sales|orders?|payments?|gmv)\b/iu],
  ["traffic", /\b(visits?|visitors?|views?|sessions?|traffic|clicks?)\b/iu],
];

export function measureCategory(name: string): MeasureCategory | null {
  return CATEGORY_WORDS.find(([, pattern]) => pattern.test(name))?.[0] ?? null;
}

export const OUTCOME_WINDOW_DAYS = 7;

const point = z.object({ value: z.number(), at: iso }).strict();

export const outcomeShipKindSchema = z.enum(["deploy", "release", "task"]);
export type OutcomeShipKind = z.infer<typeof outcomeShipKindSchema>;

export const recordOutcomeSchema = z
  .object({
    id,
    projectId: id,
    projectName: z.string(),
    memberIds: z.array(id).max(200),
    stage: recordStageSchema,
    groups: z.array(groupNameSchema).max(12),
    /** Copied from the project when computed: may join the anonymous pool. */
    shared: z.boolean(),
    ship: z
      .object({
        eventId: id,
        kind: outcomeShipKindSchema,
        title: z.string().max(280),
        at: iso,
        by: z.string().max(80).nullable(),
      })
      .strict(),
    windowDays: z.number().int().min(1),
    /** The window after has passed; nothing about this ship changes again. */
    settled: z.boolean(),
    measures: z.array(
      z
        .object({
          name: z.string().max(60),
          unit: z.string().max(16),
          before: point.nullable(),
          after: point.nullable(),
          delta: z.number().nullable(),
        })
        .strict(),
    ),
    /** Checks whose result changed across the ship. */
    checks: z.array(
      z
        .object({
          name: z.string().max(60),
          before: z.enum(["pass", "warn", "fail"]),
          after: z.enum(["pass", "warn", "fail"]),
        })
        .strict(),
    ),
    serious: z
      .object({ before: z.number().nullable(), after: z.number().nullable() })
      .strict(),
    /** How big the move was, for ranking; 0 when nothing measured moved. */
    size: z.number().min(0),
    computedAt: iso,
  })
  .strict();
export type RecordOutcome = z.infer<typeof recordOutcomeSchema>;

export const outcomeQuerySchema = z
  .object({
    projectId: id.optional(),
    stage: recordStageSchema.optional(),
    group: groupNameSchema.optional(),
    measure: z.string().trim().min(1).max(60).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type OutcomeQuery = z.infer<typeof outcomeQuerySchema>;

/**
 * One line of the pool other builders read: what kind of project, what kind of
 * ship, what kind of number, and how far it moved. Never a name, id, title,
 * date, URL or raw value; a line only shows once at least three ships share it.
 */
export const pooledOutcomeSchema = z
  .object({
    stage: recordStageSchema,
    shipKind: outcomeShipKindSchema,
    category: measureCategorySchema,
    ships: z.number().int().min(3),
    /** How many of those ships saw the number go up. */
    rose: z.number().int().min(0),
    /** The middle change, in percent, rounded to the nearest five. */
    medianChange: z.number(),
  })
  .strict();
export type PooledOutcome = z.infer<typeof pooledOutcomeSchema>;

/** The fewest ships a pooled line needs before anyone sees it. */
export const POOL_MINIMUM = 3;
