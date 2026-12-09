import { projectTemplateTypeSchema } from "@buffalo/schema";
import { z } from "zod";

export const templateTypeSchema = projectTemplateTypeSchema;

export const inlineProjectInputSchema = z.object({
  project: z.record(z.string(), z.unknown()).optional(),
  markdown: z.string().optional(),
});

export const draftProjectInputSchema = z.object({
  description: z.string().min(1),
  templateType: templateTypeSchema.optional(),
  context: z.string().optional(),
  builderId: z.string().optional(),
});

export const suggestEvidenceInputSchema = inlineProjectInputSchema.extend({
  context: z.string().optional(),
});

// Hosted credentials and origin are server configuration, never model input.
// This prevents a tool call from pairing an ambient session/env bearer with a
// model-selected destination and exfiltrating the credential.
export const hostedReadInputSchema = z.object({});

export const authStatusInputSchema = hostedReadInputSchema.extend({
  verify: z.boolean().optional(),
});

export const getProjectInputSchema = hostedReadInputSchema.extend({
  projectId: z
    .string()
    .min(1)
    .describe("The project's id, from buffalo.list_projects."),
});

export const scanRepoInputSchema = hostedReadInputSchema.extend({
  cwd: z.string().optional(),
  sinceDays: z.number().int().positive().optional(),
  maxCandidates: z.number().int().positive().optional(),
  ignoreKeys: z.array(z.string()).optional(),
});

export const findProjectsInputSchema = hostedReadInputSchema.extend({
  roots: z.array(z.string().min(1)).min(1).max(12).optional(),
  sinceDays: z.number().int().positive().optional(),
  maxCandidatesPerRoot: z.number().int().positive().optional(),
  maxCandidates: z.number().int().positive().max(100).optional(),
  ignoreKeys: z.array(z.string()).optional(),
});

export const previewProjectWritesInputSchema = z.object({
  projects: z
    .array(
      z.object({
        title: z.string().min(1).max(500),
        description: z.string().max(2000).optional(),
        primarySkills: z.array(z.string()).optional(),
        githubRepoUrl: z.string().url().optional(),
        evidenceUrls: z.array(z.string().url()).optional(),
        sourceKey: z.string().optional(),
      }),
    )
    .min(1)
    .max(25),
});

export const ignoreProjectsInputSchema = hostedReadInputSchema.extend({
  keys: z.array(z.string().min(1)).min(1).max(100),
});

export const buildResumeBriefInputSchema = findProjectsInputSchema.extend({
  audience: z
    .enum(["recruiter", "mentor", "investor", "technical-reviewer", "general"])
    .optional(),
});

export const buildEvidenceGraphInputSchema = findProjectsInputSchema.extend({
  includeResumeBrief: z.boolean().optional(),
});

export const addProjectsInputSchema = hostedReadInputSchema.extend({
  projects: previewProjectWritesInputSchema.shape.projects,
});
