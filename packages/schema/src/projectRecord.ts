import { z } from "zod";

/** Anything that parses a JSON body into T: a zod schema, read without zod. */
export type JsonParser<T> = Pick<z.ZodType<T>, "parse">;

/**
 * The project record: one Project id that people and agents share. Sources
 * attach to it and Events record what happened. Everything else (stage,
 * portfolio, public pages) is computed from these and never written by hand;
 * the brief is the owners' own notes.
 */

export const RECORD_LIMITS = Object.freeze({
  eventsPerWrite: 50,
  title: 280,
  body: 4000,
  nameLength: 120,
  lineLength: 240,
  owners: 20,
  keysPerHolder: 50,
  clientId: 200,
});

const id = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u);

const trimmed = (max: number) => z.string().trim().min(1).max(max);
const iso = z.string().datetime();

/** Who did something. Every event carries one. */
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

/** Owners administer, contributors do ordinary work, viewers read. There is no storage owner. */
export const memberRoleSchema = z.enum(["owner", "viewer", "contributor"]);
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

/** The waits every reader of the record counts the same way. */
export const RECORD_DAYS = {
  /** Without evidence this long, a project is quiet. */
  quiet: 14,
  /** On someone else's move this long, a handoff is raised or handed back. */
  waited: 3,
} as const;

/**
 * Boundaries (what agents could touch, by surface) were retired on 12/12.
 * Stored briefs still carry the owners' old settings, and the release before
 * it reads them, so they are parsed and written back untouched, never shown.
 */
const storedBoundariesSchema = z.partialRecord(
  z.enum(["repo", "site", "users", "money", "outreach", "public"]),
  z.enum(["free", "undo", "ask", "never"]),
);

/**
 * The brief: the owners' own notes on what a Project is and where it's going,
 * in short lines. Which sections it asks for depends on the stage. Only a
 * person writes a line; nothing is ever refused for an older brief.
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
  /** Where the owners say it is going, one of `PROJECT_HEADINGS`; never moves Stage. */
  "heading",
]);
export type BriefSection = z.infer<typeof briefSectionSchema>;

/**
 * Where a Project is going, in its owners' words: money, programs, hires, or
 * work for the people who made it. Hires and Get hired have no route yet.
 */
export const PROJECT_HEADINGS = [
  "money",
  "programs",
  "hires",
  "hired",
] as const;
export type ProjectHeading = (typeof PROJECT_HEADINGS)[number];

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
    /** Who stands behind it: the person who wrote it. */
    by: actorSchema,
    at: iso,
    /**
     * Only "kept" lines are read. "proposed" lines (an agent's suggestion,
     * retired on 12/12) stay stored for the release before and are ignored.
     */
    state: z.enum(["kept", "proposed"]),
    /** Stored on lines accepted before 12/12; never written since. */
    proposedBy: actorSchema.optional(),
    /** Stored on proposed lines; never written since 12/12. */
    reason: z.string().trim().max(RECORD_BRIEF_LIMITS.line).optional(),
  })
  .strict();
export type BriefLine = z.infer<typeof briefLineSchema>;

export const recordBriefSchema = z
  .object({
    /** Goes up whenever a kept line changes. */
    version: z.number().int().min(1),
    lines: z
      .array(briefLineSchema)
      .max(RECORD_BRIEF_LIMITS.lines + RECORD_BRIEF_LIMITS.proposals),
    /** Retired on 12/12: kept as stored, `{}` on a new brief, never read. */
    boundaries: storedBoundariesSchema,
  })
  .strict();
export type RecordBrief = z.infer<typeof recordBriefSchema>;

export const EMPTY_BRIEF: RecordBrief = Object.freeze({
  version: 1,
  lines: [],
  boundaries: {},
});

/** Brief changes retired on 12/12, each with what to do instead. */
export const RETIRED_BRIEF_OPS = Object.freeze({
  propose:
    "propose is retired since 12/12: agents don't write the brief. Record a note, and an owner writes the line if they agree",
  accept:
    "accept is retired since 12/12: there are no proposed lines to accept. Write the line yourself",
  dismiss:
    "dismiss is retired since 12/12: proposed lines are no longer shown. Nothing to dismiss",
  boundary:
    "boundary is retired since 12/12: the brief holds the owners' notes only. Write a line if agents should know a rule",
} satisfies Record<string, string>);

const retiredBriefOpSchema = z
  .object({ op: z.enum(["propose", "accept", "dismiss", "boundary"]) })
  .loose();

/** One change to a brief: a person writes, replaces or removes a line. */
export const briefOpSchema = z.discriminatedUnion(
  "op",
  [
    z
      .object({
        op: z.literal("write"),
        section: briefSectionSchema,
        text: z.string().trim().max(RECORD_BRIEF_LIMITS.line),
        /** Replaces this line; empty text removes it. */
        lineId: id.optional(),
        /** `brief.version` as the person read it: a newer one refuses this. */
        expectedVersion: z.number().int().min(1),
      })
      .strict(),
  ],
  {
    error: (issue) => {
      const retired = retiredBriefOpSchema.safeParse(issue.input).data;
      return retired ? RETIRED_BRIEF_OPS[retired.op] : undefined;
    },
  },
);
export type BriefOp = z.infer<typeof briefOpSchema>;

/** What a deploy or release may say: how to take it back, for whoever does. */
export const shipDataSchema = z
  .object({ undo: z.string().trim().min(1).max(500).optional() })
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
    /** Retired with skill runs and the shared outcomes pool; still stored on every project. */
    groups: z.array(groupNameSchema).max(12).default([]),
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
  /** Payments read with a read-only key (Stripe). */
  "payments",
  /** Visitors read with a stats key (Plausible). */
  "analytics",
  /** Videos, posts or episodes read from a public feed (YouTube, Substack, a podcast). */
  "channel",
  /** Versions read from a public registry (npm, PyPI, Hugging Face). */
  "package",
  /** Events hosted, read from a public host page (Luma, Meetup). */
  "events",
  /** A crowdfunding campaign's own public numbers (Kickstarter). */
  "campaign",
]);
export type SourceKind = z.infer<typeof sourceKindSchema>;

/** What one kind of source means to everything that reads a Project's evidence. */
export interface SourceKindFacts {
  /**
   * What reads it: a repository, a site's address, an outside service's public
   * page (which asks for proof of whose it is), a key its owner pastes, or
   * nothing of ours.
   */
  readonly readBy: "repository" | "site" | "page" | "key" | null;
  /**
   * What a deploy or release its own reader writes raises a project to: Live
   * for something shipped, Used for people taking part (a video out, an event
   * hosted, a product listed, a campaign funded). Null: it writes neither.
   */
  readonly ships: "live" | "used" | null;
  /**
   * The work its evidence is progress on: code (which makes a project
   * software), something made or sold, or other work. Null: a reading of the
   * thing, never work on it.
   */
  readonly work: "code" | "made" | "other" | null;
  /** The skeleton it says a project has; null when it says nothing either way. */
  readonly track: "software" | "made" | null;
  /** Whether it can say when something went live. */
  readonly wentLive: "always" | "once a release shows" | null;
  /** It counts people using the thing. */
  readonly use: boolean;
  /** How it counts money: payments taken, or sales of what it lists. */
  readonly money: "payments" | "sales" | null;
}

/**
 * Every kind's answers, once: Stage, health, progress, the skeleton, what
 * closes a handoff, what counts in public and which key reads it all come
 * from here. Lists read from it keep this order.
 */
const KIND_FACTS = {
  repo: {
    readBy: "repository",
    ships: "live",
    work: "code",
    track: "software",
    wentLive: "once a release shows",
    use: false,
    money: null,
  },
  deploy: {
    readBy: null,
    ships: "live",
    work: "code",
    track: "software",
    wentLive: "always",
    use: false,
    money: null,
  },
  // All a site records is that it was checked and answered.
  site: {
    readBy: "site",
    ships: null,
    work: null,
    track: "software",
    wentLive: null,
    use: false,
    money: null,
  },
  doc: {
    readBy: null,
    ships: null,
    work: "other",
    track: "software",
    wentLive: null,
    use: false,
    money: null,
  },
  tool: {
    readBy: null,
    ships: null,
    work: "other",
    track: "software",
    wentLive: null,
    use: true,
    money: null,
  },
  store: {
    readBy: "page",
    ships: "used",
    work: "made",
    track: "made",
    wentLive: "once a release shows",
    use: true,
    money: "sales",
  },
  business: {
    readBy: null,
    ships: null,
    work: "made",
    track: "made",
    wentLive: null,
    use: false,
    money: "sales",
  },
  device: {
    readBy: null,
    ships: null,
    work: "made",
    track: "made",
    wentLive: null,
    use: false,
    money: null,
  },
  analytics: {
    readBy: "key",
    ships: null,
    work: null,
    track: null,
    wentLive: null,
    use: true,
    money: null,
  },
  payments: {
    readBy: "key",
    ships: null,
    work: "made",
    track: null,
    wentLive: null,
    use: true,
    money: "payments",
  },
  channel: {
    readBy: "page",
    ships: "used",
    work: "made",
    track: null,
    wentLive: null,
    use: false,
    money: null,
  },
  // Every version a registry lists is dated going out.
  package: {
    readBy: "page",
    ships: "live",
    work: "made",
    track: null,
    wentLive: "always",
    use: false,
    money: null,
  },
  events: {
    readBy: "page",
    ships: "used",
    work: "made",
    track: null,
    wentLive: null,
    use: false,
    money: null,
  },
  campaign: {
    readBy: "page",
    ships: "used",
    work: "made",
    track: null,
    wentLive: null,
    use: false,
    money: null,
  },
} as const satisfies Readonly<Record<SourceKind, SourceKindFacts>>;

export const SOURCE_KIND_FACTS: Readonly<Record<SourceKind, SourceKindFacts>> =
  KIND_FACTS;

/** The kinds whose answer to one question is this, for a table that must cover them all. */
export type SourceKindWith<
  Fact extends keyof SourceKindFacts,
  Value extends SourceKindFacts[Fact],
> = {
  [Kind in SourceKind]: (typeof KIND_FACTS)[Kind][Fact] extends Value
    ? Kind
    : never;
}[SourceKind];

/** The kinds whose facts pass, in the table's order. */
export function sourceKindsWhere(
  passes: (facts: SourceKindFacts) => boolean,
): readonly SourceKind[] {
  return (Object.keys(KIND_FACTS) as SourceKind[]).filter((kind) =>
    passes(KIND_FACTS[kind]),
  );
}

/** Read from something anyone can open, so its evidence may count in public. */
export function readInPublic(kind: SourceKind): boolean {
  const { readBy } = KIND_FACTS[kind];
  return readBy !== null && readBy !== "key";
}

/**
 * Sources Buffalo Projects reads itself with a read-only key the builder (or
 * their agent) brings. The key is stored sealed and never shown again; what
 * the source says is written by its own adapter, so a number an agent only
 * reports never stands in for it.
 */
export const keyConnectorSchema = z.enum(["stripe", "plausible"]);
export type KeyConnector = z.infer<typeof keyConnectorSchema>;

/** Each key connector: its name in words, and the source kind it attaches as. */
export const KEY_CONNECTORS: Readonly<
  Record<
    KeyConnector,
    { readonly name: string; readonly kind: SourceKindWith<"readBy", "key"> }
  >
> = {
  stripe: { name: "Stripe", kind: "payments" },
  plausible: { name: "Plausible", kind: "analytics" },
};

/**
 * Sources a person connects by signing in at the service itself, so there is
 * no key to paste and no agent can connect one: a person has to say yes there.
 */
export const signInConnectorSchema = z.enum(["square"]);
export type SignInConnector = z.infer<typeof signInConnectorSchema>;

/** Every source Buffalo Projects reads with something its owner gave it. */
export const sourceConnectorSchema = z.enum([
  ...keyConnectorSchema.options,
  ...signInConnectorSchema.options,
]);
export type SourceConnector = z.infer<typeof sourceConnectorSchema>;

export const SOURCE_CONNECTORS: Readonly<
  Record<
    SourceConnector,
    { readonly name: string; readonly kind: SourceKindWith<"readBy", "key"> }
  >
> = {
  ...KEY_CONNECTORS,
  square: { name: "Square", kind: "payments" },
};

/** The connector that reads this kind of source, or null when no key does. */
export function connectorForKind(kind: string): KeyConnector | null {
  return (
    keyConnectorSchema.options.find(
      (connector) => KEY_CONNECTORS[connector].kind === kind,
    ) ?? null
  );
}

export const sourceConnectSchema = z
  .object({
    connector: keyConnectorSchema,
    /** A read-only key: a Stripe restricted key, or a Plausible Stats API key. */
    key: z.string().trim().min(8).max(400),
    /** Plausible only: the site as it is named in Plausible, e.g. example.com. */
    site: z.string().trim().min(3).max(253).optional(),
  })
  .strict();
export type SourceConnectInput = z.infer<typeof sourceConnectSchema>;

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
    /**
     * An outside service's page (a channel, package, store, events page or
     * campaign) not confirmed yet: it holds no address and nothing is
     * read until the code shows on the page itself. Absent once confirmed.
     * A GitHub repository its person isn't shown to own carries one too:
     * it holds no address and counts for its own people only, but
     * it is read while it waits.
     */
    proof: z
      .object({ code: z.string().regex(/^bp-[a-z0-9]{6}$/u), askedAt: iso })
      .strict()
      .optional(),
  })
  .strict();
export type RecordSource = z.infer<typeof recordSourceSchema>;

/**
 * Every kind a stored event may carry. finding, task, question, request,
 * next and loop are stored history from before 12/12: read, never written.
 */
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
  "next",
  /**
   * A handoff on this project finished: "Done: <ask>", written by the
   * record itself as it closes, never by a caller.
   */
  "done",
  /**
   * A GitHub issue closed, or a pull request merged: written by the
   * repository's own reader, only for one a handoff waits on.
   */
  "issue",
  "merge",
]);
export type EventKind = z.infer<typeof eventKindSchema>;

/**
 * Shared infrastructure, different behavior. Each kind says who may write it,
 * whether a newer one supersedes an older one with the same key, and whether
 * a person may ever publish it. A retired kind says what to do instead.
 */
export interface EventKindRule {
  readonly writers: readonly Actor["kind"][];
  readonly supersedes?: boolean;
  readonly ttlMinutes?: number;
  readonly publishable: boolean;
  /** Only written by the record itself, never by a caller. */
  readonly internal?: boolean;
  /** Retired on 12/12: stored history only. A write is refused with this. */
  readonly retired?: string;
}

const RETIRED = (message: string): EventKindRule => ({
  writers: [],
  publishable: false,
  retired: message,
});

/** What an agent says it is on now lapses after this long. */
export const FOCUS_MINUTES = 30;

export const EVENT_KIND_RULES: Readonly<Record<EventKind, EventKindRule>> = {
  note: { writers: ["person", "agent"], publishable: true },
  // A decision is a person's. An agent records a note; before 12/12 its
  // decision waited for a person to close it.
  decision: { writers: ["person"], publishable: true },
  finding: RETIRED(
    "finding is retired since 12/12: record a check with its result, or a note",
  ),
  task: RETIRED(
    "task is retired since 12/12: record a note, or keep the work in your own tracker",
  ),
  question: RETIRED(
    "question is retired since 12/12: ask the person directly, and record a note of the answer",
  ),
  request: RETIRED(
    "request is retired since 12/12: nothing waits for approval on the record. Ask an owner directly, then record what shipped as a deploy, release or note",
  ),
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
    ttlMinutes: FOCUS_MINUTES,
    publishable: false,
  },
  loop: {
    writers: [],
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
  next: RETIRED(
    "next is retired since 12/12: record a note, or keep plans in your own tracker",
  ),
  // Written only when a handoff closes (handoffStore.ts): its actor is the
  // source whose evidence closed it, or who marked it done. Nobody types one.
  done: { writers: [], publishable: false },
  issue: { writers: ["source"], publishable: false },
  merge: { writers: ["source"], publishable: false },
};

/** Whether a stored event is history from a kind retired on 12/12. */
export function isRetiredKind(kind: EventKind): boolean {
  return EVENT_KIND_RULES[kind].retired !== undefined;
}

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
    /**
     * On a source that gives one total a day (Square): how many orders the
     * amount covers. A single sale has none.
     */
    orders: z.number().int().nonnegative().optional(),
  })
  .strict();

/**
 * The AI agents a commit names in a Co-Authored-By trailer, by family; never
 * a person's name or address.
 */
export const commitAgentSchema = z.enum([
  "Aider",
  "Amp",
  "ChatGPT",
  "Claude",
  "Cline",
  "Codex",
  "Copilot",
  "Cursor",
  "Devin",
  "Gemini",
  "Jules",
  "OpenHands",
  "Windsurf",
]);
export type CommitAgent = z.infer<typeof commitAgentSchema>;
export const commitDataSchema = z
  .object({ agents: z.array(commitAgentSchema).min(1).max(5) })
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

/** How a handoff was closed: by a source's evidence, or by someone's word. */
export const handoffClosedBySchema = z.enum(["evidence", "person", "agent"]);
export type HandoffClosedBy = z.infer<typeof handoffClosedBySchema>;

/** What a done line carries: which handoff, and how it closed. */
export const doneDataSchema = z
  .object({
    handoffId: id,
    closedBy: handoffClosedBySchema,
    /** Done by someone outside the project's people, by handle or link. */
    outside: z.boolean(),
  })
  .strict();

/** Which issue closed or pull request merged, by its number on its repository. */
export const workDataSchema = z
  .object({ number: z.number().int().min(1) })
  .strict();

export const EVENT_DATA_SCHEMAS: Partial<Record<EventKind, z.ZodType>> = {
  measure: measureDataSchema,
  check: checkDataSchema,
  reading: readingDataSchema,
  focus: focusDataSchema,
  order: orderDataSchema,
  commit: commitDataSchema.optional(),
  deploy: shipDataSchema.optional(),
  release: shipDataSchema.optional(),
  submission: submissionDataSchema,
  done: doneDataSchema,
  issue: workDataSchema,
  merge: workDataSchema,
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
    url: z.string().url().max(2048).optional(),
    data: z.unknown().optional(),
  })
  .strict();
export type EventInput = z.infer<typeof eventInputSchema>;

/**
 * The kinds an agent writes. A test holds this to `EVENT_KIND_RULES`, so it
 * names exactly the kinds whose writers include agents, none retired or internal.
 */
export const agentEventKindSchema = eventKindSchema.extract([
  "note",
  "check",
  "measure",
  "commit",
  "release",
  "deploy",
  "focus",
  "submission",
]);

/** An event as an agent sends it: the same input, its kind one an agent writes. */
export const agentEventInputSchema = eventInputSchema.extend({
  kind: agentEventKindSchema,
});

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
    /** The loop an event opened or closed before 12/12; null on everything since. */
    loopId: id.nullable(),
    expiresAt: iso.nullable(),
    published: z.boolean(),
  })
  .strict();
export type RecordEvent = z.infer<typeof recordEventSchema>;

/**
 * What an agent key may do. Publishing and membership are never scopes.
 * "loops" is stored on keys minted before 12/12 and grants nothing. "team"
 * reads the holder's teams' tables and writes their value columns;
 * it never creates a team or changes who is on one.
 */
export const agentScopeSchema = z.enum([
  "read",
  "record",
  "loops",
  "sources",
  "manage",
  "team",
]);
export type AgentScope = z.infer<typeof agentScopeSchema>;

/** The scopes each kind of credential carries on the record. */
export const AGENT_SCOPE_SETS = {
  /** A pasted agent key, unless its person picks others. */
  newKey: ["read", "record"],
  /** Signing in from an agent. */
  signIn: ["read", "record", "sources", "team"],
  /** An account key (`bp_`, what `buffalo login` makes). */
  accountKey: ["read", "record", "sources"],
  /** A connected source's own reader. */
  sourceReader: ["read", "record"],
  /** Buffalo Projects' own jobs. */
  system: ["read", "record", "sources", "manage"],
} as const satisfies Record<string, readonly AgentScope[]>;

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
  })
  .strict();
export type AgentKey = z.infer<typeof agentKeySchema>;

export const agentKeyInputSchema = z
  .object({
    label: trimmed(60),
    scopes: z
      .array(agentScopeSchema.exclude(["loops"]))
      .min(1)
      .default([...AGENT_SCOPE_SETS.newKey]),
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
    /** A repository to attach and read now (owner/name or its URL). */
    repo: trimmed(500).optional(),
    /** A public site to attach and check now. */
    site: trimmed(500).optional(),
  })
  .strict();

export const projectPatchSchema = z
  .object({
    expectedRevision: z.number().int().min(1),
    name: trimmed(RECORD_LIMITS.nameLength).optional(),
    line: z.string().trim().max(RECORD_LIMITS.lineLength).optional(),
    status: projectStatusSchema.optional(),
    visibility: projectVisibilitySchema.optional(),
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
