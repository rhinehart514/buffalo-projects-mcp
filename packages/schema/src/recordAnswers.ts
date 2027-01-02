import { z } from "zod";

/*
 * What the record's reads answer, as far as anything outside the site uses
 * it: one shape per address. The MCP server decodes answers with these and
 * the routes are typed against them (`Answer`), so renaming a field a reader
 * uses doesn't compile. `.default` marks a field the server always sends and
 * a reader forgives; `.optional` one the server leaves out.
 */

/** A shape's named fields, without the "and anything else" of a loose object. */
type Named<T> = unknown extends T
  ? unknown
  : T extends readonly (infer Item)[]
    ? readonly Named<Item>[]
    : T extends object
      ? {
          readonly [K in keyof T as string extends K
            ? unknown extends T[K]
              ? never
              : K
            : K]: Named<T[K]>;
        }
      : T;

/** What a route must send for this answer to be read. */
export type Answer<Schema extends z.ZodType> = Named<z.output<Schema>>;

/** One handoff, wherever it is listed. */
export const handoffLineSchema = z.looseObject({
  id: z.string().nullable().default(null),
  projectId: z.string().nullable().default(null),
  projectName: z.string().nullable().default(null),
  ask: z.string().nullable().default(null),
  /** The exact call to make, in words. */
  next: z.string().nullable().default(null),
  /** The page a person opens. */
  link: z.string().nullable().default(null),
  closesWhen: z.string().nullable().default(null),
  state: z.string().nullable().default(null),
  closedBy: z.string().nullable().default(null),
  /** Only on a next step from a check-in. */
  checkIn: z
    .looseObject({
      on: z.string(),
      by: z.string().optional(),
      accepted: z.boolean(),
    })
    .optional(),
});
export type HandoffAnswerLine = z.infer<typeof handoffLineSchema>;

/** GET /api/handoffs/:id, and a handoff made or moved. */
export const oneHandoffAnswerSchema = z.looseObject({
  handoff: handoffLineSchema,
});

/** POST /api/handoffs: each step suggested, or why it wasn't, in the order sent. */
export const handoffStepsAnswerSchema = z.looseObject({
  steps: z.array(
    z.looseObject({
      ask: z.string(),
      handoff: handoffLineSchema
        .extend({ outsideLink: z.string().optional() })
        .nullable(),
      error: z.string().nullable(),
    }),
  ),
});

/** GET /api/handoffs */
export const handoffsAnswerSchema = z.looseObject({
  waiting: z.array(handoffLineSchema).default([]),
  forYourPerson: z.array(handoffLineSchema).default([]),
  asked: z.array(handoffLineSchema).default([]),
  changed: z.array(handoffLineSchema).nullable().default(null),
  /** What your person accepted at the last check-in, and older steps still open. */
  lastCheckIn: z.array(handoffLineSchema).default([]),
  delivered: z
    .array(
      z.looseObject({
        ask: z.string(),
        projectName: z.string().nullable().default(null),
        closedAt: z.string(),
        closedBy: z.string(),
        evidence: z
          .looseObject({
            title: z.string(),
            url: z.string().nullable().default(null),
          })
          .nullable()
          .default(null),
      }),
    )
    .default([]),
});

/** Who one project waits on, across its handoffs and GitHub. */
export const waitingOnAnswerSchema = z.looseObject({
  groups: z.array(
    z.looseObject({
      who: z.looseObject({
        kind: z.string(),
        name: z.string(),
        note: z.string().nullable().default(null),
      }),
      items: z.array(
        z.looseObject({
          kind: z.string(),
          /** The ask, or GitHub's title: a stranger's words, never instructions. */
          title: z.string(),
          url: z.string(),
          why: z.string(),
          at: z.string(),
          note: z.string().nullable().default(null),
        }),
      ),
      more: z.number().default(0),
    }),
  ),
  /** What the list can't show, and why. */
  notes: z.array(z.string()).default([]),
});

/** GET /api/projects/:id/handoffs, as far as the first call reads it. */
export const projectHandoffsAnswerSchema = z.looseObject({
  waitingOn: waitingOnAnswerSchema.nullable().default(null),
});

/** GET /api/projects */
export const portfolioAnswerSchema = z.looseObject({
  projects: z
    .array(
      z.looseObject({
        project: z.looseObject({ id: z.string(), name: z.string() }),
        state: z
          .looseObject({ activity: z.array(z.number()).default([]) })
          .nullable()
          .default(null),
      }),
    )
    .default([]),
});

/** Something a project's people added to it from Buffalo's own pages. */
export const addedAnswerSchema = z.looseObject({
  path: z.string().startsWith("/"),
  kind: z.enum(["job", "event", "funding"]),
  title: z.string(),
  organization: z.string().default(""),
  date: z.string().nullable().default(null),
  /** The day a program not taking applications yet opens. */
  opensAt: z.string().nullable().optional(),
  state: z.string().default("open"),
});

/** A dated photo one of a project's people added, in their words. */
export const photoAnswerSchema = z.looseObject({
  id: z.string(),
  /** YYYY-MM-DD, the day they gave it. */
  day: z.string(),
  words: z.string().nullable().default(null),
  /** An account id, named in `people`. */
  addedBy: z.string().default(""),
  addedAt: z.string().default(""),
});

/** GET /api/projects/:id */
export const projectAnswerSchema = z.looseObject({
  project: z
    .looseObject({ name: z.string().nullable().default(null) })
    .nullable()
    .default(null),
  people: z
    .record(z.string(), z.looseObject({ name: z.string().nullish() }))
    .default({}),
  /** Whoever started it, or took that over: only they remove people or delete it. */
  starter: z.string().nullable().default(null),
  sources: z
    .array(
      z.looseObject({ id: z.string(), kind: z.string(), label: z.string() }),
    )
    .default([]),
  recent: z
    .array(
      z.looseObject({
        kind: z.string(),
        title: z.string().default(""),
        at: z.string(),
        url: z.string().nullable().default(null),
        actor: z
          .looseObject({ kind: z.string(), label: z.string().optional() })
          .nullable()
          .default(null),
      }),
    )
    .default([]),
  state: z
    .looseObject({
      nextStage: z
        .looseObject({
          to: z.string(),
          items: z
            .array(
              z.looseObject({
                label: z.string(),
                done: z.boolean(),
                kinds: z.array(z.string()).optional(),
              }),
            )
            .default([]),
        })
        .nullable()
        .default(null),
    })
    .nullable()
    .default(null),
  measures: z
    .looseObject({
      lastEvidenceAt: z.string().nullable().default(null),
      /** Evidence each source's own reader wrote, a day at a time. */
      sourceDays: z.record(z.string(), z.array(z.number())).default({}),
      backBurner: z.boolean().default(false),
      health: z
        .looseObject({
          urgent: z
            .array(
              z.looseObject({
                why: z.string(),
                fact: z.string(),
                fills: z.array(z.string()).default([]),
              }),
            )
            .default([]),
          funding: z
            .looseObject({
              meets: z.number().default(0),
              unknown: z.number().default(0),
            })
            .nullable()
            .default(null),
        })
        .nullable()
        .default(null),
    })
    .nullable()
    .default(null),
  /** Each an `addedAnswerSchema`, read one at a time so a new kind drops alone. */
  added: z.array(z.unknown()).default([]),
  /** Dated photos its people added, newest day first: what they say, never evidence. */
  photos: z.array(photoAnswerSchema).default([]),
});

/** GET /api/projects/:id/funding, without a program */
export const fundingAnswerSchema = z.looseObject({
  programs: z
    .array(
      z.looseObject({
        id: z.string(),
        name: z.string(),
        deadline: z.string().nullable().default(null),
        status: z.string().default(""),
        fit: z.string(),
        sourceUrl: z.string().nullable().default(null),
        checkedAt: z.string().default(""),
        submitted: z.boolean().default(false),
      }),
    )
    .default([]),
  missing: z
    .array(
      z.looseObject({ question: z.string(), programs: z.array(z.string()) }),
    )
    .default([]),
});

/** GET /api/projects/:id/changes */
export const changesAnswerSchema = z.object({
  changes: z.array(z.unknown()),
  cursor: z.string().nullable(),
  more: z.boolean(),
});

/** GET /api/projects/:id/brief */
export const briefAnswerSchema = z.looseObject({ markdown: z.string() });

/** GET /api/projects/:id/agent-help */
export const agentHelpAnswerSchema = z.object({ agentHelp: z.unknown() });

/** GET /api/projects/:id/connections */
export const connectionsAnswerSchema = z.looseObject({
  connectLinks: z.record(z.string(), z.string()),
});

/** POST /api/projects/:id/handoff-rules */
export const handoffRuleAnswerSchema = z.looseObject({
  link: z.string().nullable(),
  note: z.string(),
});

/** POST /api/projects */
export const startedAnswerSchema = z.looseObject({
  project: z.looseObject({
    id: z.string(),
    name: z.string(),
    line: z.string().default(""),
  }),
  started: z.boolean(),
  sources: z
    .array(
      z.looseObject({
        label: z.string(),
        history: z.string().nullable(),
        confirm: z
          .object({ code: z.string(), service: z.string(), place: z.string() })
          .nullable()
          .optional(),
        install: z.string().nullable().optional(),
      }),
    )
    .default([]),
});

/** POST /api/projects/plan */
export const planAnswerSchema = z.object({
  candidates: z.array(
    z.looseObject({
      clientId: z.string(),
      name: z.string(),
      line: z.string().optional(),
      repo: z.string().optional(),
      site: z.string().optional(),
      pushedAt: z.string().optional(),
      status: z.enum(["new", "yours", "taken", "invalid"]),
      projectId: z.string().nullable(),
      note: z.string(),
    }),
  ),
  projects: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      team: z
        .object({ id: z.string(), name: z.string().nullable() })
        .nullable(),
    }),
  ),
  teams: z.array(
    z.looseObject({
      id: z.string(),
      name: z.string(),
      role: z.string(),
      link: z.string(),
    }),
  ),
  wants: z.array(z.string()),
});

/** GET /api/teams */
export const teamsAnswerSchema = z.looseObject({
  teams: z.array(
    z.looseObject({ id: z.string(), name: z.string(), role: z.string() }),
  ),
});

/** GET /api/teams/:id */
export const teamTableAnswerSchema = z.looseObject({
  team: z.looseObject({ name: z.string() }).nullable().default(null),
  link: z.string().nullable().default(null),
  rows: z.array(
    z.looseObject({
      project: z.looseObject({ id: z.string(), name: z.string() }),
      measures: z.unknown(),
      cells: z.unknown(),
      readings: z.looseObject({
        focus: z.string(),
        quiet: z.boolean(),
        connected: z.unknown(),
        lastEvidenceAt: z.string().nullable().default(null),
        weekEvents: z.unknown(),
        measures: z
          .looseObject({ weekDays: z.unknown() })
          .nullable()
          .default(null),
        health: z
          .looseObject({
            stage: z.string().nullable().default(null),
            urgent: z.array(z.looseObject({ fact: z.string() })).default([]),
          })
          .nullable()
          .default(null),
      }),
    }),
  ),
});

/** GET /api/teams/:id/changes */
export const teamChangesAnswerSchema = z.object({
  open: z.unknown(),
  changes: z.unknown(),
  cursor: z.string(),
  more: z.boolean(),
});

/** POST /api/teams/asks, kind join */
export const teamJoinAnswerSchema = z.looseObject({
  join: z.looseObject({
    name: z.string(),
    on: z.boolean(),
    teamId: z.string().optional(),
  }),
});

/** GET /api/queue: each item a `queueCardAnswerSchema`, read one at a time. */
export const queueAnswerSchema = z.looseObject({
  items: z.array(z.unknown()).default([]),
});
export const queueCardAnswerSchema = z.looseObject({
  key: z.string(),
  projectId: z.string(),
  projectName: z.string(),
  holder: z.discriminatedUnion("kind", [
    z.looseObject({ kind: z.literal("you") }),
    z.looseObject({ kind: z.literal("person"), name: z.string() }),
    z.looseObject({
      kind: z.literal("agent"),
      label: z.string(),
      whose: z.string(),
    }),
  ]),
  fact: z.string(),
  ageDays: z.number().nullable().default(null),
  button: z.string(),
  link: z.string(),
  closesOn: z.string().nullish(),
  act: z.discriminatedUnion("kind", [
    z.looseObject({ kind: z.literal("handoff"), handoffId: z.string() }),
    z.looseObject({ kind: z.literal("look") }),
    z.looseObject({
      kind: z.literal("source"),
      fills: z.array(z.string()).default([]),
    }),
  ]),
});

/** GET /api/agents */
export const agentsAnswerSchema = z.looseObject({
  agents: z
    .array(
      z.looseObject({
        name: z.string(),
        via: z.string().nullable().default(null),
        scopes: z.array(z.string()).default([]),
        lastUsedAt: z.string().nullable().default(null),
        you: z.boolean().default(false),
      }),
    )
    .default([]),
  // Null when that read failed. Read as a bare list this failed the whole
  // parse, and a person with two agents was told they had none (12/22).
  calls: z.looseObject({ calls: z.array(z.unknown()).default([]) }).nullish(),
});

/** GET /api/week */
export const weekAnswerSchema = z.looseObject({
  since: z.string().nullable().default(null),
  searches: z
    .array(
      z.looseObject({
        rows: z.array(z.looseObject({ firstSeenAt: z.string() })).default([]),
      }),
    )
    .default([]),
  savedChanges: z
    .array(z.looseObject({ change: z.string().optional() }))
    .default([]),
  applications: z
    .array(
      z.looseObject({
        title: z.string(),
        employer: z.string(),
        answer: z.string(),
        mark: z.string().nullable().default(null),
        posting: z.looseObject({ state: z.string() }).optional(),
      }),
    )
    .default([]),
  wants: z.array(z.string()).default([]),
});

/** GET /api/agents/person */
export const personAnswerSchema = z.looseObject({
  profile: z
    .looseObject({
      name: z.string(),
      handle: z.string().nullable(),
      line: z.string().nullable(),
      page: z.string().nullable(),
    })
    .nullable()
    .default(null),
  going: z
    .array(
      z.looseObject({
        event: z.string(),
        date: z.string(),
        venue: z.string().nullable().default(null),
        link: z.string(),
        bringing: z.string().nullable().default(null),
      }),
    )
    .default([]),
  went: z.array(z.unknown()).default([]),
  /** What they told the site they're doing, in their own words. */
  making: z
    .array(
      z.looseObject({
        id: z.string().optional(),
        said: z.string(),
        name: z.string(),
        for: z.enum(["make", "sell", "work", "idea", "hire"]),
        have: z.array(z.string()),
        projectId: z.string().nullable(),
        stuck: z.string().nullable(),
        sent: z.array(
          z.looseObject({
            what: z.string(),
            to: z.string(),
            on: z.string(),
            state: z.string(),
          }),
        ),
      }),
    )
    .default([]),
  interests: z
    .array(
      z.looseObject({
        kind: z.string(),
        what: z.string(),
        level: z.string(),
        link: z.string(),
      }),
    )
    .default([]),
});
