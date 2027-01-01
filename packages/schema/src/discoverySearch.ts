import { z } from "zod";

/**
 * A page size that caps instead of rejecting. Agents often ask for more than a
 * tool allows (limit 100 on a 50 tool); a protocol error costs them a retry,
 * so a larger number returns the maximum and the result reports the limit used.
 */
export function cappedLimit(max: number, fallback: number) {
  return z
    .number()
    .int()
    .min(1)
    .transform((value) => Math.min(value, max))
    .default(fallback)
    .describe(`Default ${fallback}, most ${max}.`);
}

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

/** How a posting says the job is held, as the full-time and part-time pages read it. */
export const EMPLOYMENT_TYPES = [
  "full_time",
  "part_time",
  "temporary",
  "seasonal",
  "contract",
  "internship",
  "fellowship",
  "per_diem",
  "civil_service",
  "unknown",
] as const;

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
        'In plain language: "nursing jobs near Amherst that pay at least 60k". A filter you pass wins.',
      ),
    location: z
      .string()
      .max(100)
      .optional()
      .describe("City or region, such as Amherst."),
    employer: z
      .string()
      .min(1)
      .max(100)
      .optional()
      .describe("This employer, or the organization whose board listed it."),
    opportunityKind: z.enum(OPPORTUNITY_KINDS).optional(),
    sector: z.enum(SECTORS).optional().describe("The employer's sector."),
    workMode: z.enum(WORK_MODES).optional(),
    employmentType: z
      .enum(EMPLOYMENT_TYPES)
      .optional()
      .describe("Leaves out postings that don't say."),
    sourceTier: z
      .enum(SOURCE_TIERS)
      .optional()
      .describe(
        "Where it was read; canonical-employer is the employer's own site.",
      ),
    minPay: z
      .number()
      .min(0)
      .max(1_000_000_000)
      .optional()
      .describe("Least stated pay, in compensationPeriod."),
    compensationPeriod: z
      .enum(COMPENSATION_PERIODS)
      .optional()
      .describe("Goes with minPay."),
    minAnnualPay: z
      .number()
      .min(0)
      .max(10_000_000)
      .optional()
      .describe("Least stated pay as a year (hourly times 2,080)."),
    payDisclosed: z
      .boolean()
      .optional()
      .describe("Only postings that state pay."),
    noDegreeRequired: z
      .boolean()
      .optional()
      .describe(
        "Only openings read as needing no degree. Leaves out postings that don't say.",
      ),
    seniority: z
      .enum(SENIORITY_LEVELS)
      .optional()
      .describe("Stated or classified."),
    skill: z
      .string()
      .min(1)
      .max(40)
      .optional()
      .describe("A skill or tool the posting names: python, forklift."),
    occupation: z
      .string()
      .regex(/^\d{2}(?:-\d{1,4}(?:\.\d{2})?)?$/)
      .optional()
      .describe(
        "O*NET-SOC code or prefix: 15-1252, 15-12, 29. Leaves out openings with no confident code.",
      ),
    techOnly: z.boolean().optional().describe("Only tech occupations."),
    license: z
      .string()
      .regex(/^[a-z_]{2,40}$/)
      .optional()
      .describe(
        "One the posting requires: rn, lpn, cna, cdl, drivers_license, bls, teaching_certification.",
      ),
    shift: z
      .enum(JOB_SHIFTS)
      .optional()
      .describe(
        "The shift a posting states: evening is second, night is third.",
      ),
    entryLevel: z
      .boolean()
      .optional()
      .describe("Says entry level or no experience."),
    newSince: validDate
      .optional()
      .describe(
        "First listed here after this time: coverage.checkedAt from your last search.",
      ),
    sort: z
      .enum(JOB_SORTS)
      .default("newest")
      .describe(
        "builder-fit: closest to building projects or companies first.",
      ),
    cursor: z
      .string()
      .min(1)
      .max(512)
      .optional()
      .describe("pagination.nextCursor from the last page."),
    limit: cappedLimit(JOB_SEARCH_MAX_LIMIT, JOB_SEARCH_DEFAULT_LIMIT),
    detail: z
      .enum(["summary", "full"])
      .default("summary")
      .describe(
        "full adds each job's facts and quotes; get_job has them for one.",
      ),
    coverageDetail: z
      .enum(["full", "compact"])
      .default("full")
      .describe("compact is a third of the tokens: use it for a short list."),
  })
  .strict();

export const EVENT_SEARCH_DEFAULT_LIMIT = 10;
export const EVENT_SEARCH_MAX_LIMIT = 50;

/**
 * What an event is for, as classified from its own listing. The first five
 * are the builder categories; the rest are the public calendar.
 */
export const BUILDER_EVENT_CATEGORIES = [
  "startups",
  "small-business",
  "technology",
  "making",
  "careers",
] as const;

/**
 * The event topics people browse at buffaloprojects.com/events/topic/{slug}.
 * The web app's event topics module holds the rule for each.
 */
export const EVENT_TOPIC_SLUGS = [
  "tech",
  "startups",
  "networking",
  "meetups",
  "workshops",
  "maker",
  "careers",
  "small-business",
  "university-at-buffalo",
  "music",
  "arts-culture",
  "family",
  "festivals",
  "food-drink",
  "sports",
  "community",
  "talks",
  "library",
  "free",
] as const;

export const EVENT_CATEGORIES = [
  ...BUILDER_EVENT_CATEGORIES,
  "music",
  "arts-culture",
  "family",
  "festivals",
  "food-drink",
  "sports-outdoors",
  "community",
  "talks-learning",
] as const;

const isoDate = z.iso.date();

export const searchEventsMcpInputSchema = z
  .object({
    query: z
      .string()
      .max(120)
      .optional()
      .describe(
        "Every word must match the name, type, host, venue, audience or place.",
      ),
    from: isoDate.optional().describe("First day; today by default."),
    to: isoDate.optional().describe("Last day."),
    host: z.string().max(120).optional().describe("Organizer, host or series."),
    venue: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe("What's on at one place: its name, page URL or slug."),
    type: z
      .string()
      .max(80)
      .optional()
      .describe("Such as meetup or hackathon."),
    topic: z
      .array(z.enum(EVENT_TOPIC_SLUGS))
      .min(1)
      .max(EVENT_TOPIC_SLUGS.length)
      .optional()
      .describe(
        'Any of these. For founders and developers: ["startups", "tech"]. maker is mostly craft and 3D printing classes: only when they ask for it.',
      ),
    picks: z
      .enum(["weekend"])
      .optional()
      .describe(
        "weekend: only the short list chosen at buffaloprojects.com/weekend, a few one-off things a day.",
      ),
    newSince: validDate
      .optional()
      .describe(
        "First listed here after this time: coverage.generatedAt from your last search.",
      ),
    offset: z
      .number()
      .int()
      .min(0)
      .max(1000)
      .default(0)
      .describe("pagination.nextOffset from the last page."),
    limit: cappedLimit(EVENT_SEARCH_MAX_LIMIT, EVENT_SEARCH_DEFAULT_LIMIT),
    detail: z
      .enum(["summary", "full"])
      .default("summary")
      .describe(
        "full adds the whole description, every date, images and record ids; get_event has them for one.",
      ),
  })
  .strict()
  .refine((input) => !input.from || !input.to || input.from <= input.to, {
    message: "to must be on or after from",
    path: ["to"],
  });
