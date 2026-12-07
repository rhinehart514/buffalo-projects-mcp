import { z } from "zod";

import { actorSchema, assigneeSchema, RECORD_LIMITS } from "./projectRecord";

/**
 * A pipeline: one piece of work passed along a chain of hands. Each hop names
 * who does it (any person on the project, or one of their agents) and what it
 * must leave behind to count as done. When a hop's task closes done and its
 * expectation is met, the record hands the next hop a task carrying the
 * result. When it isn't met, the chain waits for a person.
 */

const id = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u);
const iso = z.string().datetime();

export const RECORD_PIPELINE_LIMITS = Object.freeze({ hops: 8 });

/** What a hop leaves behind: any result it recorded, or a named check passing. */
export const pipelineExpectSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("result") }).strict(),
  z
    .object({
      kind: z.literal("check"),
      name: z.string().trim().min(1).max(60),
    })
    .strict(),
]);
export type PipelineExpect = z.infer<typeof pipelineExpectSchema>;

export const pipelineHopSchema = z
  .object({
    to: assigneeSchema,
    expects: pipelineExpectSchema.default({ kind: "result" }),
  })
  .strict();
export type PipelineHop = z.infer<typeof pipelineHopSchema>;

/**
 * Start one: a new piece of work (title, body), or an open item already on
 * the project (loopId), which becomes the first hop's.
 */
export const pipelineStartSchema = z
  .object({
    title: z.string().trim().min(1).max(RECORD_LIMITS.title).optional(),
    body: z.string().trim().max(RECORD_LIMITS.body).optional(),
    loopId: id.optional(),
    hops: z.array(pipelineHopSchema).min(2).max(RECORD_PIPELINE_LIMITS.hops),
    /** The caller's own id; starting it again returns the first. */
    clientId: z.string().trim().min(1).max(RECORD_LIMITS.clientId).optional(),
  })
  .strict()
  .refine((input) => Boolean(input.title) !== Boolean(input.loopId), {
    message: "Give a title for new work, or the loopId of an open item",
  });
export type PipelineStart = z.infer<typeof pipelineStartSchema>;

/** A person moves a waiting chain on anyway, or stops it. */
export const pipelineActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("advance") }).strict(),
  z.object({ action: z.literal("stop") }).strict(),
]);
export type PipelineAction = z.infer<typeof pipelineActionSchema>;

export const pipelineStateSchema = z.enum([
  "running",
  "waiting",
  "done",
  "stopped",
]);
export type PipelineState = z.infer<typeof pipelineStateSchema>;

export const pipelineStepSchema = z
  .object({
    loopId: id.nullable(),
    startedAt: iso.nullable(),
    finishedAt: iso.nullable(),
    outcome: z.enum(["done", "dropped", "skipped"]).nullable(),
    /** What the hop left behind, carried to the next one. */
    result: z.string().max(RECORD_LIMITS.body).nullable(),
  })
  .strict();
export type PipelineStep = z.infer<typeof pipelineStepSchema>;

export const recordPipelineSchema = z
  .object({
    id,
    projectId: id,
    title: z.string().min(1).max(RECORD_LIMITS.title),
    hops: z.array(pipelineHopSchema).min(2).max(RECORD_PIPELINE_LIMITS.hops),
    steps: z.array(pipelineStepSchema),
    /** The hop now working, or the one that finished last. */
    current: z.number().int().min(0),
    state: pipelineStateSchema,
    /** Why it waits for a person, when it does. */
    waitingFor: z.string().max(RECORD_LIMITS.title).nullable(),
    /** Every hop's item, for finding the chain from a closed one. */
    loopIds: z.array(id),
    startedBy: actorSchema,
    /** The person the chain works for: the starter, or the starter's holder. */
    startedFor: id,
    createdAt: iso,
    updatedAt: iso,
  })
  .strict();
export type RecordPipeline = z.infer<typeof recordPipelineSchema>;
