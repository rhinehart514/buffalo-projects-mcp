import {
  askCommandSchema,
  projectTemplateTypeSchema,
  projectModelChangeSchema,
  mcpProjectReferenceSchema as projectReferenceSchema,
} from "@buffalo/schema";
import { z } from "zod";

const recordIdSchema = projectReferenceSchema.shape.projectId;
const modelText = (max: number) => z.string().trim().min(1).max(max);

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

export const previewWorkEntryInputSchema = z.object({
  markdown: z.string().min(1),
  title: z.string().min(1),
  note: z.string().optional(),
  date: z.string().optional(),
});

// Hosted credentials and origin are server configuration, never model input.
// This prevents a tool call from pairing an ambient session/env bearer with a
// model-selected destination and exfiltrating the credential.
export const hostedReadInputSchema = z.object({});

export const authStatusInputSchema = hostedReadInputSchema.extend({
  verify: z.boolean().optional(),
});

export const getProjectInputSchema = hostedReadInputSchema.extend({
  projectId: z.string().min(1),
});

export const saveWorkInputSchema = hostedReadInputSchema.extend({
  title: z.string().min(1).max(200),
  note: z.string().max(4000).optional(),
  projectId: z.string().min(1).optional(),
  sourceUrl: z.string().url().optional(),
  operationId: z.string().min(1).optional(),
  visibility: z.enum(["private", "public"]).optional(),
});

export const listWorkInputSchema = hostedReadInputSchema.extend({
  projectId: z.string().min(1).optional(),
  source: z.enum(["manual", "github", "mcp", "cli", "agent"]).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

export const workSummaryInputSchema = hostedReadInputSchema.extend({
  projectId: z.string().min(1).optional(),
  days: z.number().int().min(1).max(90).optional(),
});

export const requestVouchInputSchema = hostedReadInputSchema.extend({
  projectId: z.string().min(1).optional(),
  note: z.string().max(200).optional(),
  expiresInDays: z.number().int().min(1).max(90).optional(),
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

export const refreshProjectsInputSchema = findProjectsInputSchema.extend({
  projectId: z.string().min(1).optional(),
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

export const updateProjectInputSchema = hostedReadInputSchema.extend({
  projectId: z.string().min(1),
  description: z.string().max(2000).optional(),
  primarySkills: z.array(z.string().min(1).max(160)).max(12).optional(),
  proofStatements: z.array(z.string().min(1).max(160)).max(12).optional(),
  githubRepoUrl: z.string().url().optional(),
  evidenceUrls: z.array(z.string().url()).optional(),
});

const saveAskCommand = askCommandSchema.options[0];

export const listAsksInputSchema = hostedReadInputSchema.extend({
  projectId: recordIdSchema,
});

/** The words of an ask; with askId it edits that ask, otherwise it makes a new draft. */
export const saveAskInputSchema = hostedReadInputSchema.extend({
  projectId: recordIdSchema,
  askId: recordIdSchema.optional(),
  kind: saveAskCommand.shape.kind,
  title: saveAskCommand.shape.title,
  text: saveAskCommand.shape.text,
  reach: saveAskCommand.shape.reach.optional(),
  expiresOn: saveAskCommand.shape.expiresOn,
});

export const resolveAskInputSchema = hostedReadInputSchema.extend({
  askId: recordIdSchema,
  resolution: z.string().trim().max(1000).optional(),
});

export const withdrawAskInputSchema = hostedReadInputSchema.extend({
  askId: recordIdSchema,
});

export const projectBriefInputSchema = hostedReadInputSchema.extend({
  projectId: recordIdSchema,
  sessionId: recordIdSchema.optional(),
});

export const projectModelReadInputSchema = hostedReadInputSchema.extend({
  projectId: recordIdSchema,
});

export const projectModelChangeInputSchema = hostedReadInputSchema.extend({
  projectId: recordIdSchema,
  changes: z.array(projectModelChangeSchema).min(1).max(40),
});

export const projectFocusInputSchema = hostedReadInputSchema.extend({
  projectId: recordIdSchema,
  sessionId: recordIdSchema,
  agent: modelText(40),
  summary: modelText(200),
  paths: z.array(modelText(300)).max(20).optional(),
  partId: recordIdSchema.optional(),
  goalIds: z.array(recordIdSchema).max(3).optional(),
});

export const agentTaskListInputSchema = hostedReadInputSchema.extend({
  projectId: recordIdSchema,
});

export const agentTaskRequestInputSchema = hostedReadInputSchema.extend({
  projectId: recordIdSchema,
  moveId: recordIdSchema,
  connectionId: recordIdSchema,
  repo: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u, "Use owner/name"),
  note: z.string().trim().max(1000).optional(),
});

export const agentTaskDecideInputSchema = hostedReadInputSchema.extend({
  projectId: recordIdSchema,
  taskId: recordIdSchema,
  decision: z.enum(["start", "cancel", "accept", "reject", "returned"]),
  expectedRevision: z.number().int().min(0).optional(),
  note: z.string().trim().max(500).optional(),
  artifactUrl: z.string().url().optional(),
  summary: z.string().trim().max(2000).optional(),
});
