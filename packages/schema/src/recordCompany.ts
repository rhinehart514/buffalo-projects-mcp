import type { BriefLine, RecordBrief } from "./projectRecord";

/**
 * Company facts: what a program asks about the company behind a Project that
 * no repo or site can show. They live in the brief's `company` section, one
 * `key: value` per line, so owners write them, agents only propose them, and
 * every teammate's agent reuses the same confirmed answer.
 */

export const COMPANY_FACT_KEYS = [
  "place",
  "founded",
  "team_size",
  "raised",
  "sector",
  "certifications",
] as const;
export type CompanyFactKey = (typeof COMPANY_FACT_KEYS)[number];

/** The same places and sectors `/funding` rules decide on. */
export const COMPANY_PLACES = [
  "buffalo-city",
  "erie",
  "niagara",
  "chautauqua",
  "cattaraugus",
  "allegany",
  "genesee",
  "orleans",
  "wyoming",
  "other-ny",
  "outside-ny",
] as const;
export const COMPANY_SECTORS = [
  "software",
  "cleantech",
  "manufacturing",
  "photonics",
  "food-agriculture",
  "retail-services",
  "other",
] as const;
export const COMPANY_CERTIFICATIONS = ["mwbe", "sdvob", "none"] as const;

export interface CompanyFacts {
  readonly place?: (typeof COMPANY_PLACES)[number];
  /** "not-started", or the year and month the company started operating. */
  readonly founded?:
    | "not-started"
    | { readonly year: number; readonly month: number | null };
  readonly teamSize?: number;
  /** US dollars raised from outside investors, all rounds. */
  readonly raised?: number;
  readonly sector?: (typeof COMPANY_SECTORS)[number];
  readonly certifications?: readonly (typeof COMPANY_CERTIFICATIONS)[number][];
}

const FORMAT = `Write one company fact per line as "key: value", key one of ${COMPANY_FACT_KEYS.join(", ")}`;

/** What each key takes, said once so the error names the fix. */
export const COMPANY_FACT_HELP: Readonly<Record<CompanyFactKey, string>> = {
  place: `one of ${COMPANY_PLACES.join(", ")}`,
  founded: `YYYY or YYYY-MM when the company started operating, or not-started`,
  team_size: "how many people work on the company, as a whole number",
  raised: "US dollars raised from investors so far, digits only (0 for none)",
  sector: `one of ${COMPANY_SECTORS.join(", ")}`,
  certifications: `comma-separated, from ${COMPANY_CERTIFICATIONS.join(", ")}`,
};

type Parsed =
  | {
      readonly ok: true;
      readonly key: CompanyFactKey;
      readonly facts: CompanyFacts;
    }
  | { readonly ok: false; readonly error: string };

function oneOf<T extends string>(list: readonly T[], value: string): T | null {
  return list.find((item) => item === value) ?? null;
}

/** Reads one `key: value` line, or says exactly what to write instead. */
export function parseCompanyLine(text: string): Parsed {
  const match = /^\s*([a-z_]+)\s*:\s*(.+?)\s*$/u.exec(text);
  const key = match ? oneOf(COMPANY_FACT_KEYS, match[1]!) : null;
  if (!match || !key) {
    return { ok: false, error: `${FORMAT}.` };
  }
  const value = match[2]!.toLowerCase();
  const bad = (): Parsed => ({
    ok: false,
    error: `${key} takes ${COMPANY_FACT_HELP[key]}.`,
  });
  switch (key) {
    case "place": {
      const place = oneOf(COMPANY_PLACES, value);
      return place ? { ok: true, key, facts: { place } } : bad();
    }
    case "founded": {
      if (value === "not-started") {
        return { ok: true, key, facts: { founded: "not-started" } };
      }
      const date = /^(\d{4})(?:-(\d{2}))?$/u.exec(value);
      const year = date ? Number(date[1]) : NaN;
      const month = date?.[2] ? Number(date[2]) : null;
      if (
        !date ||
        year < 1800 ||
        (month !== null && (month < 1 || month > 12))
      ) {
        return bad();
      }
      return { ok: true, key, facts: { founded: { year, month } } };
    }
    case "team_size": {
      const size = /^\d{1,6}$/u.test(value) ? Number(value) : NaN;
      return size >= 1 ? { ok: true, key, facts: { teamSize: size } } : bad();
    }
    case "raised": {
      const usd = value.replace(/[$,]/gu, "");
      return /^\d{1,13}$/u.test(usd)
        ? { ok: true, key, facts: { raised: Number(usd) } }
        : bad();
    }
    case "sector": {
      const sector = oneOf(COMPANY_SECTORS, value);
      return sector ? { ok: true, key, facts: { sector } } : bad();
    }
    case "certifications": {
      const list = value.split(",").map((part) => part.trim());
      const known = list.map((part) => oneOf(COMPANY_CERTIFICATIONS, part));
      if (
        known.some((part) => part === null) ||
        (list.includes("none") && list.length > 1)
      ) {
        return bad();
      }
      return {
        ok: true,
        key,
        facts: {
          certifications: [...new Set(known.filter((part) => part !== null))],
        },
      };
    }
  }
}

/** The key a company line sets, for keeping one kept line per key. */
export function companyKeyOf(text: string): CompanyFactKey | null {
  const parsed = parseCompanyLine(text);
  return parsed.ok ? parsed.key : null;
}

export interface CompanyFactLine {
  readonly key: CompanyFactKey;
  readonly line: BriefLine;
}

/** The confirmed company facts: kept lines only, newest line per key wins. */
export function companyFactsOf(brief: RecordBrief): {
  readonly facts: CompanyFacts;
  readonly lines: readonly CompanyFactLine[];
} {
  const byKey = new Map<
    CompanyFactKey,
    { line: BriefLine; facts: CompanyFacts }
  >();
  for (const line of brief.lines) {
    if (line.section !== "company" || line.state !== "kept") {
      continue;
    }
    const parsed = parseCompanyLine(line.text);
    if (!parsed.ok) {
      continue;
    }
    const prior = byKey.get(parsed.key);
    if (!prior || prior.line.at <= line.at) {
      byKey.set(parsed.key, { line, facts: parsed.facts });
    }
  }
  let facts: CompanyFacts = {};
  for (const entry of byKey.values()) {
    facts = { ...facts, ...entry.facts };
  }
  return {
    facts,
    lines: COMPANY_FACT_KEYS.flatMap((key) => {
      const entry = byKey.get(key);
      return entry ? [{ key, line: entry.line }] : [];
    }),
  };
}
