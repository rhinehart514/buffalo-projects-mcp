import { z } from "zod";

import {
  projectReferenceSchema,
  publicUrlSchema,
  recordIdSchema,
  revisionInputSchema,
} from "./building";

export const runnerKindSchema = z.enum([
  "claude-routine",
  "cursor-cloud",
  "fake",
]);
export type RunnerKind = z.infer<typeof runnerKindSchema>;

/** "owner/name" on GitHub. */
export const repoSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u, "Use owner/name");

/** Secret material per runner. Stored only encrypted. */
export const runnerCredentialSchema = z.discriminatedUnion("runner", [
  z
    .object({
      runner: z.literal("claude-routine"),
      routineId: z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9_-]{4,128}$/u),
      token: z.string().trim().min(10).max(500),
    })
    .strict(),
  z
    .object({
      runner: z.literal("cursor-cloud"),
      apiKey: z.string().trim().min(10).max(500),
    })
    .strict(),
  z.object({ runner: z.literal("fake") }).strict(),
]);
export type RunnerCredential = z.infer<typeof runnerCredentialSchema>;

export const agentConnectionRecordSchema = z
  .object({
    id: recordIdSchema,
    builderId: recordIdSchema,
    runner: runnerKindSchema,
    label: z.string().trim().min(1).max(80),
    repos: z.array(repoSchema).min(1).max(20),
    encryptedCredential: z.string().min(1),
    createdAt: z.string().datetime(),
    revokedAt: z.string().datetime().nullable(),
  })
  .strict();
export type AgentConnectionRecord = z.infer<typeof agentConnectionRecordSchema>;

export interface AgentConnectionSummary {
  readonly id: string;
  readonly builderId: string;
  readonly runner: RunnerKind;
  readonly label: string;
  readonly repos: readonly string[];
  readonly createdAt: string;
}

export const connectAgentRequestSchema = z
  .object({
    label: z.string().trim().min(1).max(80),
    repos: z.array(repoSchema).min(1).max(20),
    credential: runnerCredentialSchema,
  })
  .strict();

export const agentTaskStatusSchema = z.enum([
  "proposed",
  "started",
  "returned",
  "accepted",
  "rejected",
  "failed",
  "cancelled",
]);
export type AgentTaskStatus = z.infer<typeof agentTaskStatusSchema>;

const historyEntrySchema = z
  .object({
    at: z.string().datetime(),
    by: z.string().min(1).max(128),
    status: agentTaskStatusSchema,
    note: z.string().max(500).nullable(),
  })
  .strict();

/** One next move sent to one agent through one agent connection. */
export const agentTaskSchema = z
  .object({
    id: recordIdSchema,
    ownerId: recordIdSchema,
    projectId: recordIdSchema,
    moveId: recordIdSchema,
    moveText: z.string().min(1).max(200),
    goalIds: z.array(recordIdSchema).min(1).max(3),
    repo: repoSchema,
    note: z.string().max(1000).nullable(),
    requestedBy: recordIdSchema,
    connectionId: recordIdSchema,
    connectionOwnerId: recordIdSchema,
    runner: runnerKindSchema,
    status: agentTaskStatusSchema,
    externalId: z.string().max(200).nullable(),
    externalUrl: z.string().max(2048).nullable(),
    artifactUrl: z.string().max(2048).nullable(),
    summary: z.string().max(2000).nullable(),
    reviewDraftId: z.string().max(200).nullable(),
    revision: z.number().int().min(1),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    history: z.array(historyEntrySchema).max(50),
  })
  .strict();
export type AgentTask = z.infer<typeof agentTaskSchema>;

export const requestAgentTaskSchema = z
  .object({
    project: projectReferenceSchema,
    moveId: recordIdSchema,
    connectionOwnerId: recordIdSchema,
    connectionId: recordIdSchema,
    repo: repoSchema,
    note: z.string().trim().max(1000).optional(),
  })
  .strict();
export type RequestAgentTask = z.infer<typeof requestAgentTaskSchema>;

export const decideAgentTaskSchema = z.discriminatedUnion("decision", [
  z
    .object({
      project: projectReferenceSchema,
      taskId: recordIdSchema,
      expectedRevision: revisionInputSchema,
      decision: z.enum(["start", "cancel", "accept", "reject"]),
      note: z.string().trim().max(500).optional(),
    })
    .strict(),
  z
    .object({
      project: projectReferenceSchema,
      taskId: recordIdSchema,
      expectedRevision: revisionInputSchema,
      decision: z.literal("returned"),
      artifactUrl: publicUrlSchema,
      summary: z.string().trim().max(2000).optional(),
    })
    .strict(),
]);
export type DecideAgentTask = z.infer<typeof decideAgentTaskSchema>;
