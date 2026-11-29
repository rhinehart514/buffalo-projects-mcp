import { z } from "zod";

export const velocityBuilderSchema = z.object({
  name: z.string().optional(),
  handle: z.string().optional(),
  headline: z.string().optional(),
  profileUrl: z.string().optional(),
  vouchCount: z.number().optional(),
});
export const velocityDataSchema = z.looseObject({
  days: z.number().optional(),
  totalEntries: z.number().optional(),
  activeDays: z.number().optional(),
  byDay: z.record(z.string(), z.number()).optional(),
  latest: z
    .array(
      z.looseObject({
        title: z.unknown().optional(),
        dateKey: z.unknown().optional(),
      }),
    )
    .optional(),
  builder: velocityBuilderSchema.optional(),
});
export type VelocityBuilder = z.infer<typeof velocityBuilderSchema>;
export type VelocityData = z.infer<typeof velocityDataSchema>;
