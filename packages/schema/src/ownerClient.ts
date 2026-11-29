import { z } from "zod";
import { workEntrySchema } from "./workEntry";
import { projectReferenceSchema } from "./building";
import {
  projectGoalSchema,
  nextMoveSchema,
  projectModelSchema,
  presenceSessionSchema,
} from "./projectModel";
import {
  agentTaskSchema,
  agentConnectionRecordSchema,
} from "./agentDelegation";

export const projectContextSchema = z.looseObject({
  reference: projectReferenceSchema,
  title: z.string(),
  access: z.enum(["edit", "read"]),
  ownerIds: z.array(z.string()),
});
export type ProjectContext = z.infer<typeof projectContextSchema>;

export const ownerModelSchema = z.looseObject({
  ...projectModelSchema.pick({ revision: true, ambition: true, parts: true })
    .shape,
  goals: z.array(
    projectGoalSchema
      .pick({
        id: true,
        title: true,
        unit: true,
        current: true,
        target: true,
        targetDate: true,
      })
      .loose(),
  ),
  moves: z.array(
    nextMoveSchema
      .pick({ id: true, text: true, why: true, goalIds: true, status: true })
      .loose(),
  ),
});
export const ownerModelResponseSchema = z.looseObject({
  context: projectContextSchema,
  model: ownerModelSchema,
});
export const ownerPresenceSchema = z.looseObject({
  sessions: z.array(
    presenceSessionSchema
      .pick({
        sessionId: true,
        builderId: true,
        agent: true,
        summary: true,
        paths: true,
      })
      .loose(),
  ),
  overlaps: z.array(
    z.looseObject({
      sessionIds: z.tuple([z.string(), z.string()]),
      path: z.string(),
    }),
  ),
});
export const ownerTaskSchema = agentTaskSchema
  .pick({
    id: true,
    moveId: true,
    moveText: true,
    status: true,
    connectionOwnerId: true,
    requestedBy: true,
    repo: true,
    externalUrl: true,
    artifactUrl: true,
    revision: true,
  })
  .extend({ runner: z.string() })
  .loose();
export const ownerTasksResponseSchema = z.looseObject({
  tasks: z.array(ownerTaskSchema),
});
export const ownerTaskResponseSchema = z.looseObject({ task: ownerTaskSchema });
export const ownerConnectionSchema = agentConnectionRecordSchema
  .pick({ id: true, builderId: true, label: true, repos: true })
  .extend({ runner: z.string() })
  .loose();
export const ownerConnectionsResponseSchema = z.looseObject({
  connections: z.array(ownerConnectionSchema),
  claudeRoutinePrompt: z.string().optional(),
});
export const ownerConnectionResponseSchema = z.looseObject({
  connection: ownerConnectionSchema,
});
export const ownerBriefResponseSchema = z.looseObject({
  context: projectContextSchema,
  model: ownerModelSchema.nullable(),
  presence: ownerPresenceSchema,
  tasks: z.array(ownerTaskSchema),
  names: z.record(z.string(), z.string()),
  text: z.string(),
});
export type OwnerModel = z.infer<typeof ownerModelSchema>;
export type OwnerModelResponse = z.infer<typeof ownerModelResponseSchema>;
export type OwnerPresence = z.infer<typeof ownerPresenceSchema>;
export type OwnerTask = z.infer<typeof ownerTaskSchema>;
export type OwnerConnection = z.infer<typeof ownerConnectionSchema>;

export type JsonParser<T> = Pick<z.ZodType<T>, "parse">;

export const ownerWorkEntrySchema = workEntrySchema
  .pick({ id: true, title: true, annotation: true, projectId: true })
  .partial()
  .extend({
    source: z.string().optional(),
    occurredAt: z.string().optional(),
    createdAt: z.string().optional(),
  })
  .loose();
export const ownerWorkEntriesResponseSchema = z.looseObject({
  entries: z.array(ownerWorkEntrySchema),
});
export type OwnerWorkEntry = z.infer<typeof ownerWorkEntrySchema>;
