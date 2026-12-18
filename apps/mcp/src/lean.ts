import { z } from "zod";

import type { Json } from "./hosted.js";

/**
 * Keeps buffalo.project small enough for an agent to hold. A busy project's
 * full read was 146K characters (200 events and every daily series) and
 * clients refused it; the first read of 27 projects was 57K, half of it a
 * call log. The default answer is what an agent acts on; `detail` and
 * `agents` bring the rest back.
 */

/** The most characters a default buffalo.project answer may be. */
export const ANSWER_BUDGET = 24_000;

/** How many of a project's newest events a read carries. */
export const RECENT_LIMIT = 20;

/** A series longer than twelve weekly points is a daily chart, not a fact. */
const LONGEST_KEPT_SERIES = 12;

/** Readings that restate the events as windows and lanes: charts, not facts. */
const DETAIL_ONLY_MEASURES = ["lanes", "sourceDays", "reached", "evidence"];

const fieldsSchema = z.record(z.string(), z.json());
const listSchema = z.array(z.json());

/** A run of numbers past twelve points, or a grid of them (hours by weekday). */
const longSeriesSchema = z
  .array(z.number().nullable())
  .min(LONGEST_KEPT_SERIES + 1);
const gridSchema = z.array(z.array(z.json())).min(1);

function isChartSeries(value: Json): boolean {
  return (
    longSeriesSchema.safeParse(value).success ||
    gridSchema.safeParse(value).success
  );
}

/** The same value without its daily series, at any depth. */
function withoutChartSeries(value: Json): Json {
  const list = listSchema.safeParse(value);
  if (list.success) {
    return list.data.map(withoutChartSeries);
  }
  const fields = fieldsSchema.safeParse(value);
  if (!fields.success) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(fields.data)
      .filter(([, field]) => !isChartSeries(field))
      .map(([key, field]) => [key, withoutChartSeries(field)]),
  );
}

/** The same object without the named fields; anything else comes back as it is. */
function without(
  value: Json,
  drop: (key: string, field: Json) => boolean,
): Json {
  const fields = fieldsSchema.safeParse(value);
  return fields.success
    ? Object.fromEntries(
        Object.entries(fields.data).filter(([key, field]) => !drop(key, field)),
      )
    : value;
}

const fundingRead = z.looseObject({
  health: z.looseObject({ funding: z.json() }).nullish(),
});

/**
 * Measures without the health score. The score, its points and its formula
 * are how the site orders what holds a project back; an agent gets those
 * facts in `now` and the Stage in `state`, so only the funding count that
 * rode beside the score is kept.
 */
function withoutHealth(measures: Json): Json {
  const funding = fundingRead.safeParse(measures).data?.health?.funding;
  const rest = without(measures, (key) => key === "health");
  const fields = fieldsSchema.safeParse(rest);
  return fields.success && funding ? { ...fields.data, funding } : rest;
}

function leanField(
  key: string,
  value: Json,
  detail: boolean,
): [string, Json][] {
  const recent =
    key === "recent" ? listSchema.safeParse(value).data : undefined;
  if (recent) {
    return [
      [
        "recent",
        recent
          .slice(0, RECENT_LIMIT)
          .map((event) => without(event, (_key, field) => field === null)),
      ],
      ["recentOlder", Math.max(0, recent.length - RECENT_LIMIT)],
    ];
  }
  if (key === "measures") {
    const measures = withoutHealth(value);
    return [
      [
        key,
        detail
          ? measures
          : withoutChartSeries(
              without(measures, (name) => DETAIL_ONLY_MEASURES.includes(name)),
            ),
      ],
    ];
  }
  return [[key, value]];
}

/**
 * One project's record for an agent: its newest events (`recentOlder` counts
 * the ones left out) and its measures as facts, never the health score. With
 * `detail`, the daily series and evidence windows come too.
 */
export function leanRecord(record: Json, detail: boolean): Json {
  const fields = fieldsSchema.safeParse(record);
  return fields.success
    ? Object.fromEntries(
        Object.entries(fields.data).flatMap(([key, value]) =>
          leanField(key, value, detail),
        ),
      )
    : record;
}

/** A portfolio row as far as picking the busiest needs it. */
interface ActivityRow {
  readonly state?: { readonly activity?: readonly number[] } | undefined;
}

function daysActive(row: ActivityRow): number {
  return (row.state?.activity ?? []).filter((day) => day > 0).length;
}

/** The row an agent should read first: the one that moved on the most days. */
export function busiestRow<Row extends ActivityRow>(
  rows: readonly Row[],
): Row | undefined {
  return rows.reduce<Row | undefined>(
    (best, row) =>
      best === undefined || daysActive(row) > daysActive(best) ? row : best,
    undefined,
  );
}

/** The portfolio with each row's five-day trend left out: the activity strip covers it. */
export function leanPortfolio(portfolio: Json): Json {
  const fields = fieldsSchema.safeParse(portfolio);
  const rows = listSchema.safeParse(fields.data?.["projects"]);
  return fields.success && rows.success
    ? {
        ...fields.data,
        projects: rows.data.map((row) =>
          without(row, (key) => key === "trend"),
        ),
      }
    : portfolio;
}

/**
 * Who else works here. By default only the agents themselves; with `full`,
 * also what they recorded lately and the log of their calls.
 */
export function leanAgents(agents: Json, full: boolean): Json {
  return full
    ? agents
    : without(agents, (key) => key === "recent" || key === "calls");
}
