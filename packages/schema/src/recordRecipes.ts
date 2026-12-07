import { z } from "zod";

import { actorSchema, assigneeSchema, severitySchema } from "./projectRecord";

/**
 * Recipes and watches: work done once that keeps paying. A recipe is a fix
 * that worked, kept so every other project with the same problem can be
 * offered it. A watch reruns a check every night and reopens the work when
 * the check fails again.
 */

const id = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u);
const iso = z.string().datetime();

/** Words that never tell two problems apart. */
const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "has",
  "have",
  "in",
  "is",
  "it",
  "its",
  "of",
  "on",
  "or",
  "still",
  "that",
  "the",
  "their",
  "them",
  "this",
  "to",
  "was",
  "with",
]);

/**
 * The words that say what a problem is, without where it is: hostnames,
 * paths, quoted text and numbers removed, lowercased, deduplicated, sorted.
 */
export function problemWords(title: string): readonly string[] {
  const plain = title
    .toLowerCase()
    .replace(/"[^"]*"|`[^`]*`|“[^”]*”|‘[^’]*’/gu, " ")
    .replace(/\bhttps?:\/\/\S+/gu, " ")
    .replace(/\b[\w-]+(?:\.[\w-]+)+\b/gu, " ")
    .replace(/\/\S*/gu, " ")
    .replace(/\d+/gu, " ")
    .replace(/[^a-z\s]/gu, " ");
  return [
    ...new Set(
      plain
        .split(/\s+/u)
        .filter((word) => word.length > 2 && !STOP_WORDS.has(word)),
    ),
  ].sort();
}

/** How alike two problems are: shared words over the shorter one's (0 to 1). */
export function problemLikeness(
  left: readonly string[],
  right: readonly string[],
): number {
  if (left.length === 0 || right.length === 0) {
    return 0;
  }
  const shared = left.filter((word) => right.includes(word)).length;
  return shared / Math.min(left.length, right.length);
}

/**
 * Two problems are the same when at least three words, and most of the
 * shorter description, are shared: one site's long finding and another's
 * terse one about the same missing headers still meet.
 */
export function sameProblem(
  left: readonly string[],
  right: readonly string[],
): boolean {
  const shared = left.filter((word) => right.includes(word)).length;
  return shared >= 3 && problemLikeness(left, right) >= 0.6;
}

export const recipeSchema = z
  .object({
    id,
    projectId: id,
    projectName: z.string().min(1).max(120),
    /** The item the fix closed. */
    loopId: id,
    title: z.string().min(1).max(280),
    words: z.array(z.string().min(1).max(60)).max(80),
    /** The check that proves it fixed, when the closer recorded one. */
    checkName: z.string().min(1).max(60).nullable(),
    /** What fixed it, in the closer's own words. */
    fix: z.string().min(1).max(1200),
    evidence: z.array(id).max(20),
    closedBy: actorSchema,
    closedAt: iso,
    /** Who may be offered it: the people on the project it came from. */
    memberIds: z.array(id).max(200),
    /** Where it has been applied, by `${projectId}_${loopId}`. */
    applied: z.record(
      z.string(),
      z
        .object({
          projectId: id,
          loopId: id,
          taskLoopId: id.nullable(),
          at: iso,
          by: actorSchema,
        })
        .strict(),
    ),
  })
  .strict();
export type Recipe = z.infer<typeof recipeSchema>;

/** A recipe that fits an open item on another project. */
export const recipeOfferSchema = z.object({
  recipe: recipeSchema.omit({ memberIds: true, words: true, applied: true }),
  target: z.object({
    projectId: id,
    projectName: z.string(),
    loopId: id,
    title: z.string(),
    severity: severitySchema.nullable(),
  }),
  likeness: z.number().min(0).max(1),
});
export type RecipeOffer = z.infer<typeof recipeOfferSchema>;

export const recipeOffersResponseSchema = z.object({
  offers: z.array(recipeOfferSchema),
});

export const applyRecipeInputSchema = z
  .object({
    recipeId: id,
    projectId: id,
    loopId: id,
    /** Whom to hand the work to; the recipe's closer when left out. */
    to: assigneeSchema.optional(),
  })
  .strict();
export type ApplyRecipeInput = z.infer<typeof applyRecipeInputSchema>;

/** What the server checks on a project's own linked site, safely, by itself. */
export const probeTestSchema = z.enum([
  "answers",
  "headers",
  "listing",
  "speed",
]);
export type ProbeTest = z.infer<typeof probeTestSchema>;

/** The check each probe records, named the way people read it. */
export const PROBE_CHECK_NAME: Readonly<Record<ProbeTest, string>> = {
  answers: "Site answers",
  headers: "Security headers",
  listing: "Directory listing",
  speed: "Response time",
};

export const watchSchema = z
  .object({
    id,
    projectId: id,
    memberIds: z.array(id).max(200),
    /** The check it keeps true, by the name results are recorded under. */
    name: z.string().min(1).max(60),
    kind: z.enum(["probe", "skill"]),
    probe: probeTestSchema.nullable(),
    /** For a skill watch: the agent that reruns it, and its nightly run. */
    runner: z
      .object({ holderId: id, label: z.string().min(1).max(60) })
      .strict()
      .nullable(),
    scheduleId: id.nullable(),
    createdBy: actorSchema,
    /** The person on whose behalf the record runs it. */
    ownerId: id,
    createdAt: iso,
    nextAt: iso,
    lastResult: z.enum(["pass", "warn", "fail"]).nullable(),
    lastRunAt: iso.nullable(),
    lastPassAt: iso.nullable(),
    /** The open work it raised when it came back, so it raises it once. */
    regressionLoopId: id.nullable(),
  })
  .strict();
export type Watch = z.infer<typeof watchSchema>;

export const watchViewSchema = watchSchema.omit({ memberIds: true });
export type WatchView = z.infer<typeof watchViewSchema>;

export const watchesResponseSchema = z.object({
  watches: z.array(watchViewSchema),
  /** Checks on the project that could be watched, and how. */
  watchable: z.array(
    z.object({
      name: z.string(),
      kind: z.enum(["probe", "skill"]),
      runner: z.object({ holderId: z.string(), label: z.string() }).nullable(),
    }),
  ),
  /** Whether the project has a site the record can probe itself. */
  site: z.string().nullable(),
});
export type WatchesView = z.infer<typeof watchesResponseSchema>;

export const watchInputSchema = z.union([
  z.object({ site: z.literal(true) }).strict(),
  z.object({ check: z.string().trim().min(1).max(60) }).strict(),
]);
export type WatchInput = z.infer<typeof watchInputSchema>;
