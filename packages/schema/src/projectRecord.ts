import { z } from "zod";

import { agentSkillSchema } from "./agentSkills";

/** Anything that parses a JSON body into T: a zod schema, read without zod. */
export type JsonParser<T> = Pick<z.ZodType<T>, "parse">;

/**
 * The project record: one Project id that people and agents share. Sources
 * attach to it, Events record what happened, Loops hold what is still open.
 * Everything else (stage, brief, portfolio, public pages) is computed from
 * these and never written by hand.
 */

export const RECORD_LIMITS = Object.freeze({
  eventsPerWrite: 50,
  title: 280,
  body: 4000,
  nameLength: 120,
  lineLength: 240,
  owners: 20,
  keysPerHolder: 50,
  claimMinutes: { min: 1, max: 24 * 60, default: 30 },
  clientId: 200,
});

const id = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u);

const trimmed = (max: number) => z.string().trim().min(1).max(max);
const iso = z.string().datetime();

/** Who did something. Every event and loop transition carries one. */
export const actorSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("person"), id }).strict(),
  z
    .object({
      kind: z.literal("agent"),
      keyId: id,
      holderId: id,
      label: trimmed(60),
    })
    .strict(),
  z
    .object({ kind: z.literal("source"), sourceId: id, adapter: trimmed(40) })
    .strict(),
  z.object({ kind: z.literal("system"), job: trimmed(60) }).strict(),
]);
export type Actor = z.infer<typeof actorSchema>;

/** Owners are equal; viewers read. There is no storage owner. */
export const memberRoleSchema = z.enum(["owner", "viewer"]);
export type MemberRole = z.infer<typeof memberRoleSchema>;

/** Owner intent. Never counts as proof of anything. */
export const projectStatusSchema = z.enum(["active", "paused", "archived"]);
export type ProjectStatus = z.infer<typeof projectStatusSchema>;

/** How far a Project has come, computed from evidence. Never written by hand. */
export const recordStageSchema = z.enum([
  "idea",
  "building",
  "live",
  "used",
  "paid",
]);
export type RecordStage = z.infer<typeof recordStageSchema>;

/**
 * Boundaries: what agents may touch in the world on a Project. Each surface is
 * free, free with undo (an agent may ship it if it can be rolled back, and
 * says how), ask first (a person approves a request), or never. The stage
 * sets the defaults; owners override one surface at a time.
 */
export const boundarySurfaceSchema = z.enum([
  "repo",
  "site",
  "users",
  "money",
  "outreach",
  "public",
]);
export type BoundarySurface = z.infer<typeof boundarySurfaceSchema>;
export const BOUNDARY_SURFACES = boundarySurfaceSchema.options;

export const boundarySettingSchema = z.enum(["free", "undo", "ask", "never"]);
export type BoundarySetting = z.infer<typeof boundarySettingSchema>;

export type Boundaries = Readonly<Record<BoundarySurface, BoundarySetting>>;

/** Only what owners changed; everything else follows the stage. */
export const boundaryOverridesSchema = z.partialRecord(
  boundarySurfaceSchema,
  boundarySettingSchema,
);
export type BoundaryOverrides = z.infer<typeof boundaryOverridesSchema>;

const EARLY_BOUNDARIES: Boundaries = {
  repo: "free",
  site: "free",
  users: "never",
  money: "never",
  outreach: "ask",
  public: "ask",
};
const LIVE_BOUNDARIES: Boundaries = {
  repo: "undo",
  site: "undo",
  users: "never",
  money: "ask",
  outreach: "ask",
  public: "ask",
};
const STILL_BOUNDARIES: Boundaries = {
  repo: "never",
  site: "never",
  users: "never",
  money: "never",
  outreach: "never",
  public: "never",
};

/** What the stage alone allows, before any owner's override. */
export function stageBoundaries(
  stage: RecordStage,
  status: "active" | "paused" | "archived",
): Boundaries {
  if (status !== "active") {
    return STILL_BOUNDARIES;
  }
  return stage === "idea" || stage === "building"
    ? EARLY_BOUNDARIES
    : LIVE_BOUNDARIES;
}

/** The boundaries in force: a paused or archived Project lets nothing be touched. */
export function boundariesFor(
  stage: RecordStage,
  status: "active" | "paused" | "archived",
  overrides: BoundaryOverrides,
): Boundaries {
  const base = stageBoundaries(stage, status);
  return status === "active" ? { ...base, ...overrides } : base;
}

/**
 * The brief: what a Project is and where it's going, in short owned lines.
 * Which sections it asks for depends on the stage. People write lines; agents
 * only propose them, and a person accepts or dismisses each one.
 */
export const briefSectionSchema = z.enum([
  "problem",
  "who",
  "proof",
  "drop",
  "making",
  "scope",
  "out",
  "milestone",
  "users",
  "promise",
  "price",
  "mustNotBreak",
  "why",
  "restart",
  /** Facts about the company a program asks for, one `key: value` per line. */
  "company",
]);
export type BriefSection = z.infer<typeof briefSectionSchema>;

/** The sections a brief asks for, by stage; a paused Project asks why. */
export function briefSectionsFor(
  stage: RecordStage,
  status: "active" | "paused" | "archived",
): readonly BriefSection[] {
  if (status !== "active") {
    return ["why", "restart"];
  }
  if (stage === "idea") {
    return ["problem", "who", "proof", "drop"];
  }
  if (stage === "building") {
    return ["making", "scope", "out", "milestone"];
  }
  return ["users", "promise", "price", "mustNotBreak"];
}

export const RECORD_BRIEF_LIMITS = Object.freeze({
  line: 400,
  lines: 80,
  proposals: 40,
});

export const briefLineSchema = z
  .object({
    id,
    section: briefSectionSchema,
    text: z.string().trim().min(1).max(RECORD_BRIEF_LIMITS.line),
    /** Who stands behind it: the person who wrote or accepted it. */
    by: actorSchema,
    at: iso,
    /** An agent's line waits for a person; it is never a rule until accepted. */
    state: z.enum(["kept", "proposed"]),
    /** The agent that first proposed a kept line, when one did. */
    proposedBy: actorSchema.optional(),
    reason: z.string().trim().max(RECORD_BRIEF_LIMITS.line).optional(),
  })
  .strict();
export type BriefLine = z.infer<typeof briefLineSchema>;

export const recordBriefSchema = z
  .object({
    /** Goes up whenever a kept line or a boundary changes. Agents cite it. */
    version: z.number().int().min(1),
    lines: z
      .array(briefLineSchema)
      .max(RECORD_BRIEF_LIMITS.lines + RECORD_BRIEF_LIMITS.proposals),
    boundaries: boundaryOverridesSchema,
  })
  .strict();
export type RecordBrief = z.infer<typeof recordBriefSchema>;

export const EMPTY_BRIEF: RecordBrief = Object.freeze({
  version: 1,
  lines: [],
  boundaries: {},
});

/** One change to a brief. Writing, accepting and boundaries are a person's. */
export const briefOpSchema = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("write"),
      section: briefSectionSchema,
      text: z.string().trim().max(RECORD_BRIEF_LIMITS.line),
      /** Replaces this line; empty text removes it. */
      lineId: id.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("propose"),
      section: briefSectionSchema,
      text: z.string().trim().min(1).max(RECORD_BRIEF_LIMITS.line),
      reason: z.string().trim().max(RECORD_BRIEF_LIMITS.line).optional(),
    })
    .strict(),
  z.object({ op: z.literal("accept"), lineId: id }).strict(),
  z.object({ op: z.literal("dismiss"), lineId: id }).strict(),
  z
    .object({
      op: z.literal("boundary"),
      surface: boundarySurfaceSchema,
      /** null returns the surface to what the stage allows. */
      setting: boundarySettingSchema.nullable(),
    })
    .strict(),
]);
export type BriefOp = z.infer<typeof briefOpSchema>;

/** An agent asking to cross a boundary, or saying what it shipped. */
export const requestDataSchema = z
  .object({
    surface: boundarySurfaceSchema,
    /** Where a person can see the result before saying yes. */
    preview: z.string().url().max(2048).optional(),
  })
  .strict();
export const shipDataSchema = z
  .object({
    surface: boundarySurfaceSchema.optional(),
    /** How to take it back, for whoever does: a command, a deploy to restore. */
    undo: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

/** A name owners give to a set of Projects: Web, Hardware, Marshall's. */
export const groupNameSchema = z.string().trim().min(1).max(40);

/** One switch per Project. Public still shows only what a person published. */
export const projectVisibilitySchema = z.enum(["private", "link", "public"]);
export type ProjectVisibility = z.infer<typeof projectVisibilitySchema>;

export const recordProjectSchema = z
  .object({
    id,
    name: trimmed(RECORD_LIMITS.nameLength),
    line: z.string().trim().max(RECORD_LIMITS.lineLength).default(""),
    status: projectStatusSchema,
    visibility: projectVisibilitySchema,
    members: z.record(id, memberRoleSchema),
    /** Denormalized for array-contains queries; always equals the members' keys. */
    memberIds: z.array(id).min(1).max(RECORD_LIMITS.owners),
    createdAt: iso,
    createdBy: actorSchema,
    updatedAt: iso,
    revision: z.number().int().min(1),
    groups: z.array(groupNameSchema).max(12).default([]),
    /** Owners let what moved after a ship join the pool other builders read, without names. */
    shareOutcomes: z.boolean().default(false),
    brief: recordBriefSchema.default(EMPTY_BRIEF),
  })
  .strict();
export type RecordProject = z.infer<typeof recordProjectSchema>;

export const sourceKindSchema = z.enum([
  "repo",
  "deploy",
  "site",
  "device",
  "store",
  "business",
  "doc",
  "tool",
]);
export type SourceKind = z.infer<typeof sourceKindSchema>;

export const recordSourceSchema = z
  .object({
    id,
    projectId: id,
    kind: sourceKindSchema,
    /** Normalized, globally unique: one thing belongs to one Project. */
    key: trimmed(300),
    label: trimmed(120),
    url: z.string().url().max(2048).nullable(),
    /** Whether evidence from this source may count on a public page. */
    countsPublicly: z.boolean(),
    attachedBy: actorSchema,
    attachedAt: iso,
  })
  .strict();
export type RecordSource = z.infer<typeof recordSourceSchema>;

export const eventKindSchema = z.enum([
  "note",
  "decision",
  "finding",
  "task",
  "question",
  "check",
  "measure",
  "commit",
  "release",
  "deploy",
  "order",
  "reading",
  "focus",
  "request",
  "loop",
  "source",
  "project",
  /** A person sent an application; the record keeps it so nobody sends it twice. */
  "submission",
  /** What one person on a project says they'll do next, in their own words. */
  "next",
]);
export type EventKind = z.infer<typeof eventKindSchema>;

export const loopKindSchema = z.enum([
  "finding",
  "task",
  "question",
  "decision",
  "request",
]);
export type LoopKind = z.infer<typeof loopKindSchema>;

/** Who can close a loop: any actor with access, or only a person. */
export const loopNeedsSchema = z.enum(["any", "person"]);
export type LoopNeeds = z.infer<typeof loopNeedsSchema>;

/**
 * Shared infrastructure, different behavior. Each kind says who may write it,
 * whether it opens a Loop, whether a newer one supersedes an older one with
 * the same key, and whether a person may ever publish it.
 */
export interface EventKindRule {
  readonly writers: readonly Actor["kind"][];
  readonly opens?: { readonly kind: LoopKind; readonly needs: LoopNeeds };
  readonly supersedes?: boolean;
  readonly ttlMinutes?: number;
  readonly publishable: boolean;
  /** Only written by the record itself, never by a caller. */
  readonly internal?: boolean;
}

export const EVENT_KIND_RULES: Readonly<Record<EventKind, EventKindRule>> = {
  note: { writers: ["person", "agent"], publishable: true },
  // An agent's decision is a proposal: it opens a loop only a person closes.
  decision: { writers: ["person", "agent"], publishable: true },
  finding: {
    writers: ["person", "agent", "source"],
    opens: { kind: "finding", needs: "any" },
    publishable: false,
  },
  task: {
    // The system writes a scheduled skill run's tasks for whoever set it up.
    writers: ["person", "agent", "system"],
    opens: { kind: "task", needs: "any" },
    publishable: false,
  },
  question: {
    // The system files a reply from outside (an answered Ask) as one: only a person reads it.
    writers: ["person", "agent", "system"],
    opens: { kind: "question", needs: "person" },
    publishable: false,
  },
  // An agent asking to cross an Ask-first boundary: only a person answers.
  request: {
    writers: ["agent"],
    opens: { kind: "request", needs: "person" },
    publishable: false,
  },
  check: {
    writers: ["agent", "source", "system"],
    supersedes: true,
    publishable: false,
  },
  measure: {
    writers: ["person", "agent", "source"],
    supersedes: true,
    publishable: true,
  },
  commit: { writers: ["source", "agent"], publishable: false },
  release: { writers: ["source", "agent", "person"], publishable: true },
  deploy: { writers: ["source", "agent"], publishable: true },
  order: { writers: ["source"], publishable: false },
  reading: { writers: ["source"], supersedes: true, publishable: false },
  focus: {
    writers: ["agent"],
    supersedes: true,
    ttlMinutes: 30,
    publishable: false,
  },
  loop: {
    writers: ["person", "agent", "system"],
    publishable: false,
    internal: true,
  },
  source: {
    writers: ["person", "agent", "system"],
    publishable: false,
    internal: true,
  },
  project: {
    writers: ["person", "agent", "system"],
    publishable: false,
    internal: true,
  },
  // Recorded after a person submitted, by them or their agent; never a send.
  submission: { writers: ["person", "agent"], publishable: false },
  // Each person's own line for the week: only they write it, the newest
  // replaces the last, and it never reaches a share link or the Stage.
  next: { writers: ["person"], supersedes: true, publishable: false },
};

/** Kind-specific data. Kinds not listed carry no data. */
export const measureDataSchema = z
  .object({
    name: trimmed(60),
    value: z.number().finite(),
    unit: z.string().trim().max(16).default(""),
    target: z.number().finite().optional(),
  })
  .strict();
export const checkDataSchema = z
  .object({
    name: trimmed(60),
    result: z.enum(["pass", "warn", "fail"]),
    simulated: z.boolean().default(false),
  })
  .strict();
export const readingDataSchema = z
  .object({
    name: trimmed(60),
    value: z.number().finite(),
    unit: z.string().trim().max(16).default(""),
  })
  .strict();
export const focusDataSchema = z
  .object({ paths: z.array(trimmed(300)).max(20).default([]) })
  .strict();
export const orderDataSchema = z
  .object({
    amount: z.number().finite().nonnegative(),
    currency: z.string().length(3),
    live: z.boolean(),
  })
  .strict();

/** How much an open finding or task matters, from whoever raised it. */
export const severitySchema = z.enum([
  "critical",
  "high",
  "medium",
  "low",
  "info",
]);
export type Severity = z.infer<typeof severitySchema>;
export const severityDataSchema = z
  .object({ severity: severitySchema })
  .strict();

/** Who an open item is handed to: a person, or one of their agents by name. */
export const assigneeSchema = z
  .object({ holderId: id, label: z.string().trim().min(1).max(60).nullable() })
  .strict();
export type Assignee = z.infer<typeof assigneeSchema>;

/** A task can be one project's share of a skill run, handed to its runner. */
export const taskDataSchema = z
  .object({
    severity: severitySchema.optional(),
    run: z
      .object({ id, skill: trimmed(80) })
      .strict()
      .optional(),
    assignee: assigneeSchema.optional(),
  })
  .strict();

/** Any kind's data that carries a name: the key a newer event supersedes by. */
export const namedDataSchema = z.looseObject({ name: z.string() });

/** Which program a person applied to, and the receipt the program gave back. */
export const submissionDataSchema = z
  .object({
    programId: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{1,80}$/u, "A /funding program id"),
    receiptUrl: z.string().url().max(2048).optional(),
  })
  .strict();
export type SubmissionData = z.infer<typeof submissionDataSchema>;

export const EVENT_DATA_SCHEMAS: Partial<Record<EventKind, z.ZodType>> = {
  measure: measureDataSchema,
  check: checkDataSchema,
  reading: readingDataSchema,
  focus: focusDataSchema,
  order: orderDataSchema,
  finding: severityDataSchema.optional(),
  task: taskDataSchema.optional(),
  request: requestDataSchema,
  deploy: shipDataSchema.optional(),
  release: shipDataSchema.optional(),
  submission: submissionDataSchema,
};

/** What a caller sends. The record assigns the stored id, actor and times. */
export const eventInputSchema = z
  .object({
    /** The caller's own id for this event. Retrying with it never duplicates. */
    clientId: trimmed(RECORD_LIMITS.clientId),
    kind: eventKindSchema,
    title: trimmed(RECORD_LIMITS.title),
    body: z.string().trim().max(RECORD_LIMITS.body).optional(),
    at: iso.optional(),
    sourceId: id.optional(),
    /** Closes this loop when the kind can close one (decision, note). */
    resolves: id.optional(),
    url: z.string().url().max(2048).optional(),
    data: z.unknown().optional(),
  })
  .strict();
export type EventInput = z.infer<typeof eventInputSchema>;

export const recordEventSchema = z
  .object({
    id,
    projectId: id,
    kind: eventKindSchema,
    title: trimmed(RECORD_LIMITS.title),
    body: z.string().max(RECORD_LIMITS.body).nullable(),
    at: iso,
    recordedAt: iso,
    actor: actorSchema,
    /** Who is attributed; for agents, the person holding the key. */
    holderId: id.nullable(),
    sourceId: id.nullable(),
    url: z.string().nullable(),
    data: z.unknown().nullable(),
    /** sha256 of the input, so a retry with different content is a conflict. */
    contentHash: z.string().length(64),
    /** Present when a newer event of the same kind and key replaces this one. */
    supersedeKey: z.string().nullable(),
    loopId: id.nullable(),
    expiresAt: iso.nullable(),
    published: z.boolean(),
  })
  .strict();
export type RecordEvent = z.infer<typeof recordEventSchema>;

export const loopStateSchema = z.enum(["open", "claimed", "closed"]);
export type LoopState = z.infer<typeof loopStateSchema>;
export const loopOutcomeSchema = z.enum(["done", "dropped", "expired"]);
export type LoopOutcome = z.infer<typeof loopOutcomeSchema>;

export const recordLoopSchema = z
  .object({
    id,
    projectId: id,
    kind: loopKindSchema,
    needs: loopNeedsSchema,
    title: trimmed(RECORD_LIMITS.title),
    state: loopStateSchema,
    openedBy: actorSchema,
    openedAt: iso,
    openEventId: id,
    claim: z.object({ actor: actorSchema, until: iso }).strict().nullable(),
    outcome: loopOutcomeSchema.nullable(),
    closedBy: actorSchema.nullable(),
    closedAt: iso.nullable(),
    evidence: z.array(id).max(20),
    revision: z.number().int().min(1),
    /** Carried from the event that opened it, when that said. */
    severity: severitySchema.optional(),
    /** Handed to a person or one of their agents; anyone else leaves it be. */
    assignee: assigneeSchema.nullable().optional(),
    /** This project's share of a skill run. */
    run: z
      .object({ id, skill: trimmed(80) })
      .strict()
      .optional(),
  })
  .strict();
export type RecordLoop = z.infer<typeof recordLoopSchema>;

export const loopActionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("claim"),
      minutes: z
        .number()
        .int()
        .min(RECORD_LIMITS.claimMinutes.min)
        .max(RECORD_LIMITS.claimMinutes.max)
        .default(RECORD_LIMITS.claimMinutes.default),
    })
    .strict(),
  z.object({ action: z.literal("release") }).strict(),
  z
    .object({
      action: z.literal("close"),
      outcome: z.enum(["done", "dropped"]),
      evidence: z.array(id).max(20).default([]),
    })
    .strict(),
  z
    .object({ action: z.literal("assign"), to: assigneeSchema.nullable() })
    .strict(),
]);
export type LoopAction = z.infer<typeof loopActionSchema>;

/** What an agent key may do. Publishing and membership are never scopes. */
export const agentScopeSchema = z.enum([
  "read",
  "record",
  "loops",
  "sources",
  "manage",
]);
export type AgentScope = z.infer<typeof agentScopeSchema>;

export const agentKeySchema = z
  .object({
    id,
    holderId: id,
    label: trimmed(60),
    scopes: z.array(agentScopeSchema).min(1),
    /** null means every Project the holder can reach, now and later. */
    projectIds: z.array(id).max(500).nullable(),
    secretHash: z.string().length(64),
    createdAt: iso,
    lastUsedAt: iso.nullable(),
    revokedAt: iso.nullable(),
    /** What the agent says it can do, from its own SKILL.md files. */
    skills: z.array(agentSkillSchema).max(300).optional(),
    skillsSyncedAt: iso.optional(),
  })
  .strict();
export type AgentKey = z.infer<typeof agentKeySchema>;

export const agentKeyInputSchema = z
  .object({
    label: trimmed(60),
    scopes: z
      .array(agentScopeSchema)
      .min(1)
      .default(["read", "record", "loops"]),
    projectIds: z.array(id).max(500).nullable().default(null),
  })
  .strict();

export const projectCreateSchema = z
  .object({
    /** The caller's id for this project. Creating it again returns the first. */
    clientId: trimmed(RECORD_LIMITS.clientId).optional(),
    name: trimmed(RECORD_LIMITS.nameLength),
    line: z.string().trim().max(RECORD_LIMITS.lineLength).default(""),
    status: projectStatusSchema.default("active"),
  })
  .strict();

export const projectPatchSchema = z
  .object({
    expectedRevision: z.number().int().min(1),
    name: trimmed(RECORD_LIMITS.nameLength).optional(),
    line: z.string().trim().max(RECORD_LIMITS.lineLength).optional(),
    status: projectStatusSchema.optional(),
    visibility: projectVisibilitySchema.optional(),
    groups: z.array(groupNameSchema).max(12).optional(),
    shareOutcomes: z.boolean().optional(),
  })
  .strict();

export const sourceAttachSchema = z
  .object({
    kind: sourceKindSchema,
    ref: trimmed(500),
    label: z.string().trim().max(120).optional(),
    countsPublicly: z.boolean().default(false),
  })
  .strict();

export const recordEventsRequestSchema = z
  .object({
    events: z.array(eventInputSchema).min(1).max(RECORD_LIMITS.eventsPerWrite),
  })
  .strict();

/** What an agent sends when it says what it can do. */
export const agentSkillsInputSchema = z
  .object({ skills: z.array(agentSkillSchema).max(300) })
  .strict();

/**
 * A skill run: one skill, one runner (a person's agent), many projects. Each
 * project gets a task handed to the runner; results come back as checks named
 * after the skill. A schedule repeats it.
 */
export const runScheduleSchema = z.enum(["day", "week"]);
export type RunSchedule = z.infer<typeof runScheduleSchema>;

export const runTargetSchema = z.union([
  z.object({ all: z.literal(true) }).strict(),
  z.object({ group: groupNameSchema }).strict(),
  z.object({ projectIds: z.array(id).min(1).max(500) }).strict(),
]);
export type RunTarget = z.infer<typeof runTargetSchema>;

export const runInputSchema = z
  .object({
    skill: trimmed(80),
    runner: z.object({ holderId: id, label: trimmed(60) }).strict(),
    target: runTargetSchema,
    every: runScheduleSchema.nullable().default(null),
    clientId: trimmed(RECORD_LIMITS.clientId).optional(),
    /** A plain question each project's runner answers, instead of a named skill. */
    ask: z.string().trim().min(1).max(500).optional(),
  })
  .strict();
export type RunInput = z.infer<typeof runInputSchema>;

export const runItemSchema = z.union([
  z.object({ loopId: id }).strict(),
  z.object({ skipped: trimmed(120) }).strict(),
]);

export const recordRunSchema = z
  .object({
    id,
    skill: trimmed(80),
    runner: z.object({ holderId: id, label: trimmed(60) }).strict(),
    target: runTargetSchema,
    requestedBy: actorSchema,
    /** Who may see it: the people on any project it touched. */
    memberIds: z.array(id).max(200),
    items: z.record(id, runItemSchema),
    createdAt: iso,
    every: runScheduleSchema.nullable(),
    /** For a schedule: when it next goes out. Each repeat is its own run. */
    nextAt: iso.nullable(),
    /** A repeat names the schedule it came from. */
    scheduleId: id.nullable(),
    ask: z.string().max(500).optional(),
  })
  .strict();
export type RecordRun = z.infer<typeof recordRunSchema>;
