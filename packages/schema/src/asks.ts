import { z } from "zod";

import {
  calendarDaySchema,
  projectReferenceSchema,
  publicationSchema,
  recordFields,
  recordIdSchema,
  revisionInputSchema,
} from "./building";

/** The most asks a Project can have open at once, drafts included. */
export const MAX_OPEN_ASKS = 3;

/** An ask is the owner's own words, kept as its own record and approved on its own. */
export const askRecordSchema = z
  .object({
    ...recordFields,
    project: projectReferenceSchema,
    kind: z.enum(["need", "offer"]),
    title: z.string().trim().min(1).max(160),
    text: z.string().trim().min(1).max(2000),
    /** Who the owner hopes to reach, in their words. */
    reach: z.string().trim().min(1).max(200).nullable(),
    expiresOn: calendarDaySchema,
    publication: publicationSchema,
    lifecycle: z.enum(["open", "resolved"]),
    resolution: z.string().max(1000).nullable(),
    sourceFingerprint: z.string(),
    approvedAt: z.string().datetime().nullable(),
    /**
     * Where a draft came from, when the owner's own file named it (a
     * project.md heading). A push matches on it, so a draft the owner edited
     * on the site is not drafted a second time.
     */
    source: z.string().min(1).max(240).nullable().optional(),
  })
  .strict();
export type ProjectAsk = z.infer<typeof askRecordSchema>;

export const askCommandSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("save"),
      id: recordIdSchema,
      expectedRevision: revisionInputSchema,
      /** One of the signed-in builder's own Projects. */
      projectId: recordIdSchema,
      kind: askRecordSchema.shape.kind,
      title: askRecordSchema.shape.title,
      text: askRecordSchema.shape.text,
      reach: askRecordSchema.shape.reach,
      expiresOn: calendarDaySchema,
      source: askRecordSchema.shape.source,
    })
    .strict(),
  z
    .object({
      action: z.literal("publish"),
      id: recordIdSchema,
      expectedRevision: revisionInputSchema,
      approveExactContent: z.literal(true),
    })
    .strict(),
  z
    .object({
      action: z.literal("resolve"),
      id: recordIdSchema,
      expectedRevision: revisionInputSchema,
      resolution: z.string().trim().max(1000),
    })
    .strict(),
  z
    .object({
      action: z.literal("withdraw"),
      id: recordIdSchema,
      expectedRevision: revisionInputSchema,
    })
    .strict(),
]);
export type AskCommand = z.infer<typeof askCommandSchema>;

/** What the project.md route says of the asks a pushed file named. */
export const projectFileAsksNoteSchema = z
  .object({ drafted: z.number().int().min(0), skipped: z.array(z.string()) })
  .strict();
