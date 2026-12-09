import { z } from "zod";

export * from "./cohortInterest";
export * from "./organization";

const httpUrlSchema = z
  .string()
  .trim()
  .url()
  .refine((value) => /^https?:\/\//i.test(value), {
    message: "URL must use http or https",
  });

export const projectCategorySchema = z.enum([
  "software",
  "startup",
  "design",
  "research",
  "ai-workflow",
  "business",
  "community",
  "indie",
  "open-source",
  "creative",
  "small-business",
  "food-bev",
  "retail",
  "services",
  "nonprofit",
  "other",
]);

export const projectPrivacySchema = z.enum([
  "private",
  "link",
  "public",
  "encrypted",
]);

export const projectRoleSchema = z.enum([
  "lead",
  "developer",
  "designer",
  "business",
  "other",
]);

export const projectTemplateTypeSchema = z.enum([
  "engineering",
  "lab",
  "business-case",
  "creative",
  "community",
  "hackathon",
  "generic",
]);

export const projectCurationSchema = z.enum([
  "featured",
  "foreground",
  "quiet",
]);

export const projectUrlStatusSchema = z.enum(["live", "down", "unknown"]);

export const projectCollaboratorSchema = z.object({
  builderId: z.string().min(1),
  role: projectRoleSchema,
  joinedAt: z.coerce.date(),
  invitedBy: z.string().min(1),
});

export const projectPageConfigSchema = z.object({
  showMetrics: z.boolean(),
  showActivity: z.boolean(),
  showCanvas: z.boolean(),
  featuredMilestoneIds: z.array(z.string()),
});

export const skillEvidenceSchema = z.object({
  skill: z.string().min(1),
  evidence: z.string().min(1),
  source: z
    .enum(["manual", "github", "milestone", "vouch", "metric"])
    .optional(),
});

export const projectEvidenceSchema = z.object({
  id: z.string().min(1).optional(),
  type: z
    .enum([
      "screenshot",
      "repo",
      "demo",
      "loom",
      "pdf",
      "doc",
      "metric",
      "link",
      "file",
    ])
    .default("link"),
  source: z.string().min(1),
  caption: z.string().optional(),
  milestoneId: z.string().optional(),
  createdAt: z.coerce.date().optional(),
});

export const projectMilestoneSchema = z.object({
  id: z.string().min(1).optional(),
  title: z.string().min(1),
  note: z.string().optional(),
  date: z.string().min(1),
});

export const evidenceBindingsSchema = z
  .object({
    githubRepo: z.string().optional(),
    customUrls: z.array(httpUrlSchema).optional(),
  })
  .strict();

function optionalFromNull<T extends z.ZodType>(schema: T) {
  return z.preprocess(
    (value) => (value === null ? undefined : value),
    schema.optional(),
  );
}

export const projectSchema = z.object({
  id: z.string().min(1),
  builderId: z.string().min(1),
  slug: optionalFromNull(z.string()),
  title: z.string().min(1),
  description: z.preprocess(
    (value) => (value === null ? undefined : value),
    z.string().default(""),
  ),
  templateType: optionalFromNull(projectTemplateTypeSchema),
  privacy: z.preprocess(
    (value) => (value === null ? undefined : value),
    projectPrivacySchema.default("private"),
  ),
  builderRole: optionalFromNull(z.string()),
  category: optionalFromNull(projectCategorySchema),
  primarySkills: optionalFromNull(z.array(z.string().min(1))),
  proofStatements: optionalFromNull(z.array(z.string().min(1))),
  skillEvidence: optionalFromNull(z.array(skillEvidenceSchema)),
  projectUrl: optionalFromNull(httpUrlSchema),
  githubRepoUrl: optionalFromNull(httpUrlSchema),
  projectUrlStatus: optionalFromNull(projectUrlStatusSchema),
  coverImageUrl: optionalFromNull(httpUrlSchema),
  metricLabel: optionalFromNull(z.string()),
  metricValue: optionalFromNull(z.string()),
  order: z.preprocess(
    (value) => (value === null ? undefined : value),
    z.number().nonnegative().default(0),
  ),
  evidence: optionalFromNull(z.array(projectEvidenceSchema)),
  milestones: optionalFromNull(z.array(projectMilestoneSchema)),
  evidenceBindings: optionalFromNull(evidenceBindingsSchema),
  pageConfig: optionalFromNull(projectPageConfigSchema),
  // Ownership: builderId is the storage home; coOwnerIds are equal co-owners.
  collaborators: optionalFromNull(z.array(projectCollaboratorSchema)),
  collaboratorIds: optionalFromNull(z.array(z.string())),
  coOwnerIds: optionalFromNull(z.array(z.string())),
  ownerContributions: optionalFromNull(z.record(z.string(), z.string())),
  ownerPageHidden: optionalFromNull(z.array(z.string())),
  ownerPageVisible: optionalFromNull(z.array(z.string())),
  // Curation controls placement and order independently of privacy.
  curation: optionalFromNull(projectCurationSchema),
  createdAt: z.coerce.date(),
  lastActiveAt: z.coerce.date(),
});

const trimmedString = (maximum: number) =>
  z.string().trim().min(1).max(maximum);
const optionalTrimmedString = (maximum: number) =>
  z.string().trim().max(maximum).optional();

/**
 * A Project's Stage is read from its Grid evidence, never typed. Older
 * clients still send a stage; it is accepted and dropped so they keep working.
 */
const retiredStageInputSchema = z
  .unknown()
  .optional()
  .transform(() => undefined);

export const projectCreateInputSchema = z
  .object({
    title: trimmedString(500),
    description: optionalTrimmedString(2000),
    privacy: projectPrivacySchema.default("private"),
    slug: optionalTrimmedString(500),
    stage: retiredStageInputSchema,
    builderRole: optionalTrimmedString(500),
    category: projectCategorySchema.optional(),
    primarySkills: z.array(trimmedString(80)).max(8).optional(),
    proofStatements: z.array(trimmedString(240)).max(4).optional(),
    projectUrl: httpUrlSchema.optional(),
    githubRepoUrl: httpUrlSchema.optional(),
    coverImageUrl: httpUrlSchema.optional(),
    evidenceBindings: z
      .object({ customUrls: z.array(z.unknown()).optional() })
      .strict()
      .optional(),
    curation: projectCurationSchema.optional(),
    order: z.number().nonnegative().optional(),
  })
  .strict();

export const projectUpdateInputSchema = z
  .object({
    slug: z.string().trim().max(500).optional(),
    title: trimmedString(500).optional(),
    description: z.string().trim().max(2000).optional(),
    privacy: projectPrivacySchema.optional(),
    stage: retiredStageInputSchema,
    builderRole: z.string().trim().max(500).optional(),
    category: projectCategorySchema.optional(),
    primarySkills: z.array(trimmedString(160)).max(12).optional(),
    proofStatements: z.array(trimmedString(160)).max(12).optional(),
    skillEvidence: z.array(skillEvidenceSchema).max(20).optional(),
    projectUrl: httpUrlSchema.optional(),
    githubRepoUrl: httpUrlSchema.optional(),
    coverImageUrl: httpUrlSchema.optional(),
    metricLabel: z.string().trim().max(500).optional(),
    metricValue: z.string().trim().max(500).optional(),
    order: z.number().nonnegative().optional(),
    curation: projectCurationSchema.optional(),
    evidenceBindings: evidenceBindingsSchema.optional(),
  })
  .strict();

export const projectResponseSchema = z.object({ project: projectSchema });
export const projectsResponseSchema = z.object({
  projects: z.array(projectSchema),
});

export const projectJsonSchema = z.toJSONSchema(projectSchema, {
  target: "draft-7",
  unrepresentable: "any",
});

export function isString(value: unknown): value is string {
  return typeof value === "string";
}

export type ProjectCategory = z.infer<typeof projectCategorySchema>;
export type ProjectPrivacy = z.infer<typeof projectPrivacySchema>;
export type ProjectRole = z.infer<typeof projectRoleSchema>;
export type ProjectTemplateType = z.infer<typeof projectTemplateTypeSchema>;
export type ProjectCuration = z.infer<typeof projectCurationSchema>;
export type ProjectUrlStatus = z.infer<typeof projectUrlStatusSchema>;
export type ProjectCollaborator = z.infer<typeof projectCollaboratorSchema>;
export type ProjectPageConfig = z.infer<typeof projectPageConfigSchema>;
export type SkillEvidence = z.infer<typeof skillEvidenceSchema>;
export type ProjectEvidence = z.infer<typeof projectEvidenceSchema>;
export type ProjectMilestone = z.infer<typeof projectMilestoneSchema>;
export type EvidenceBindings = z.infer<typeof evidenceBindingsSchema>;
export type Project = z.infer<typeof projectSchema>;

export * from "./building";
export * from "./projectModel";
export * from "./agentDelegation";

export * from "./ownerClient";

export * from "./ownerTools";

export * from "./projectText";

export * from "./workEntryWrites";

export * from "./workEntry";

export * from "./velocity";

export * from "./connections";
export * from "./projectImport";
export * from "./agentSkills";

export * from "./jobPay";

export * from "./mcpResponses";

export * from "./discoverySearch";

export * from "./projectRecord";
export * from "./recordBriefText";
export * from "./recordPipelines";
export * from "./recordRecipes";
export * from "./recordSignals";
export * from "./recordCompany";
export * from "./recordChanges";
export * from "./recordOutcomes";
