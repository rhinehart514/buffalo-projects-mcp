import { z } from "zod";

export const FACT_ORIGINS = ["source-field", "description"] as const;
export const PAY_PERIODS = ["hour", "day", "week", "month", "year"] as const;
export const JobPaySchema = z
  .strictObject({
    min: z.number().nonnegative().nullable(),
    max: z.number().nonnegative().nullable(),
    period: z.enum(PAY_PERIODS),
    currency: z.string().length(3),
  })
  .refine(
    (pay) =>
      (pay.min !== null || pay.max !== null) &&
      (pay.min === null || pay.max === null || pay.min <= pay.max),
    { message: "pay needs a minimum or maximum, and min <= max" },
  );
export type JobPay = z.infer<typeof JobPaySchema>;
