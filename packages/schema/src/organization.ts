import { z } from "zod";

/**
 * Versioned Organization contracts shared by HTTP, import/export, and the
 * reference server. These schemas are deliberately strict: an Organization
 * document is not a catch-all for source records, credentials, or private
 * participant context.
 */
export const ORGANIZATION_SCHEMA_VERSION = 1 as const;

const httpUrlSchema = z
  .string()
  .trim()
  .url()
  .refine((value) => /^https?:\/\//i.test(value), {
    message: "URL must use http or https",
  });

const isoTimestampSchema = z
  .string()
  .trim()
  .refine((value) => value.length > 0 && !Number.isNaN(Date.parse(value)), {
    message: "Expected an ISO timestamp",
  });

const opaqueIdSchema = z.string().trim().min(1).max(200);
const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u, {
    message: "Slug must use lowercase letters, numbers, and single hyphens",
  });

export const organizationIdentityStateSchema = z.enum([
  "provisional",
  "reviewed",
  "contested",
]);

export const organizationLifecycleSchema = z.enum([
  "active",
  "inactive",
  "closed",
]);

export const organizationStewardshipSchema = z.enum([
  "unclaimed",
  "pending",
  "stewarded",
  "disputed",
]);

export const organizationLinkKindSchema = z.enum([
  "website",
  "contact",
  "social",
  "other",
]);

export const organizationLinkSchema = z
  .object({
    kind: organizationLinkKindSchema,
    label: z.string().trim().min(1).max(100),
    url: httpUrlSchema,
  })
  .strict();

/** The longest description an Organization may write; every read must carry it. */
export const ORGANIZATION_DESCRIPTION_LIMIT = 4000;

export const organizationRecordSchema = z
  .object({
    schemaVersion: z.literal(ORGANIZATION_SCHEMA_VERSION),
    id: opaqueIdSchema,
    slug: slugSchema,
    displayName: z.string().trim().min(1).max(240),
    aliases: z.array(z.string().trim().min(1).max(240)).max(100),
    identityState: organizationIdentityStateSchema,
    lifecycle: organizationLifecycleSchema,
    stewardship: organizationStewardshipSchema,
    canonicalWebsite: httpUrlSchema.nullable(),
    authoredDescription: z
      .string()
      .trim()
      .max(ORGANIZATION_DESCRIPTION_LIMIT)
      .nullable(),
    authoredLinks: z.array(organizationLinkSchema).max(50),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    revision: z.number().int().nonnegative(),
  })
  .strict();

/** Fields an authorized steward may maintain without rewriting source facts. */
export const organizationAuthoredFieldsSchema = z
  .object({
    displayName: z.string().trim().min(1).max(240).optional(),
    aliases: z.array(z.string().trim().min(1).max(240)).max(100).optional(),
    canonicalWebsite: httpUrlSchema.nullable().optional(),
    authoredDescription: z
      .string()
      .trim()
      .max(ORGANIZATION_DESCRIPTION_LIMIT)
      .nullable()
      .optional(),
    authoredLinks: z.array(organizationLinkSchema).max(50).optional(),
  })
  .strict();

export const organizationCreateInputSchema = z
  .object({
    id: opaqueIdSchema.optional(),
    slug: slugSchema,
    displayName: z.string().trim().min(1).max(240),
    aliases: z.array(z.string().trim().min(1).max(240)).max(100).default([]),
    identityState: organizationIdentityStateSchema.default("provisional"),
    lifecycle: organizationLifecycleSchema.default("active"),
    stewardship: organizationStewardshipSchema.default("unclaimed"),
    canonicalWebsite: httpUrlSchema.nullable().default(null),
    authoredDescription: z
      .string()
      .trim()
      .max(ORGANIZATION_DESCRIPTION_LIMIT)
      .nullable()
      .default(null),
    authoredLinks: z.array(organizationLinkSchema).max(50).default([]),
  })
  .strict();

export const organizationUpdateInputSchema = organizationAuthoredFieldsSchema;

export const organizationSourceConnectionStatusSchema = z.enum([
  "active",
  "paused",
  "failed",
  "withdrawn",
]);

export const organizationSourceConnectionSchema = z
  .object({
    schemaVersion: z.literal(ORGANIZATION_SCHEMA_VERSION),
    id: opaqueIdSchema,
    organizationId: opaqueIdSchema,
    sourceId: opaqueIdSchema,
    canonicalUrl: httpUrlSchema,
    sourceOwnerName: z.string().trim().min(1).max(240),
    acquisitionMethod: z.string().trim().min(1).max(200),
    rights: z.string().trim().min(1).max(1000),
    supportedDomains: z
      .array(z.enum(["organizations", "jobs", "events", "spaces", "cohorts"]))
      .min(1)
      .max(10),
    status: organizationSourceConnectionStatusSchema,
    checkedAt: isoTimestampSchema.nullable(),
    failureReason: z.string().trim().max(1000).nullable(),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    revision: z.number().int().nonnegative(),
  })
  .strict();

export const organizationRoleSchema = z.enum(["owner", "steward", "viewer"]);

export const organizationSubjectKindSchema = z.enum(["person", "service"]);

export const organizationGrantStatusSchema = z.enum(["active", "revoked"]);

export const organizationGrantSchema = z
  .object({
    schemaVersion: z.literal(ORGANIZATION_SCHEMA_VERSION),
    id: opaqueIdSchema,
    organizationId: opaqueIdSchema,
    subjectId: opaqueIdSchema,
    subjectKind: organizationSubjectKindSchema,
    role: organizationRoleSchema,
    issuerId: opaqueIdSchema,
    status: organizationGrantStatusSchema,
    effectiveAt: isoTimestampSchema,
    expiresAt: isoTimestampSchema.nullable(),
    revokedAt: isoTimestampSchema.nullable(),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    revision: z.number().int().nonnegative(),
  })
  .strict();

export const organizationInvitationStateSchema = z.enum([
  "pending",
  "accepted",
  "expired",
  "revoked",
]);

export const organizationInvitationSchema = z
  .object({
    schemaVersion: z.literal(ORGANIZATION_SCHEMA_VERSION),
    id: opaqueIdSchema,
    organizationId: opaqueIdSchema,
    intendedRole: organizationRoleSchema,
    invitedAddress: z.string().trim().min(1).max(320),
    inviterId: opaqueIdSchema,
    tokenHash: z.string().trim().min(1).max(256),
    expiresAt: isoTimestampSchema,
    acceptedSubjectId: opaqueIdSchema.nullable(),
    state: organizationInvitationStateSchema,
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    revision: z.number().int().nonnegative(),
  })
  .strict();

export const organizationRevisionSchema = z
  .object({
    schemaVersion: z.literal(ORGANIZATION_SCHEMA_VERSION),
    id: opaqueIdSchema,
    organizationId: opaqueIdSchema,
    aggregateRevision: z.number().int().positive(),
    actorId: opaqueIdSchema,
    reason: z.string().trim().min(1).max(500),
    changedFields: z.array(z.string().trim().min(1).max(100)).max(100),
    requestId: opaqueIdSchema.nullable(),
    sourceReferences: z.array(opaqueIdSchema).max(100),
    occurredAt: isoTimestampSchema,
  })
  .strict();

export const organizationResolutionEvidenceSchema = z
  .object({
    sourceId: opaqueIdSchema,
    observedAt: isoTimestampSchema,
    note: z.string().trim().min(1).max(1000),
  })
  .strict();

export const organizationIdentityResolutionSchema = z
  .object({
    schemaVersion: z.literal(ORGANIZATION_SCHEMA_VERSION),
    id: opaqueIdSchema,
    fromIdentityId: opaqueIdSchema,
    organizationId: opaqueIdSchema,
    state: z.enum(["active", "reversed"]),
    reason: z.string().trim().min(1).max(1000),
    evidence: z.array(organizationResolutionEvidenceSchema).min(1).max(100),
    reviewerId: opaqueIdSchema,
    reviewedAt: isoTimestampSchema,
    reversedAt: isoTimestampSchema.nullable(),
  })
  .strict();

export type OrganizationIdentityState = z.infer<
  typeof organizationIdentityStateSchema
>;
export type OrganizationLifecycle = z.infer<typeof organizationLifecycleSchema>;
export type OrganizationStewardship = z.infer<
  typeof organizationStewardshipSchema
>;
export type OrganizationLinkKind = z.infer<typeof organizationLinkKindSchema>;
export type OrganizationLink = z.infer<typeof organizationLinkSchema>;
export type OrganizationRecord = z.infer<typeof organizationRecordSchema>;
export type OrganizationAuthoredFields = z.infer<
  typeof organizationAuthoredFieldsSchema
>;
export type OrganizationCreateInput = z.infer<
  typeof organizationCreateInputSchema
>;
export type OrganizationUpdateInput = z.infer<
  typeof organizationUpdateInputSchema
>;
export type OrganizationSourceConnectionStatus = z.infer<
  typeof organizationSourceConnectionStatusSchema
>;
export type OrganizationSourceConnection = z.infer<
  typeof organizationSourceConnectionSchema
>;
export type OrganizationRole = z.infer<typeof organizationRoleSchema>;
export type OrganizationSubjectKind = z.infer<
  typeof organizationSubjectKindSchema
>;
export type OrganizationGrantStatus = z.infer<
  typeof organizationGrantStatusSchema
>;
export type OrganizationGrant = z.infer<typeof organizationGrantSchema>;
export type OrganizationInvitationState = z.infer<
  typeof organizationInvitationStateSchema
>;
export type OrganizationInvitation = z.infer<
  typeof organizationInvitationSchema
>;
export type OrganizationRevision = z.infer<typeof organizationRevisionSchema>;
export type OrganizationResolutionEvidence = z.infer<
  typeof organizationResolutionEvidenceSchema
>;
export type OrganizationIdentityResolution = z.infer<
  typeof organizationIdentityResolutionSchema
>;
