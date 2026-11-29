import { z } from "zod";

import {
  calendarDaySchema,
  projectReferenceSchema,
  recordIdSchema,
  revisionInputSchema,
} from "./building";

export const MAX_GOALS = 3;
export const MAX_PARTS = 12;
export const MAX_OPEN_MOVES = 20;
export const MAX_GAPS = 6;
export const PRESENCE_TTL_MS = 30 * 60 * 1000;

const text = (max: number) => z.string().trim().min(1).max(max);

/** A target outcome a Project's owners set, with a current number, a target and a date. */
export const projectGoalSchema = z
  .object({
    id: recordIdSchema,
    title: text(120),
    unit: text(40),
    current: z.number().finite().nullable(),
    observedAt: z.string().datetime().nullable(),
    observedBy: z.enum(["owner", "observation"]).nullable(),
    target: z.number().finite(),
    targetDate: calendarDaySchema.nullable(),
  })
  .strict();
export type ProjectGoal = z.infer<typeof projectGoalSchema>;

/** An owner-named area of a Project's work, with a rough progress read and its gaps. */
export const projectPartSchema = z
  .object({
    id: recordIdSchema,
    name: text(80),
    state: text(80).nullable(),
    progress: z.number().int().min(0).max(100).nullable(),
    gaps: z.array(text(240)).max(MAX_GAPS),
    goalIds: z.array(recordIdSchema).max(MAX_GOALS),
  })
  .strict();
export type ProjectPart = z.infer<typeof projectPartSchema>;

export const moveStatusSchema = z.enum(["open", "tasked", "done", "dropped"]);

/** A proposed action on a Project, tied to the Project goals it serves. */
export const nextMoveSchema = z
  .object({
    id: recordIdSchema,
    text: text(200),
    why: text(400).nullable(),
    goalIds: z.array(recordIdSchema).min(1).max(MAX_GOALS),
    proposedBy: recordIdSchema,
    proposedVia: text(40).nullable(),
    status: moveStatusSchema,
    createdAt: z.string().datetime(),
    closedAt: z.string().datetime().nullable(),
  })
  .strict();
export type NextMove = z.infer<typeof nextMoveSchema>;

export const projectModelSchema = z
  .object({
    ownerId: recordIdSchema,
    projectId: recordIdSchema,
    revision: z.number().int().min(0),
    ambition: text(600).nullable(),
    goals: z.array(projectGoalSchema).max(MAX_GOALS),
    parts: z.array(projectPartSchema).max(MAX_PARTS),
    moves: z.array(nextMoveSchema).max(60),
    updatedAt: z.string().datetime().nullable(),
    updatedBy: recordIdSchema.nullable(),
  })
  .strict();
export type ProjectModel = z.infer<typeof projectModelSchema>;

const goalInputSchema = projectGoalSchema
  .omit({ observedAt: true, observedBy: true, current: true })
  .extend({ current: z.number().finite().nullable().optional() });
const partInputSchema = projectPartSchema;
const moveInputSchema = z
  .object({
    id: recordIdSchema,
    text: text(200),
    why: text(400).nullable().optional(),
    goalIds: z.array(recordIdSchema).min(1).max(MAX_GOALS),
    proposedVia: text(40).nullable().optional(),
  })
  .strict();

export const modelChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("setGoal"), goal: goalInputSchema }).strict(),
  z
    .object({
      kind: z.literal("observeGoal"),
      goalId: recordIdSchema,
      value: z.number().finite(),
      observedAt: z.string().datetime().optional(),
      observedBy: z.enum(["owner", "observation"]).default("owner"),
    })
    .strict(),
  z.object({ kind: z.literal("removeGoal"), goalId: recordIdSchema }).strict(),
  z.object({ kind: z.literal("setPart"), part: partInputSchema }).strict(),
  z.object({ kind: z.literal("removePart"), partId: recordIdSchema }).strict(),
  z.object({ kind: z.literal("proposeMove"), move: moveInputSchema }).strict(),
  z
    .object({
      kind: z.literal("closeMove"),
      moveId: recordIdSchema,
      outcome: z.enum(["done", "dropped"]),
    })
    .strict(),
  z
    .object({ kind: z.literal("setAmbition"), text: text(600).nullable() })
    .strict(),
]);
export type ModelChange = z.infer<typeof modelChangeSchema>;
export type ModelChangeInput = z.input<typeof modelChangeSchema>;

export const modelChangeRequestSchema = z
  .object({
    project: projectReferenceSchema,
    expectedRevision: revisionInputSchema,
    changes: z.array(modelChangeSchema).min(1).max(40),
  })
  .strict();

export const agentKindSchema = text(40);

/** One agent session's report of what it is working on. */
export const focusReportSchema = z
  .object({
    sessionId: recordIdSchema,
    agent: agentKindSchema,
    summary: text(200),
    paths: z.array(text(300)).max(20).default([]),
    partId: recordIdSchema.nullable().optional(),
    goalIds: z.array(recordIdSchema).max(MAX_GOALS).default([]),
  })
  .strict();
export type FocusReport = z.infer<typeof focusReportSchema>;

export const presenceSessionSchema = z
  .object({
    sessionId: recordIdSchema,
    builderId: recordIdSchema,
    agent: agentKindSchema,
    summary: text(200),
    paths: z.array(text(300)).max(20),
    partId: recordIdSchema.nullable(),
    goalIds: z.array(recordIdSchema).max(MAX_GOALS),
    startedAt: z.string().datetime(),
    reportedAt: z.string().datetime(),
  })
  .strict();
export type PresenceSession = z.infer<typeof presenceSessionSchema>;

export interface PresenceOverlap {
  readonly sessionIds: readonly [string, string];
  readonly path: string;
}

export interface PresenceView {
  readonly sessions: readonly PresenceSession[];
  readonly overlaps: readonly PresenceOverlap[];
}

export const focusRequestSchema = z
  .object({ project: projectReferenceSchema, focus: focusReportSchema })
  .strict();
