import { z } from "zod";

import { actorSchema, RECORD_LIMITS } from "./projectRecord";

/**
 * A handoff: work handed between people and agents on one Project, in the
 * A2A task shape (12/14). One object with a state and its history; nothing
 * opens on its own, nothing is matched or ranked, and an agent never marks
 * done what needs a person's consent.
 */

export const HANDOFF_LIMITS = Object.freeze({
  ask: 200,
  detail: 2000,
  message: 1000,
  /** What a person is asked to approve, in a line or two. */
  consent: 300,
  url: 2000,
  artifacts: 20,
  artifactsPerMove: 5,
  history: 100,
  /** Open handoffs one Project can hold, so a looping agent stops early. */
  openPerProject: 200,
});

const id = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u);
const iso = z.string().datetime();
const link = z
  .string()
  .trim()
  .max(HANDOFF_LIMITS.url)
  .url()
  .refine((value) => /^https?:\/\//iu.test(value), "Links are http or https");

/**
 * The states, named as A2A 0.3 writes them on the wire. "input-required" is
 * shown as "needs a person". A2A's rejected and auth-required are not used:
 * an assignee who declines marks it failed with a message.
 */
export const handoffStateSchema = z.enum([
  "submitted",
  "working",
  "input-required",
  "completed",
  "failed",
  "canceled",
]);
export type HandoffState = z.infer<typeof handoffStateSchema>;

export const HANDOFF_TERMINAL: ReadonlySet<HandoffState> = new Set([
  "completed",
  "failed",
  "canceled",
]);

/** What a person reads for each state. */
export const HANDOFF_STATE_WORDS: Readonly<Record<HandoffState, string>> = {
  submitted: "Submitted",
  working: "Working",
  "input-required": "Needs a person",
  completed: "Done",
  failed: "Failed",
  canceled: "Canceled",
};

/** The same states as A2A 1.0 names them, for the open protocol later. */
export const A2A_TASK_STATE: Readonly<Record<HandoffState, string>> = {
  submitted: "TASK_STATE_SUBMITTED",
  working: "TASK_STATE_WORKING",
  "input-required": "TASK_STATE_INPUT_REQUIRED",
  completed: "TASK_STATE_COMPLETED",
  failed: "TASK_STATE_FAILED",
  canceled: "TASK_STATE_CANCELED",
};

/**
 * Who a handoff is to: a person on the Project, or one agent key. Kept
 * generic so a Team member is a person like any other.
 */
export const handoffPartyInputSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("person"), id }).strict(),
  z.object({ kind: z.literal("agent"), keyId: id }).strict(),
]);
export type HandoffPartyInput = z.infer<typeof handoffPartyInputSchema>;

/** A party as stored: an agent carries the person who holds its key. */
export const handoffPartySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("person"), id }).strict(),
  z
    .object({
      kind: z.literal("agent"),
      keyId: id,
      holderId: id,
      label: z.string().trim().min(1).max(60),
    })
    .strict(),
]);
export type HandoffParty = z.infer<typeof handoffPartySchema>;

export const handoffArtifactSchema = z
  .object({
    url: link,
    name: z.string().trim().min(1).max(120).optional(),
  })
  .strict();
export type HandoffArtifact = z.infer<typeof handoffArtifactSchema>;

export const handoffMoveSchema = z
  .object({
    state: handoffStateSchema,
    at: iso,
    by: actorSchema,
    message: z.string().max(HANDOFF_LIMITS.message).nullable(),
  })
  .strict();
export type HandoffMove = z.infer<typeof handoffMoveSchema>;

/**
 * A person's approval for one step that is theirs to allow: publishing,
 * sending, applying. An agent asks; only a signed-in person answers, on the
 * handoff's page. While it is pending the handoff needs a person.
 */
export const handoffConsentSchema = z
  .object({
    ask: z.string().trim().min(1).max(HANDOFF_LIMITS.consent),
    status: z.enum(["pending", "approved", "declined"]),
    askedAt: iso,
    askedBy: actorSchema,
    answeredAt: iso.nullable(),
    /** Always a person. */
    answeredBy: actorSchema.nullable(),
    note: z.string().max(HANDOFF_LIMITS.message).nullable(),
  })
  .strict();
export type HandoffConsent = z.infer<typeof handoffConsentSchema>;

export const handoffSchema = z
  .object({
    id,
    projectId: id,
    ask: z.string().trim().min(1).max(HANDOFF_LIMITS.ask),
    detail: z.string().max(HANDOFF_LIMITS.detail).nullable(),
    url: z.string().max(HANDOFF_LIMITS.url).nullable(),
    /**
     * True when finishing it is a person's act: publishing, sending, applying.
     * Then only a person marks it completed.
     */
    needsPerson: z.boolean(),
    from: handoffPartySchema,
    to: handoffPartySchema,
    state: handoffStateSchema,
    history: z.array(handoffMoveSchema).min(1).max(HANDOFF_LIMITS.history),
    artifacts: z.array(handoffArtifactSchema).max(HANDOFF_LIMITS.artifacts),
    /** The last approval asked for, if any. */
    consent: handoffConsentSchema.nullable().default(null),
    createdAt: iso,
    updatedAt: iso,
    /* Stored for queries; computed from the fields above on every write. */
    open: z.boolean(),
    /** "p:<uid>" or "a:<keyId>". */
    asker: z.string(),
    assignee: z.string(),
    /** The people standing behind either side: themselves, or a key's holder. */
    holders: z.array(id).max(2),
    /** The people this waits on now, for "waiting on you". */
    waitingOn: z.array(id).max(2),
    /** Every person it names, sides and movers, so deleting an account finds it. */
    involved: z.array(id).max(HANDOFF_LIMITS.history + 2),
  })
  .strict();
export type Handoff = z.infer<typeof handoffSchema>;

export const handoffCreateSchema = z
  .object({
    /** Your id for this handoff: sending it again returns the first. */
    clientId: z.string().trim().min(1).max(RECORD_LIMITS.clientId),
    ask: z.string().trim().min(1).max(HANDOFF_LIMITS.ask),
    detail: z.string().trim().max(HANDOFF_LIMITS.detail).optional(),
    url: link.optional(),
    to: handoffPartyInputSchema,
    needsPerson: z.boolean().default(false),
  })
  .strict();
export type HandoffCreate = z.infer<typeof handoffCreateSchema>;

export const handoffUpdateSchema = z
  .object({
    state: handoffStateSchema.exclude(["submitted"]),
    message: z.string().trim().min(1).max(HANDOFF_LIMITS.message).optional(),
    artifacts: z
      .array(handoffArtifactSchema)
      .max(HANDOFF_LIMITS.artifactsPerMove)
      .optional(),
    /**
     * With state input-required: the one step a person must approve, such
     * as "Publish this post to the project's page". A person approves or
     * declines it at the handoff's link.
     */
    consent: z
      .object({ ask: z.string().trim().min(1).max(HANDOFF_LIMITS.consent) })
      .strict()
      .optional(),
  })
  .strict();
export type HandoffUpdate = z.infer<typeof handoffUpdateSchema>;

/** A person's answer to an approval: one tap, with an optional note. */
export const handoffAnswerSchema = z
  .object({
    approve: z.boolean(),
    note: z.string().trim().min(1).max(HANDOFF_LIMITS.message).optional(),
  })
  .strict();
export type HandoffAnswer = z.infer<typeof handoffAnswerSchema>;

/** What a handoff shows outside storage: no query fields. */
export type HandoffView = Omit<
  Handoff,
  "open" | "asker" | "assignee" | "holders" | "waitingOn" | "involved"
> & { readonly stateWords: string };

export function handoffView(handoff: Handoff): HandoffView {
  const {
    open: _open,
    asker: _asker,
    assignee: _assignee,
    holders: _holders,
    waitingOn: _waitingOn,
    involved: _involved,
    ...shown
  } = handoff;
  return { ...shown, stateWords: HANDOFF_STATE_WORDS[handoff.state] };
}
