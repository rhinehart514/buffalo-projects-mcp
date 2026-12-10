import { z } from "zod";

/**
 * A check's key: a skill's own key, e.g. "search" or "a11y". Whatever posts a
 * result names its column.
 */
export const checkKeySchema = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9-]{1,39}$/);

/** A measured result: the number, its unit, and which way is better. */
const checkMeasureSchema = z.object({
  value: z.number().finite(),
  unit: z.string().trim().max(12).default(""),
  better: z.enum(["higher", "lower"]).default("higher"),
  /** The top of the scale when there is one, e.g. 100. */
  max: z.number().positive().optional(),
});

const projectCheckSchema = z.object({
  /** owner/repo, as GitHub names it. */
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  analysis: checkKeySchema,
  /** The column's name when the key isn't a known one. */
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
const checkRunSchema = z.object({
  value: z.number().finite(),
  runAt: z.string().datetime(),
});

/**
 * Who actually posted a run, set by the server from the authenticated caller
 * and never read from a request body.
 */
const postedBySchema = z.object({
  /**
   * user: a signed-in session. key: an API key. agent: a hand-off's claiming
   * agent. connection: an outside system (Vercel, Stripe) the owner connected.
   */
  kind: z.enum(["user", "key", "agent", "connection"]),
  id: z.string().min(1).max(128),
  name: z.string().trim().min(1).max(80),
});

/** A check as stored: the latest run plus the measured runs before it. */
export const storedCheckSchema = projectCheckSchema.extend({
  history: z.array(checkRunSchema).default([]),
  /** Absent on runs stored before the server recorded the poster. */
  postedBy: postedBySchema.optional(),
});
export type StoredCheck = z.infer<typeof storedCheckSchema>;
