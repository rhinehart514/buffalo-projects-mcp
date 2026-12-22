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
    .describe(
      `Results per page, default ${fallback}, at most ${max}; a larger number returns ${max}.`,
    );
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
    opportunityKind: z
      .enum(OPPORTUNITY_KINDS)
      .optional()
      .describe(
        "Only this kind of opening, such as internship or civil_service_exam.",
      ),
    sector: z.enum(SECTORS).optional().describe("Only this employer sector."),
    workMode: z
      .enum(WORK_MODES)
      .optional()
      .describe("Only onsite, hybrid, or remote openings."),
    employmentType: z
      .enum(EMPLOYMENT_TYPES)
      .optional()
      .describe(
        'Only openings with this employment type (each job\'s employmentType), as buffaloprojects.com/jobs/full-time and /jobs/part-time list them: "full_time", "part_time", "per_diem", and others.',
      ),
    sourceTier: z
      .enum(SOURCE_TIERS)
      .optional()
      .describe(
        'Only openings from this kind of source; "canonical-employer" is the employer\'s own careers site.',
      ),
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
    cursor: z
      .string()
      .min(1)
      .max(512)
      .optional()
      .describe(
        "pagination.nextCursor from the previous page, to continue the same search.",
      ),
    limit: cappedLimit(JOB_SEARCH_MAX_LIMIT, JOB_SEARCH_DEFAULT_LIMIT),
    detail: z
      .enum(["summary", "full"])
      .default("summary")
      .describe(
        '"summary" (default) leaves out each job\'s facts (the posting quotes behind experience, licenses, skills, benefits), which make long lists too big for some clients; title, employer, pay, attributes, source and links stay. "full" includes them, as get_job does for one job.',
      ),
    coverageDetail: z
      .enum(["full", "compact"])
      .default("full")
      .describe(
        '"full" (default) returns every coverage count and each unread source with the reason its read failed. "compact" keeps coverage to checkedAt, evidenceStatus and the posting and source counts that matter, and each unread source to its organization, status and lastSuccessfulAt: about a third of the tokens for a short list. list_job_sources has the reasons.',
      ),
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
      .describe(
        "Organizer, host, or event series text, such as a meetup or venue name.",
      ),
    venue: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe(
        'Only events at this place, grouped the way buffaloprojects.com/events/venue/{slug} pages group them: the venue page slug ("sheas-710"), its URL, or the venue\'s name ("Central Library").',
      ),
    type: z
      .string()
      .max(80)
      .optional()
      .describe("Event type text, such as meetup, workshop, or hackathon."),
    topic: z
      .array(z.enum(EVENT_TOPIC_SLUGS))
      .min(1)
      .max(EVENT_TOPIC_SLUGS.length)
      .optional()
      .describe(
        'Any of these topics, the same ones buffaloprojects.com/events/topic/{slug} lists, filed from the event\'s type, host and title. For founders, developers and makers use ["startups", "tech", "maker"]. One call with topics replaces searching word by word.',
      ),
    newSince: validDate
      .optional()
      .describe(
        "Only events Buffalo Projects first listed after this time, as buffaloprojects.com/events?new=1 lists them. To check for new events, pass coverage.generatedAt from your previous search.",
      ),
    offset: z
      .number()
      .int()
      .min(0)
      .max(1000)
      .default(0)
      .describe("pagination.nextOffset from the previous page."),
    limit: cappedLimit(EVENT_SEARCH_MAX_LIMIT, EVENT_SEARCH_DEFAULT_LIMIT),
    detail: z
      .enum(["summary", "full"])
      .default("summary")
      .describe(
        '"summary" (default) gives each event\'s name, dates, host, venue, place, topics, cost, a short description and links. "full" adds the full description, every occurrence date, images and record ids, as get_event does for one event.',
      ),
  })
  .strict()
  .refine((input) => !input.from || !input.to || input.from <= input.to, {
    message: "to must be on or after from",
    path: ["to"],
  });
