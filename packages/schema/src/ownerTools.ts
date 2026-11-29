import { z } from "zod";
import { recordId } from "./building";
import { modelChangeSchema, MAX_GOALS } from "./projectModel";

const mcpRecordIdSchema = recordId("Use letters, numbers, - or _");
export const mcpProjectReferenceSchema = z
  .object({ ownerId: mcpRecordIdSchema, projectId: mcpRecordIdSchema })
  .strict();

// The published MCP schema predates hosted observedAt and real-date validation.
// Keep that protocol stable while deriving its fields and limits from the owner.
const [
  setGoal,
  observeGoal,
  removeGoal,
  setPart,
  removePart,
  proposeMove,
  closeMove,
  setAmbition,
] = modelChangeSchema.options;
export const projectModelChangeSchema = z.discriminatedUnion("kind", [
  setGoal.extend({
    goal: setGoal.shape.goal.extend({
      id: mcpRecordIdSchema,
      targetDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/u, "Use YYYY-MM-DD")
        .nullable(),
    }),
  }),
  observeGoal.omit({ observedAt: true }).extend({
    goalId: mcpRecordIdSchema,
    observedBy: z.enum(["owner", "observation"]).optional(),
  }),
  removeGoal.extend({ goalId: mcpRecordIdSchema }),
  setPart.extend({
    part: setPart.shape.part.extend({
      id: mcpRecordIdSchema,
      goalIds: z.array(mcpRecordIdSchema).max(MAX_GOALS),
    }),
  }),
  removePart.extend({ partId: mcpRecordIdSchema }),
  proposeMove.extend({
    move: proposeMove.shape.move.extend({
      id: mcpRecordIdSchema,
      goalIds: z.array(mcpRecordIdSchema).min(1).max(MAX_GOALS),
    }),
  }),
  closeMove.extend({ moveId: mcpRecordIdSchema }),
  setAmbition,
]);
