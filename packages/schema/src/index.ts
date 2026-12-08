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

// Vouches start pending with only a token and builder. Voucher-supplied fields
// stay null until redemption; submitted statements must be non-empty.
export const vouchSchema = z.object({
  id: z.string().min(1),
  builderId: z.string().min(1),
  /** Optional project this vouch is specifically for. */
  projectId: z.string().optional(),
  /** Opaque redemption token; the voucher fills the vouch via this. */
  token: z.string().min(1),
  // Voucher-supplied fields: null while pending, non-empty once redeemed.
  authorName: z.string().min(1).nullable(),
  authorRole: z.string().min(1).nullable(),
  text: z.string().min(1).nullable(),
  /** How the voucher knows the builder (Classmate, Mentor, Client, …). */
  relationship: z.string().min(1).nullable().optional(),
  /** What the builder actually contributed or built (≤ 200 chars). */
  contribution: z.string().min(1).nullable().optional(),
  /** Why it mattered / what changed because of their work (≤ 300 chars). */
  outcome: z.string().min(1).nullable().optional(),
  createdAt: z.coerce.date(),
  /** Set once the vouch is redeemed; null while pending. */
  completedAt: z.coerce.date().nullable(),
  /** Owners may hide an attestation from their public profile. */
  visible: z.boolean().optional(),
  /**
   * Who hid it. Only the owner can show what the owner hid; a vouch hidden
   * without this field was hidden by moderation.
   */
  hiddenBy: z.enum(["owner", "moderation"]).optional(),
});

export const VOUCH_SUBMISSION_LIMITS = {
  authorName: 100,
  authorRole: 100,
  relationship: 100,
  contribution: 200,
  outcome: 300,
  text: 600,
} as const;

export function isString(value: unknown): value is string {
  return typeof value === "string";
}

interface VouchSubmissionOutput {
  authorName: string;
  authorRole: string | null;
  relationship: string;
  contribution: string;
  outcome?: string;
  text: string;
}

function optionalBlankTrimmedString(max: number) {
  return z.preprocess(
    (value) =>
      value === null || (isString(value) && value.trim().length === 0)
        ? undefined
        : value,
    z.string().trim().min(1).max(max).optional(),
  );
}

/** The one bounded witness-submission shape accepted by public and service writers. */
export const vouchSubmissionSchema = z
  .object({
    authorName: z
      .string()
      .trim()
      .min(1)
      .max(VOUCH_SUBMISSION_LIMITS.authorName),
    authorRole: optionalBlankTrimmedString(VOUCH_SUBMISSION_LIMITS.authorRole),
    relationship: z
      .string()
      .trim()
      .min(1)
      .max(VOUCH_SUBMISSION_LIMITS.relationship),
    contribution: z
      .string()
      .trim()
      .min(1)
      .max(VOUCH_SUBMISSION_LIMITS.contribution),
    outcome: optionalBlankTrimmedString(VOUCH_SUBMISSION_LIMITS.outcome),
    text: optionalBlankTrimmedString(VOUCH_SUBMISSION_LIMITS.text),
  })
  .strict()
  .transform((submission) => {
    const result: VouchSubmissionOutput = {
      authorName: submission.authorName,
      authorRole: submission.authorRole ?? null,
      relationship: submission.relationship,
      contribution: submission.contribution,
      text:
        submission.text ??
        [submission.contribution, submission.outcome]
          .filter((value): value is string => Boolean(value))
          .join("\n\n"),
    };
    if (submission.outcome) {
      result.outcome = submission.outcome;
    }
    return result;
  });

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
export type Vouch = z.infer<typeof vouchSchema>;
export type VouchSubmission = z.output<typeof vouchSubmissionSchema>;

export * from "./asks";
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
export * from "./recordProof";
export * from "./recordPipelines";
export * from "./recordRecipes";
export * from "./recordSignals";
export * from "./recordCompany";
export * from "./recordChanges";
export * from "./recordOutcomes";
