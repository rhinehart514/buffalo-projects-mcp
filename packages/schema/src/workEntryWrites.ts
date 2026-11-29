import { z } from "zod";
import {
  workEntryExtractionConfidenceSchema,
  workEntrySourceSchema,
  workEntryVisibilitySchema,
} from "./workEntry";

const boundedRequiredString = (max: number) =>
  z.string().trim().min(1).max(max);
const boundedOptionalString = (max: number) => z.string().max(max);
export const workEntryEntityIdSchema = boundedRequiredString(256);
export const workEntrySourceRefSchema = boundedRequiredString(500);
const validDateSchema = z
  .date()
  .refine((value) => Number.isFinite(value.getTime()), "Invalid date");
const httpUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .url()
  .refine(
    (value) => value.startsWith("http://") || value.startsWith("https://"),
    "URL must use http or https",
  );
const urlListSchema = z.array(httpUrlSchema).max(12);
const narrativeSchema = z
  .object({
    shipped: boundedOptionalString(4000),
    learned: boundedOptionalString(4000),
    next: boundedOptionalString(4000),
  })
  .strict();
const metricSchema = z
  .object({
    label: boundedRequiredString(120),
    value: z.number().finite(),
    unit: z.enum(["usd", "count", "percent"]),
  })
  .strict();
const githubDataSchema = z
  .object({
    sha: boundedRequiredString(128).optional(),
    repoName: boundedRequiredString(256),
    repoUrl: httpUrlSchema,
    message: boundedOptionalString(4000).optional(),
    releaseTag: boundedRequiredString(256).optional(),
    releaseName: boundedOptionalString(500).optional(),
  })
  .strict();

const workEntryCreateFields = {
  projectId: workEntryEntityIdSchema.optional(),
  extractionConfidence: workEntryExtractionConfidenceSchema.optional(),
  source: workEntrySourceSchema,
  githubData: githubDataSchema.optional(),
  annotation: boundedOptionalString(4000).optional(),
  title: boundedRequiredString(200),
  visibility: workEntryVisibilitySchema,
  narrative: narrativeSchema.optional(),
  metric: metricSchema.optional(),
  evidenceLinks: urlListSchema.optional(),
  photoUrls: urlListSchema.optional(),
  sourceRef: workEntrySourceRefSchema.optional(),
  agentDrafted: z.boolean().optional(),
  editDiffPct: z.number().finite().optional(),
  occurredAt: validDateSchema.optional(),
} as const;

/** Strict storage-boundary contract for deterministic integration writes. */
export const workEntryIdempotentWriteSchema = z
  .object({
    ...workEntryCreateFields,
    source: workEntrySourceSchema,
    visibility: workEntryVisibilitySchema,
  })
  .strict();

/** Strict storage-boundary contract for manual and attributed integration writes. */
export const manualWorkEntryWriteSchema = z
  .object({
    ...workEntryCreateFields,
    source: workEntrySourceSchema.optional(),
    visibility: workEntryVisibilitySchema.optional(),
  })
  .strict();

/** Strict storage-boundary contract for owner-editable WorkEntry fields. */
export const workEntryUpdateWriteSchema = z
  .object({
    title: boundedRequiredString(200).optional(),
    annotation: boundedOptionalString(4000).optional(),
    visibility: workEntryVisibilitySchema.optional(),
    projectId: workEntryEntityIdSchema.nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one update field is required",
  });

/** Raw HTTP shape. Authentication determines the persisted source. */
export const manualWorkEntryRequestSchema = z
  .object({
    title: boundedRequiredString(200),
    projectId: workEntryEntityIdSchema.optional(),
    annotation: boundedOptionalString(4000).optional(),
    source: boundedRequiredString(64).optional(),
    visibility: z.enum(["public", "private"]).optional(),
    operationId: workEntrySourceRefSchema.optional(),
    sourceUrl: httpUrlSchema.optional(),
    narrative: z
      .object({
        shipped: boundedOptionalString(4000).optional(),
        learned: boundedOptionalString(4000).optional(),
        next: boundedOptionalString(4000).optional(),
      })
      .strict()
      .optional(),
    metric: metricSchema.optional(),
    evidenceLinks: urlListSchema.optional(),
    photoUrls: urlListSchema.optional(),
  })
  .strict();

/** Raw HTTP update shape, including the legacy empty-string unlink command. */
export const workEntryUpdateRequestSchema = z
  .object({
    title: boundedRequiredString(200).optional(),
    annotation: boundedOptionalString(4000).optional(),
    visibility: z.enum(["public", "private"]).optional(),
    projectId: z
      .union([workEntryEntityIdSchema, z.literal(""), z.null()])
      .optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one update field is required",
  });
