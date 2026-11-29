import { z } from "zod";

/** The founder pack an owner's own agent runs, one column each on the grid. */
export const ANALYSES = [
  { key: "rivals", label: "Rivals" },
  { key: "buyers", label: "Buyers" },
  { key: "pricing", label: "Pricing" },
  { key: "economics", label: "Economics" },
  { key: "board", label: "Board" },
  { key: "smoke", label: "Smoke" },
] as const;

export type AnalysisKey = (typeof ANALYSES)[number]["key"];
/**
 * A check's key: one of the founder pack above, or any skill's own key, e.g.
 * "search" or "a11y". Whatever posts a result names its column.
 */
export const checkKeySchema = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9-]{1,39}$/);
export type CheckKey = z.infer<typeof checkKeySchema>;

/** A measured result: the number, its unit, and which way is better. */
export const checkMeasureSchema = z.object({
  value: z.number().finite(),
  unit: z.string().trim().max(12).default(""),
  better: z.enum(["higher", "lower"]).default("higher"),
  /** The top of the scale when there is one, e.g. 100. */
  max: z.number().positive().optional(),
});
export type CheckMeasure = z.infer<typeof checkMeasureSchema>;

export const projectCheckSchema = z.object({
  /** owner/repo, as GitHub names it. */
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  analysis: checkKeySchema,
  /** The column's name when the key isn't one of the founder pack. */
  label: z.string().trim().min(1).max(32).optional(),
  /** The cell: a few words, e.g. "50% buy" or "Fund if". */
  verdict: z.string().trim().min(1).max(24),
  tone: z.enum(["yes", "if", "no"]),
  /** 0..1 when the verdict is a measure; omitted when it is a word. */
  value: z.number().min(0).max(1).optional(),
  /** The number itself, when the check measures something. */
  measure: checkMeasureSchema.optional(),
  /** What the inspector shows: the finding in a sentence or three. */
  detail: z.string().trim().max(1200).default(""),
  /** Where it came from, shown as the footnote. */
  source: z.string().trim().max(200).default(""),
  /** True when buyers or numbers were simulated, so the page says so. */
  simulated: z.boolean().default(false),
  nextStep: z.string().trim().max(200).optional(),
  runAt: z.string().datetime(),
  runBy: z.string().trim().max(60).default("your agent"),
});

/** One earlier run of a measured check, kept so a cell can draw its trend. */
export const checkRunSchema = z.object({
  value: z.number().finite(),
  runAt: z.string().datetime(),
});
export type CheckRun = z.infer<typeof checkRunSchema>;

/**
 * Who actually posted a run, set by the server from the authenticated caller
 * and never read from a request body. `projectCheckSchema` (what callers send)
 * has no such field, so it cannot be claimed.
 */
export const postedBySchema = z.object({
  /**
   * user: a signed-in session. key: an API key. agent: a hand-off's claiming
   * agent. connection: an outside system (Vercel, Stripe) the owner connected.
   */
  kind: z.enum(["user", "key", "agent", "connection"]),
  id: z.string().min(1).max(128),
  name: z.string().trim().min(1).max(80),
});
export type PostedBy = z.infer<typeof postedBySchema>;

/** A check as stored: the latest run plus the measured runs before it. */
export const storedCheckSchema = projectCheckSchema.extend({
  history: z.array(checkRunSchema).default([]),
  /** Absent on runs stored before the server recorded the poster. */
  postedBy: postedBySchema.optional(),
});
export type StoredCheck = z.infer<typeof storedCheckSchema>;

/** How many earlier runs a cell shows. */
export const CHECK_HISTORY = 12;

/** The column name: the poster's label, the founder pack's, or the key. */
export function checkLabel(check: {
  analysis: string;
  label?: string | undefined;
}): string {
  return (
    check.label ??
    ANALYSES.find((analysis) => analysis.key === check.analysis)?.label ??
    check.analysis
  );
}

/** The last runs, oldest first, with the latest included once. */
export function checkTrend(check: StoredCheck): CheckRun[] {
  const runs = new Map(check.history.map((run) => [run.runAt, run]));
  if (check.measure) {
    runs.set(check.runAt, { value: check.measure.value, runAt: check.runAt });
  }
  return [...runs.values()]
    .sort((a, b) => a.runAt.localeCompare(b.runAt))
    .slice(-CHECK_HISTORY);
}

export type ProjectCheck = z.infer<typeof projectCheckSchema>;

/** A check with its recorded poster, when it has one. */
export type PostedCheck = ProjectCheck & { postedBy?: PostedBy | undefined };

/**
 * Who ran a check, for display. The recorded poster is what the server saw;
 * the free-text `runBy` is only what the poster typed, so it shows as
 * `says` when it differs, and alone (unchecked) on records with no poster.
 */
export function checkRanBy(check: {
  runBy: string;
  postedBy?: PostedBy | undefined;
}): { name: string; says: string | null; unchecked: boolean } {
  const said = check.runBy.trim();
  if (!check.postedBy) {
    return { name: said, says: null, unchecked: true };
  }
  const name = check.postedBy.name;
  const differs =
    said !== "" &&
    said !== "your agent" &&
    said.toLowerCase() !== name.toLowerCase();
  return { name, says: differs ? said : null, unchecked: false };
}

export const handoffKindSchema = z.enum(["fix", "check"]);
export type HandoffKind = z.infer<typeof handoffKindSchema>;

export const handoffStatusSchema = z.enum([
  "queued",
  "claimed",
  "done",
  "failed",
  "cancelled",
]);
export type HandoffStatus = z.infer<typeof handoffStatusSchema>;

export interface Handoff {
  id: string;
  repo: string;
  kind: HandoffKind;
  analysis?: CheckKey;
  title: string;
  /** Markdown an agent can follow without any other context. */
  brief: string;
  status: HandoffStatus;
  createdAt: string;
  /** Who picked it up: "cli:<host>" or a connected agent's name. */
  claimedBy?: string;
  claimedAt?: string;
  result?: { summary: string; url?: string; finishedAt: string };
}

export const createHandoffSchema = z.object({
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  kind: handoffKindSchema,
  analysis: checkKeySchema.optional(),
  /** The problem as the grid saw it, e.g. a needs-you line. */
  problem: z.string().trim().max(400).optional(),
});

export type CreateHandoffRequest = z.infer<typeof createHandoffSchema>;

export const claimSchema = z.object({
  agent: z.string().trim().min(1).max(60),
});

export const resultSchema = z.object({
  status: z.enum(["done", "failed"]),
  summary: z.string().trim().min(1).max(4000),
  url: z.string().url().max(500).optional(),
  /** A check run can report its cell in the same call. */
  checks: z.array(projectCheckSchema).max(60).optional(),
});

export type HandoffReport = z.input<typeof resultSchema>;
export const handoffSummarySchema = z.looseObject({
  id: z.string(),
  repo: z.string(),
  kind: handoffKindSchema,
  title: z.string(),
  brief: z.string(),
  status: z.string(),
});
export const handoffsResponseSchema = z.looseObject({
  handoffs: z.array(handoffSummarySchema),
  error: z.string().optional(),
});
export const handoffErrorSchema = z.looseObject({
  error: z.string().optional(),
});
