import { z } from "zod";
import { mcpProjectReferenceSchema as projectReferenceSchema } from "./ownerTools";

// Project model responses. Only the fields the MCP tools act on are pinned;
// everything else passes through to the agent unchanged.
export const mcpProjectContextSchema = z.looseObject({
  reference: projectReferenceSchema,
});

export const mcpProjectBriefResponseSchema = z.looseObject({
  text: z.string(),
  context: mcpProjectContextSchema,
});

export const mcpProjectModelResponseSchema = z.looseObject({
  context: mcpProjectContextSchema,
  model: z.looseObject({ revision: z.number().int().min(0) }),
});

export const mcpProjectFocusResponseSchema = z.looseObject({
  sessions: z.array(z.looseObject({ sessionId: z.string() })),
  overlaps: z.array(
    z.looseObject({ sessionIds: z.array(z.string()), path: z.string() }),
  ),
});

export const mcpAgentTaskSchema = z.looseObject({
  id: z.string(),
  status: z.string(),
  revision: z.number().int().min(0),
});

export const mcpAgentTasksResponseSchema = z.object({
  tasks: z.array(mcpAgentTaskSchema),
});
export const mcpAgentTaskResponseSchema = z.object({
  task: mcpAgentTaskSchema,
});

export const mcpProjectConnectionsResponseSchema = z.object({
  connections: z.array(
    z.looseObject({
      id: z.string(),
      builderId: z.string(),
      runner: z.string(),
      label: z.string(),
      repos: z.array(z.string()),
    }),
  ),
});
