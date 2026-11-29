import { z } from "zod";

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

export const workEntryVisibilitySchema = z.enum(["public", "private"]);

export const workEntryExtractionConfidenceSchema = z.enum([
  "high",
  "medium",
  "low",
]);

// Optional narrative distinguishes a milestone-grade update from a bare log line.
export const workEntryNarrativeSchema = z.object({
  shipped: z.string(),
  learned: z.string(),
  next: z.string(),
});

export const workEntryMetricSchema = z.object({
  label: z.string().min(1),
  value: z.number(),
  unit: z.enum(["usd", "count", "percent"]),
});

export const workEntryGithubDataSchema = z.object({
  sha: z.string().optional(),
  repoName: z.string(),
  repoUrl: z.string(),
  message: z.string().optional(),
  releaseTag: z.string().optional(),
  releaseName: z.string().optional(),
});

// Narrative, metric and evidence stay optional so plain log entries remain valid.
export const workEntrySchema = z.object({
  id: z.string().min(1),
  builderId: z.string().min(1),
  projectId: z.string().optional(),
  // Read compatibility for WorkEntries written by the retired raw-event
  // pipeline. New writers use source/sourceRef directly.
  rawEventIds: z.array(z.string()).optional(),
  extractionConfidence: workEntryExtractionConfidenceSchema.optional(),
  source: workEntrySourceSchema,
  githubData: workEntryGithubDataSchema.optional(),
  annotation: z.string().optional(),
  title: z.string(),
  visibility: workEntryVisibilitySchema,
  dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  narrative: workEntryNarrativeSchema.optional(),
  metric: workEntryMetricSchema.optional(),
  evidenceLinks: z.array(z.string()).optional(),
  photoUrls: z.array(z.string()).optional(),
  sourceRef: z.string().optional(),
  agentDrafted: z.boolean().optional(),
  editDiffPct: z.number().optional(),
  occurredAt: z.coerce.date(),
  createdAt: z.coerce.date(),
});

export type WorkEntrySource = z.infer<typeof workEntrySourceSchema>;
export type WorkEntryExtractionConfidence = z.infer<
  typeof workEntryExtractionConfidenceSchema
>;
export type WorkEntryVisibility = z.infer<typeof workEntryVisibilitySchema>;
export type WorkEntryNarrative = z.infer<typeof workEntryNarrativeSchema>;
export type WorkEntryMetric = z.infer<typeof workEntryMetricSchema>;
export type WorkEntryGithubData = z.infer<typeof workEntryGithubDataSchema>;
export type WorkEntry = z.infer<typeof workEntrySchema>;
