import { z } from "zod";

function dayNumber(day: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) throw new RangeError("Use YYYY-MM-DD");
  const date = new Date(`${day}T00:00:00.000Z`);
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== day
  ) {
    throw new RangeError("Invalid calendar day");
  }
  return date.getTime() / 86_400_000;
}

export function recordId(message?: string) {
  return z
    .string()
    .min(1)
    .max(128)
    .regex(/^[A-Za-z0-9_-]+$/u, message);
}
export const recordIdSchema = recordId();
export const calendarDaySchema = z.string().refine((day) => {
  try {
    dayNumber(day);
    return true;
  } catch {
    return false;
  }
}, "Use a real YYYY-MM-DD calendar date");
export const publicUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .url()
  .refine((value) => {
    const url = new URL(value);
    return (
      ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  }, "Use an HTTP URL without credentials");
export const projectReferenceSchema = z
  .object({
    ownerId: recordIdSchema,
    projectId: recordIdSchema,
  })
  .strict();
export type ProjectReference = z.infer<typeof projectReferenceSchema>;

export const recordFields = {
  id: recordIdSchema,
  ownerId: recordIdSchema,
  revision: z.number().int().min(1),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
};
export interface OwnedRecord {
  readonly id: string;
  readonly ownerId: string;
  readonly revision: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}
export const publicationSchema = z.enum(["draft", "published", "withdrawn"]);
export const revisionInputSchema = z.number().int().min(0);

/** Where a piece of work came from: a write's provenance, which sets its trust. */
export const workEntrySourceSchema = z.enum([
  "github_commit",
  "github_release",
  "github_pr",
  "github_issue",
  "manual",
  "mcp",
  "cli",
  "agent",
  "rss",
  "webhook",
  "calendar",
  "linear",
]);
export type WorkEntrySource = z.infer<typeof workEntrySourceSchema>;
