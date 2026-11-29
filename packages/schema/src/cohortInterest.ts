import { z } from "zod";

export const cohortInterestSourceSchema = z.enum([
  "open_cohorts_landing",
  "map_search",
  "events_calendar",
  "legacy_waitlist_endpoint",
  "legacy_waitlist_migration",
  "469_franklin",
]);

export const cohortInterestStatusSchema = z.enum([
  "pending",
  "active",
  "unsubscribed",
]);

export const cohortExperienceSchema = z.enum([
  "new",
  "experimenting",
  "building",
]);

export const cohortParticipationSchema = z.enum([
  "in_person",
  "virtual",
  "either",
]);

export const cohortAvailabilitySchema = z.enum([
  "tuesday_evening",
  "wednesday_evening",
  "thursday_evening",
  "weekday_morning",
  "weekday_afternoon",
  "weekday_evening",
  "weekend",
  "flexible",
  "other",
]);

export const cohortGroupSchema = z.enum(["startup", "business"]);

/**
 * Low-ceremony interest contract. Email and consent register interest;
 * planning details can be added after that first useful result.
 */
export const cohortInterestSubmissionSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  communicationConsent: z.literal(true),
  exploration: z.string().trim().min(1).max(280).optional(),
  accessNeeds: z.string().trim().min(1).max(280).optional(),
  name: z.string().trim().min(1).max(100).optional(),
  experience: cohortExperienceSchema.optional(),
  participation: cohortParticipationSchema.optional(),
  groups: z.array(cohortGroupSchema).min(1).max(2).optional(),
  availability: z.array(cohortAvailabilitySchema).min(1).max(5).optional(),
});

const cohortInterestBaseSchema = z.object({
  id: z.string().min(1),
  source: cohortInterestSourceSchema,
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  migratedAt: z.coerce.date().optional(),
});

/**
 * Admin-only persisted representation. Unsubscribed rows intentionally retain
 * no email or free text; the opaque document ID is the suppression key.
 */
export const cohortInterestSchema = z.discriminatedUnion("status", [
  cohortInterestBaseSchema.extend({
    status: z.literal("pending"),
    email: z.string().email().max(254),
    exploration: z.string().max(280).optional(),
    accessNeeds: z.string().max(280).optional(),
    name: z.string().max(100).optional(),
    experience: cohortExperienceSchema.optional(),
    participation: cohortParticipationSchema.optional(),
    groups: z.array(cohortGroupSchema).min(1).max(2).optional(),
    availability: z.array(cohortAvailabilitySchema).max(5).optional(),
    communicationConsentRequested: z.literal(true),
    communicationConsentRequestedAt: z.coerce.date(),
    unsubscribedAt: z.null(),
  }),
  cohortInterestBaseSchema.extend({
    status: z.literal("active"),
    email: z.string().email().max(254),
    exploration: z.string().max(280).optional(),
    accessNeeds: z.string().max(280).optional(),
    name: z.string().max(100).optional(),
    experience: cohortExperienceSchema.optional(),
    participation: cohortParticipationSchema.optional(),
    groups: z.array(cohortGroupSchema).min(1).max(2).optional(),
    availability: z.array(cohortAvailabilitySchema).max(5).optional(),
    communicationConsent: z.literal(true),
    communicationConsentAt: z.coerce.date(),
    unsubscribedAt: z.null(),
  }),
  cohortInterestBaseSchema.extend({
    status: z.literal("unsubscribed"),
    unsubscribedAt: z.coerce.date(),
  }),
]);

export type CohortInterestSource = z.infer<typeof cohortInterestSourceSchema>;
export type CohortInterestStatus = z.infer<typeof cohortInterestStatusSchema>;
export type CohortExperience = z.infer<typeof cohortExperienceSchema>;
export type CohortParticipation = z.infer<typeof cohortParticipationSchema>;
export type CohortAvailability = z.infer<typeof cohortAvailabilitySchema>;
export type CohortInterestSubmission = z.infer<
  typeof cohortInterestSubmissionSchema
>;
export type CohortInterest = z.infer<typeof cohortInterestSchema>;

export type CohortGroup = z.infer<typeof cohortGroupSchema>;
