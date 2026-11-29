import { z } from "zod";

export const OPPORTUNITY_KINDS = [
  "job",
  "internship",
  "apprenticeship",
  "civil_service_job",
  "civil_service_exam",
  "training",
  "contract",
  "temporary",
  "unknown",
] as const;

export const SECTORS = [
  "education",
  "healthcare",
  "public_service",
  "arts_culture",
  "nonprofit_community",
  "finance_insurance",
  "professional_services",
  "technology",
  "manufacturing",
  "construction_trades",
  "energy_utilities",
  "logistics_transportation",
  "retail_hospitality_food",
  "media",
  "training_apprenticeship",
  "multi_sector_board",
  "unknown",
] as const;

export const SOURCE_TIERS = [
  "canonical-employer",
  /** Posted on Buffalo Projects by the Organization's own team; trusted as the employer's own record. */
  "organization-posted",
  "official-public",
  "official-program",
  "staffing-agency",
  "local-board",
  "secondary",
  "unknown",
] as const;

export const WORK_MODES = ["onsite", "hybrid", "remote", "unknown"] as const;

export const COMPENSATION_PERIODS = [
  "hour",
  "day",
  "week",
  "month",
  "year",
  "semester",
  "unknown",
] as const;

export const SENIORITY_LEVELS = [
  "intern",
  "entry",
  "mid",
  "senior",
  "lead",
  "executive",
] as const;

export const JOB_SORTS = ["newest", "builder-fit"] as const;

/** Shifts a job posting can state; the jobs app reads them into facts.shifts. */
export const JOB_SHIFTS = [
  "day",
  "evening",
  "night",
  "weekend",
  "rotating",
  "on_call",
] as const;
export const JOB_SEARCH_DEFAULT_LIMIT = 20;
export const JOB_SEARCH_MAX_LIMIT = 50;

const validDate = z
  .string()
  .min(1)
  .max(64)
  .refine((value) => !Number.isNaN(new Date(value).getTime()), {
    message: "newSince must be a valid date",
  });

export const searchJobsMcpInputSchema = z
  .object({
    query: z
      .string()
      .max(240)
      .optional()
      .describe(
        'What the person is looking for, in plain language, such as "entry level remote software jobs" or "nursing jobs near Amherst that pay at least 60k". It is interpreted into the typed filters below, returned as `interpreted`; a filter given explicitly takes precedence.',
      ),
    location: z
      .string()
      .max(100)
      .optional()
      .describe("City, region, or country text, such as Buffalo or Amherst."),
    employer: z
      .string()
      .min(1)
      .max(100)
      .optional()
      .describe(
        'Only openings from this employer or job board, such as "M&T Bank" or "Delaware North" (matches the posting\'s employer or the organization whose board listed it).',
      ),
    opportunityKind: z.enum(OPPORTUNITY_KINDS).optional(),
    sector: z.enum(SECTORS).optional(),
    workMode: z.enum(WORK_MODES).optional(),
    sourceTier: z.enum(SOURCE_TIERS).optional(),
    minPay: z
      .number()
      .min(0)
      .max(1_000_000_000)
      .optional()
      .describe(
        "Minimum disclosed pay (the posting's lower bound) in its stated pay period.",
      ),
    compensationPeriod: z
      .enum(COMPENSATION_PERIODS)
      .optional()
      .describe("Pair with minPay so hourly and annual amounts are not mixed."),
    minAnnualPay: z
      .number()
      .min(0)
      .max(10_000_000)
      .optional()
      .describe(
        "Minimum disclosed pay converted to a year (hourly pay times 2,080), so hourly and annual postings compare.",
      ),
    payDisclosed: z
      .boolean()
      .optional()
      .describe("Only openings whose posting states its pay."),
    noDegreeRequired: z
      .boolean()
      .optional()
      .describe(
        "Only openings classified with high confidence as saying a degree is not needed, only preferred, or replaceable by experience, or as asking for at most a high school diploma. Postings silent on education are excluded.",
      ),
    seniority: z
      .enum(SENIORITY_LEVELS)
      .optional()
      .describe(
        "Only openings at this level, as the posting states it or as classified with high confidence (attributes.seniority.basis says which).",
      ),
    skill: z
      .string()
      .min(1)
      .max(40)
      .optional()
      .describe(
        'A skill, tool, or license tag read from the posting, such as "python", "cdl", or "forklift".',
      ),
    occupation: z
      .string()
      .regex(/^\d{2}(?:-\d{1,4}(?:\.\d{2})?)?$/)
      .optional()
      .describe(
        'Only openings classified with high confidence into this O*NET-SOC 2019 occupation, or any occupation under a 2018 SOC prefix: "15-1252" (software developers), "15-12" (computer occupations), "29" (healthcare practitioners). Uncoded openings are excluded.',
      ),
    techOnly: z
      .boolean()
      .optional()
      .describe(
        "Only openings classified with high confidence into a tech occupation: SOC 15-1200 computer occupations, plus computer and information systems managers, data scientists, computer hardware engineers, computer operators, and computer repairers.",
      ),
    license: z
      .string()
      .regex(/^[a-z_]{2,40}$/)
      .optional()
      .describe(
        'Only openings whose posting requires this license or certification, as quoted in facts.licenses: "rn", "lpn", "cna", "cdl", "drivers_license", "bls", "teaching_certification", and others.',
      ),
    shift: z
      .enum(JOB_SHIFTS)
      .optional()
      .describe(
        "Only openings whose posting states this shift (facts.shifts). A shift differential is not a shift.",
      ),
    entryLevel: z
      .boolean()
      .optional()
      .describe(
        "Only openings whose posting says it is entry level or that no experience is required (facts.entryLevel).",
      ),
    newSince: validDate
      .optional()
      .describe(
        "Only openings Buffalo Projects first published after this time (each job's firstSeenAt), whatever their postedAt. To check for new openings, pass coverage.checkedAt from your previous search.",
      ),
    sort: z
      .enum(JOB_SORTS)
      .default("newest")
      .describe(
        '"newest" lists openings most recently added to Buffalo Projects first (firstSeenAt, then postedAt). "builder-fit" lists openings most relevant to people building projects, companies, or technology first (a classification, attributes.builderFit from 0 to 1; unknown fit last).',
      ),
    cursor: z.string().min(1).max(512).optional(),
    limit: z
      .number()
      .int()
      .min(1)
      .max(JOB_SEARCH_MAX_LIMIT)
      .default(JOB_SEARCH_DEFAULT_LIMIT),
  })
  .strict();

export const EVENT_SEARCH_DEFAULT_LIMIT = 10;
export const EVENT_SEARCH_MAX_LIMIT = 50;

const isoDate = z.iso.date();

export const searchEventsMcpInputSchema = z
  .object({
    query: z
      .string()
      .max(120)
      .optional()
      .describe(
        "Words from an event name, type, host, venue, audience, or place. Every word must match.",
      ),
    from: isoDate
      .optional()
      .describe("Earliest occurrence date, inclusive. Defaults to today."),
    to: isoDate.optional().describe("Latest occurrence date, inclusive."),
    host: z
      .string()
      .max(120)
      .optional()
      .describe("Organizer, host, or event series text, such as a meetup or venue name."),
    type: z
      .string()
      .max(80)
      .optional()
      .describe("Event type text, such as meetup, workshop, or hackathon."),
    offset: z.number().int().min(0).max(1000).default(0),
    limit: z
      .number()
      .int()
      .min(1)
      .max(EVENT_SEARCH_MAX_LIMIT)
      .default(EVENT_SEARCH_DEFAULT_LIMIT),
  })
  .strict()
  .refine((input) => !input.from || !input.to || input.from <= input.to, {
    message: "to must be on or after from",
    path: ["to"],
  });
