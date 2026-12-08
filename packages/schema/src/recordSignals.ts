import { z } from "zod";

import { actorSchema } from "./projectRecord";

/**
 * Signals: what just changed for one person or one agent, so it can act the
 * moment it happens instead of polling the whole record. One document per
 * recipient per change, kept for two weeks. What's already waiting is the
 * inbox's job; signals are only the news.
 */

export const signalKindSchema = z.enum([
  /** Work was handed to you. */
  "handed",
  /** An agent asks to cross an Ask-first boundary: a person answers. */
  "request-opened",
  /** A person answered your request. */
  "request-answered",
  /** An owner changed a project's brief or boundaries: read it again. */
  "brief-changed",
  /** Someone asked a question only a person can answer. */
  "question",
  /** Work you wrote was finished or dropped by someone else. */
  "came-back",
  /** Someone sent a project's link asks to work on it: an owner answers. */
  "join-asked",
  /** A person is now on a project with you, or you are on theirs. */
  "joined",
  /** Someone else on the project shipped: a commit, deploy or release landed. */
  "shipped",
  /** A real check that passed now fails. */
  "check-failed",
  /** A check that failed passes again. */
  "check-fixed",
  /** Nothing moved on an active project for 14 days. */
  "quiet",
  /** Someone on the project sent an application: don't send it twice. */
  "submitted",
]);
export type SignalKind = z.infer<typeof signalKindSchema>;

export const SIGNAL_LIMITS = Object.freeze({
  keepDays: 14,
  perRead: 50,
  waitSeconds: 25,
});

/**
 * Who a signal is for. A person is `p:<uid>`; one of their agents is
 * `a:<uid>:<label>`; any of a person's agents is `a:<uid>:*`.
 */
export const signalRecipientSchema = z
  .string()
  .regex(/^(?:p:[A-Za-z0-9_-]{1,128}|a:[A-Za-z0-9_-]{1,128}:.{1,60})$/u);

/** Where a reader is up to: the commit time of the last signal it saw. */
export const signalCursorSchema = z
  .string()
  .regex(/^\d{1,12}\.\d{9}$/u, "A cursor from an earlier read");

export const recordSignalSchema = z
  .object({
    id: z.string().min(1).max(128),
    recipient: signalRecipientSchema,
    kind: signalKindSchema,
    projectId: z.string().min(1).max(128),
    projectName: z.string().max(120),
    loopId: z.string().max(128).nullable(),
    title: z.string().max(280),
    by: actorSchema,
    at: z.string().datetime(),
    cursor: signalCursorSchema,
  })
  .strict();
export type RecordSignal = z.infer<typeof recordSignalSchema>;

export const signalsQuerySchema = z
  .object({
    since: signalCursorSchema.optional(),
    wait: z.coerce
      .number()
      .int()
      .min(0)
      .max(SIGNAL_LIMITS.waitSeconds)
      .default(0),
  })
  .strict();

export const signalsResponseSchema = z.object({
  signals: z.array(recordSignalSchema),
  /** Pass it back as `since` to hear only what comes after. */
  cursor: signalCursorSchema,
});
export type SignalsResponse = z.infer<typeof signalsResponseSchema>;
