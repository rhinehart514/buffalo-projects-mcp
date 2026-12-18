import { z } from "zod";

/**
 * A Team (docs/product.md, 12/14): a few people running Projects together,
 * from two cofounders to a venture studio or an Organization's program. People
 * join only by an invite they accept or by a join link an owner can turn off.
 * The team's table reads its Projects' measures; nothing here measures people.
 */

export const TEAM_LIMITS = Object.freeze({
  name: 60,
  members: 50,
  projects: 50,
  columns: 20,
  groupings: 20,
  formula: 200,
  text: 280,
  inviteDays: 14,
});

const id = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u);

export const teamRoleSchema = z.enum(["owner", "member"]);
export type TeamRole = z.infer<typeof teamRoleSchema>;

export const teamNameSchema = z.string().trim().min(1).max(TEAM_LIMITS.name);

/**
 * The fields a formula column, a filter or a sort may read: a Project's own
 * measures over the last twelve weeks (`projectRecord/readings.ts`), read
 * only from evidence its connected sources wrote. Never a number someone
 * typed, so a value column is never one of them.
 */
export const TEAM_FORMULA_FIELDS = Object.freeze({
  daysWorked: "Days with progress in the last 28",
  daysThisWeek: "Days with progress in the last 7",
  pace: "Days this week against its usual week (1 is usual); null below 5 active days in 28",
  longestQuiet: "Longest stretch of days without progress in twelve weeks",
  sinceEvidence: "Days since the last progress was read; null when none was",
  quiet: "True after 14 days without progress",
  wentLive:
    "Share of active days something went live; null if nothing ever did",
  liveThisWeek: "Days something went live in the last 7",
  soldThisWeek: "Days something sold in the last 7",
  sessionsThisWeek: "Work sittings in the last 7 days",
  sessionMinutes: "Median sitting this week, in minutes; null with none",
  lateShare: "Share of evidence between 10pm and 6am; null with none",
  eventsThisWeek: "Pieces of evidence in the last 7 days",
  eventsTotal: "Pieces of evidence in twelve weeks",
  sources: "Kinds of connected sources whose evidence counts",
} as const);
export type TeamFormulaField = keyof typeof TEAM_FORMULA_FIELDS;
export const teamFormulaFieldSchema = z.enum(
  Object.keys(TEAM_FORMULA_FIELDS) as [TeamFormulaField, ...TeamFormulaField[]],
);

/** A formula's source text. Whether it parses is checked where it is saved. */
export const teamFormulaSchema = z
  .string()
  .trim()
  .min(1)
  .max(TEAM_LIMITS.formula);

const columnName = z.string().trim().min(1).max(40);

/**
 * A column the team defines. A value column holds what a member or an agent
 * wrote for a Project, shown as theirs and never charted; a formula column
 * computes from the measures above.
 */
export const teamColumnSchema = z.discriminatedUnion("kind", [
  z
    .object({
      id,
      name: columnName,
      kind: z.literal("value"),
      valueType: z.enum(["number", "text", "yes-no"]),
    })
    .strict(),
  z
    .object({
      id,
      name: columnName,
      kind: z.literal("formula"),
      formula: teamFormulaSchema,
    })
    .strict(),
]);
export type TeamColumn = z.infer<typeof teamColumnSchema>;

export const teamColumnInputSchema = z.discriminatedUnion("kind", [
  teamColumnSchema.options[0].omit({ id: true }),
  teamColumnSchema.options[1].omit({ id: true }),
]);
export type TeamColumnInput = z.infer<typeof teamColumnInputSchema>;

/** What a filter, a sort or a group reads: a measure, or a column by id. */
export const teamKeySchema = z.union([
  teamFormulaFieldSchema,
  z.string().regex(/^column:[A-Za-z0-9_-]{1,128}$/u),
  z.literal("name"),
]);
export type TeamKey = z.infer<typeof teamKeySchema>;

/** A named way to look at the table: which rows, in what order, in which groups. */
export const teamGroupingSchema = z
  .object({
    id,
    name: z.string().trim().min(1).max(60),
    /** A formula that must come out true for a row to show; null shows every row. */
    filter: teamFormulaSchema.nullable(),
    sort: z
      .array(
        z
          .object({ key: teamKeySchema, direction: z.enum(["asc", "desc"]) })
          .strict(),
      )
      .max(3),
    groupBy: teamKeySchema.nullable(),
  })
  .strict();
export type TeamGrouping = z.infer<typeof teamGroupingSchema>;

export const teamGroupingInputSchema = teamGroupingSchema
  .omit({ id: true })
  .extend({
    filter: teamFormulaSchema.nullable().default(null),
    sort: teamGroupingSchema.shape.sort.default([]),
    groupBy: teamKeySchema.nullable().default(null),
  });
export type TeamGroupingInput = z.infer<typeof teamGroupingInputSchema>;

/** A value someone wrote in a value column: text, a number, yes or no. */
export const teamCellValueSchema = z.union([
  z.number().finite(),
  z.string().trim().min(1).max(TEAM_LIMITS.text),
  z.boolean(),
]);
export type TeamCellValue = z.infer<typeof teamCellValueSchema>;

/** Who wrote a value: a person, or an agent and the person whose key it is. */
export const teamWriterSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("person"), uid: id }).strict(),
  z
    .object({
      kind: z.literal("agent"),
      uid: id,
      keyId: id,
      label: z.string().trim().min(1).max(60),
    })
    .strict(),
]);
export type TeamWriter = z.infer<typeof teamWriterSchema>;

export const teamValueSchema = z
  .object({
    teamId: id,
    columnId: id,
    projectId: id,
    value: teamCellValueSchema,
    by: teamWriterSchema,
    /** The writer's account, so the value leaves with it. */
    byUid: id,
    at: z.string().datetime(),
  })
  .strict();
export type TeamValue = z.infer<typeof teamValueSchema>;

/** Writing one value; null clears it. */
export const teamValueInputSchema = z
  .object({
    columnId: id,
    projectId: id,
    value: teamCellValueSchema.nullable(),
  })
  .strict();
export type TeamValueInput = z.infer<typeof teamValueInputSchema>;

/**
 * What an agent asks its person to change about a team (12/15): put some of
 * the person's projects in it, add a column, start a team with projects they
 * own, or open a join link they gave it. Each change becomes one approval on
 * a handoff's page (a join, the team's own join page); the change happens
 * only when the person says yes there.
 */
export const teamAskSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("put-in"),
      projectIds: z.array(id).min(1).max(10),
    })
    .strict(),
  z
    .object({ kind: z.literal("column"), column: teamColumnInputSchema })
    .strict(),
  z
    .object({
      kind: z.literal("start"),
      name: teamNameSchema,
      projectIds: z.array(id).min(1).max(10),
    })
    .strict(),
  /**
   * A team owner's agent makes a one-use invite (two weeks) for the person
   * named in `label`; they're on the team only once they accept it.
   */
  z
    .object({
      kind: z.literal("invite"),
      label: z.string().trim().min(1).max(120),
    })
    .strict(),
  /** A join or invite address (`…/projects?join=TOKEN`) or the bare token. */
  z
    .object({
      kind: z.literal("join"),
      link: z.string().trim().min(1).max(500),
    })
    .strict(),
]);
export type TeamAsk = z.infer<typeof teamAskSchema>;
