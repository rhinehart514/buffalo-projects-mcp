import { z } from "zod";

import { actorSchema } from "./projectRecord";

/**
 * Signals: what just changed for one person, for the notices email. One
 * document per recipient per change, kept for two weeks. What's already
 * waiting is the inbox's job; signals are only the news.
 */

export const signalKindSchema = z.enum([
  /** Work was handed to you. */
  "handed",
  /** An agent asks to cross an Ask-first boundary: a person answers. */
  "request-opened",
  /** Someone asked a question only a person can answer. */
  "question",
  /** Work you wrote was finished or dropped by someone else. */
  "came-back",
  /** Someone sent a project's link asks to work on it: an owner answers. */
  "join-asked",
  /** A person is now on a project with you, or you are on theirs. */
  "joined",
]);
export type SignalKind = z.infer<typeof signalKindSchema>;

export const SIGNAL_LIMITS = Object.freeze({
  keepDays: 14,
  perRead: 50,
});

/** Who a signal is for: a person, `p:<uid>`. */
export const signalRecipientSchema = z
  .string()
  .regex(/^p:[A-Za-z0-9_-]{1,128}$/u);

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
