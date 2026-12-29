import { z } from "zod";

import {
  actorSchema,
  handoffClosedBySchema,
  RECORD_LIMITS,
  type HandoffClosedBy,
} from "./projectRecord";

/**
 * A handoff: work handed between people and agents on one Project, in the
 * A2A task shape. One object with a state and its history; nothing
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
  /** Text a done-when matches in a title. */
  match: 120,
  /** The highest issue or pull request number a done-when names. */
  workNumber: 1_000_000_000,
  /** A name for someone outside the project. */
  outsideName: 80,
  /** Handoffs to someone outside a project one person makes in a day. */
  outsidePerDay: 20,
  /** What rules may do on one project in a day: asks opened and handoffs handed back. */
  ruleActionsPerDay: 5,
  /** Standing routes one project or team holds: one per kind of ask. */
  routesPerScope: 20,
  /** Next steps sent from one check-in in one call. */
  stepsPerCheckIn: 30,
});

const id = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u);
const iso = z.string().datetime();
const day = z.iso.date();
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

/** A Buffalo Projects handle, as typed: with or without its @, any case. */
export const handoffHandleSchema = z
  .string()
  .trim()
  .regex(
    /^@?[A-Za-z0-9][A-Za-z0-9-]{1,28}[A-Za-z0-9]$/u,
    "A handle, like @ana-ruiz",
  );

/** A handle as handleIndex keys it: no @, lower case. */
export function handleKey(handle: string): string {
  return handle.trim().replace(/^@/u, "").toLowerCase();
}

const outsideName = z.string().trim().min(1).max(HANDOFF_LIMITS.outsideName);

/**
 * Who a handoff is to: a person on the Project, or one agent key. Kept
 * generic so a Team member is a person like any other. Outside the project:
 * a Buffalo account by its handle, or anyone by a private link the
 * asker passes on. Either way the answer is the same, so a handle never
 * says whether its account exists.
 */
export const handoffPartyInputSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("person"), id }).strict(),
  z.object({ kind: z.literal("agent"), keyId: id }).strict(),
  z.object({ kind: z.literal("handle"), handle: handoffHandleSchema }).strict(),
  z.object({ kind: z.literal("link"), name: outsideName }).strict(),
]);
export type HandoffPartyInput = z.infer<typeof handoffPartyInputSchema>;

/**
 * Someone outside the project, as stored. The link's token is kept only as
 * its hash; personId is the account a handle named, if one exists, and is
 * never shown to who asked.
 */
const outsidePartySchema = z
  .object({
    kind: z.literal("outside"),
    name: outsideName,
    handle: z.string().max(30).nullable(),
    personId: id.nullable(),
    linkHash: z.string().regex(/^[a-f0-9]{64}$/u),
  })
  .strict();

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
  outsidePartySchema,
]);
export type HandoffParty = z.infer<typeof handoffPartySchema>;

/** A party as anyone reads it: someone outside shows by name and handle only. */
export type HandoffPartyView =
  | Exclude<HandoffParty, { kind: "outside" }>
  | {
      readonly kind: "outside";
      readonly name: string;
      readonly handle: string | null;
    };

export function handoffPartyView(party: HandoffParty): HandoffPartyView {
  return party.kind === "outside"
    ? { kind: "outside", name: party.name, handle: party.handle }
    : party;
}

/** An issue's or pull request's number on its repository. */
const workNumber = z.number().int().min(1).max(HANDOFF_LIMITS.workNumber);

/**
 * What closes a handoff by itself: evidence one of the project's
 * attached sources writes after the handoff was made. A deploy or release,
 * a commit (each optionally with text its title contains), the site check
 * passing, a measure reaching a value, a page answering at an address on
 * an attached site, or one GitHub issue closing or pull request merging, by
 * its number. Typed events never close one.
 */
export const doneWhenSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("ship"),
      sourceId: id,
      match: z.string().trim().min(1).max(HANDOFF_LIMITS.match).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("commit"),
      sourceId: id,
      match: z.string().trim().min(1).max(HANDOFF_LIMITS.match).optional(),
    })
    .strict(),
  z.object({ kind: z.literal("check"), sourceId: id }).strict(),
  z
    .object({
      kind: z.literal("measure"),
      sourceId: id,
      name: z.string().trim().min(1).max(60),
      atLeast: z.number().finite(),
    })
    .strict(),
  z.object({ kind: z.literal("page"), sourceId: id, url: link }).strict(),
  z
    .object({ kind: z.literal("issue"), sourceId: id, number: workNumber })
    .strict(),
  z
    .object({ kind: z.literal("merge"), sourceId: id, number: workNumber })
    .strict(),
]);
export type DoneWhen = z.infer<typeof doneWhenSchema>;

export { handoffClosedBySchema, type HandoffClosedBy };

/** The event a source wrote that closed a handoff, or asked a person to. */
export const handoffEvidenceSchema = z
  .object({
    eventId: id,
    sourceId: id,
    title: z.string().max(280),
    url: z.string().max(HANDOFF_LIMITS.url).nullable(),
    at: iso,
  })
  .strict();
export type HandoffEvidence = z.infer<typeof handoffEvidenceSchema>;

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

/**
 * The rules that may open or hand back work with no person asking,
 * each off until a team's owner (or the owner of a project in no team) turns
 * it on. Fixed, visible and explainable: a site check failing opens "Get
 * <site> answering again"; a handoff waiting 3 days on someone's move goes
 * back to who asked; a project quiet for 14 days asks its owner whether to
 * keep it going. Nothing is sent anywhere.
 */
export const handoffRuleIdSchema = z.enum(["site-down", "waited", "quiet"]);
export type HandoffRuleId = z.infer<typeof handoffRuleIdSchema>;

/** Which rule opened a handoff, and what it is about (one open per key). */
export const handoffRuleTagSchema = z
  .object({ id: handoffRuleIdSchema, key: z.string().min(1).max(200) })
  .strict();
export type HandoffRuleTag = z.infer<typeof handoffRuleTagSchema>;

/**
 * The kinds of ask a standing route takes, from the ask's done-when: deploys
 * and releases, commits (on any repo, or "commit:<sourceId>" for one), the
 * site check, a measure, a page, an issue closing, a pull request merging.
 */
export const routeKindSchema = z
  .string()
  .regex(
    /^(ship|check|measure|page|issue|merge|commit|commit:[A-Za-z0-9_-]{1,128})$/u,
    'A kind: "ship", "commit", "commit:<sourceId>", "check", "measure", "page", "issue" or "merge"',
  );
export type RouteKind = z.infer<typeof routeKindSchema>;

/** Who a standing route hands work to: a person or one agent key. */
export const routeTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("person"), id }).strict(),
  z.object({ kind: z.literal("agent"), keyId: id }).strict(),
]);
export type RouteTarget = z.infer<typeof routeTargetSchema>;

export const switchboardScopeSchema = z
  .object({ kind: z.enum(["project", "team"]), id })
  .strict();
export type SwitchboardScope = z.infer<typeof switchboardScopeSchema>;

/**
 * A standing route: asks of one kind on a project (or every project of a
 * team) go to one person or agent. It takes effect only once a signed-in
 * person who owns the project (or team) confirmed it; one an agent proposed
 * waits on that yes.
 */
export const handoffRouteSchema = z
  .object({
    id,
    scope: switchboardScopeSchema,
    scopeKey: z.string().min(3).max(140),
    kind: routeKindSchema,
    to: routeTargetSchema,
    /** The person who confirmed it. Null: it never takes effect. */
    confirmedBy: id.nullable(),
    confirmedAt: iso.nullable(),
    proposedBy: actorSchema,
    createdAt: iso,
    /** Who confirmed it and who it hands to (or holds the key), so deleting an account finds it. */
    involved: z.array(id).max(3),
  })
  .strict();
export type HandoffRoute = z.infer<typeof handoffRouteSchema>;

/**
 * A change to a project's rules or routes. A signed-in person who owns the
 * project (or its team) makes it at once; an agent only asks its person,
 * with an approval on a handoff, and never turns anything on itself.
 */
export const switchboardChangeSchema = z.union([
  z.object({ rule: handoffRuleIdSchema, on: z.boolean() }).strict(),
  z
    .object({
      route: z
        .object({
          kind: routeKindSchema,
          to: routeTargetSchema,
          /** project (default): this project only; team: every project in its team. */
          scope: z.enum(["project", "team"]).default("project"),
        })
        .strict(),
    })
    .strict(),
  z.object({ removeRoute: id }).strict(),
]);
export type SwitchboardChange = z.infer<typeof switchboardChangeSchema>;

/**
 * On a next step that came out of a check-in: the check-in's date, and
 * the day it is due. Nothing else about the check-in is kept: not the notes,
 * and not who was there. Until the person it is for accepts it, only the two
 * sides see it and it is nobody's open work.
 */
export const handoffCheckInSchema = z
  .object({ on: day, by: day.optional(), accepted: z.boolean() })
  .strict();
export type HandoffCheckIn = z.infer<typeof handoffCheckInSchema>;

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
    /** The evidence that closes it by itself, if the asker named one. */
    doneWhen: doneWhenSchema.nullable().default(null),
    /** Once completed: closed by a source's evidence, or a person's or agent's word. */
    closedBy: handoffClosedBySchema.nullable().default(null),
    /** The source event that matched its doneWhen. */
    evidence: handoffEvidenceSchema.nullable().default(null),
    /** The rule that opened it, when no person asked. */
    rule: handoffRuleTagSchema.nullable().default(null),
    /** Only on a next step from a check-in; left off everything else. */
    checkIn: handoffCheckInSchema.optional(),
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
    /**
     * Who takes it. Left out, a confirmed standing route for its done-when's
     * kind picks who; with none, an agent's ask goes to its own person.
     */
    to: handoffPartyInputSchema.optional(),
    needsPerson: z.boolean().default(false),
    /** The evidence that closes it by itself: one of closers from buffalo.handoffs { projectId }. */
    doneWhen: doneWhenSchema.optional(),
  })
  .strict();
export type HandoffCreate = z.infer<typeof handoffCreateSchema>;

/**
 * The next steps from one check-in, each for one person on one project. Only
 * these reach the service: the notes stay with whoever's agent read them.
 */
export const handoffStepsSchema = z
  .object({
    checkIn: day,
    steps: z
      .array(
        z
          .object({
            projectId: id,
            ask: z.string().trim().min(1).max(HANDOFF_LIMITS.ask),
            /** Left out: the person sending these. */
            to: handoffPartyInputSchema.optional(),
            by: day.optional(),
            doneWhen: doneWhenSchema.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(HANDOFF_LIMITS.stepsPerCheckIn),
  })
  .strict();
export type HandoffSteps = z.infer<typeof handoffStepsSchema>;

export const handoffUpdateSchema = z
  .object({
    state: handoffStateSchema.exclude(["submitted"]),
    /** Only when accepting a next step from a check-in: your words for it. */
    ask: z.string().trim().min(1).max(HANDOFF_LIMITS.ask).optional(),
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

/**
 * What someone outside a project does on a handoff handed to them, from its
 * link or their own account: say they're on it, ask a question, mark it done
 * with a link, or decline.
 */
export const handoffOutsideMoveSchema = z
  .object({
    state: z.enum(["working", "input-required", "completed", "failed"]),
    message: z.string().trim().min(1).max(HANDOFF_LIMITS.message).optional(),
    artifacts: z
      .array(handoffArtifactSchema)
      .max(HANDOFF_LIMITS.artifactsPerMove)
      .optional(),
  })
  .strict()
  .refine((move) => move.state !== "input-required" || move.message, {
    message: "A question needs its words in message",
  })
  .refine((move) => move.state !== "completed" || move.artifacts?.length, {
    message: "Marking it done needs a link to what was done",
  });
export type HandoffOutsideMove = z.infer<typeof handoffOutsideMoveSchema>;

/**
 * A line on the account of whoever did the work, private to them, written
 * when a handoff they or their agent held completes. Deleted with
 * their account.
 */
export const deliveredLineSchema = z
  .object({
    id,
    /** The person whose line it is: who did it, or who holds the agent that did. */
    holderId: id,
    /** The agent that did it, when one did. */
    agent: z
      .object({ keyId: id, label: z.string().trim().min(1).max(60) })
      .strict()
      .nullable(),
    handoffId: id,
    /** Null when the work came from outside the person's projects. */
    projectId: id.nullable(),
    /** Null when the work came from outside the person's projects. */
    projectName: z.string().max(RECORD_LIMITS.nameLength).nullable(),
    ask: z.string().max(HANDOFF_LIMITS.ask),
    askedBy: z.string().max(120),
    askedAt: iso,
    closedAt: iso,
    closedBy: handoffClosedBySchema,
    evidence: z
      .object({
        title: z.string().max(280),
        url: z.string().max(HANDOFF_LIMITS.url).nullable(),
      })
      .strict()
      .nullable(),
    outside: z.boolean(),
  })
  .strict();
export type DeliveredLine = z.infer<typeof deliveredLineSchema>;

/** What a handoff shows outside storage: no query fields, no link hash. */
export type HandoffView = Omit<
  Handoff,
  | "open"
  | "asker"
  | "assignee"
  | "holders"
  | "waitingOn"
  | "involved"
  | "to"
  | "from"
> & {
  readonly from: HandoffPartyView;
  readonly to: HandoffPartyView;
  readonly stateWords: string;
};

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
  return {
    ...shown,
    from: handoffPartyView(handoff.from),
    to: handoffPartyView(handoff.to),
    stateWords: handoffStateWords(handoff),
  };
}

/** Its state in words; a next step nobody accepted yet has its own. */
export function handoffStateWords({
  state,
  checkIn,
}: Pick<Handoff, "state" | "checkIn">): string {
  const suggested = checkIn?.accepted === false;
  return (
    (suggested && SUGGESTED_STATE_WORDS[state]) || HANDOFF_STATE_WORDS[state]
  );
}

const SUGGESTED_STATE_WORDS: Readonly<Partial<Record<HandoffState, string>>> = {
  submitted: "Suggested",
  failed: "Dropped",
  canceled: "Taken back",
};

/**
 * A shared note: a few lines about one project, shared by an
 * unlisted link (`/s/[token]`) without the project itself. Whoever opens it
 * sees the project's name, the note, who wrote it (a person, or an agent by
 * its label) and these links, nothing else.
 */
export const SHARED_NOTE_LIMITS = Object.freeze({
  text: 2000,
  links: 5,
  /** Live note links one project holds at once. */
  perProject: 50,
});

export const sharedNoteInputSchema = z
  .object({
    text: z.string().trim().min(1).max(SHARED_NOTE_LIMITS.text),
    links: z
      .array(handoffArtifactSchema)
      .max(SHARED_NOTE_LIMITS.links)
      .default([]),
    /** The last Buffalo day its link opens; left out, it opens until turned off. */
    endsOn: z.iso.date().optional(),
  })
  .strict();
export type SharedNoteInput = z.infer<typeof sharedNoteInputSchema>;
