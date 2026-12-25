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

/** How many of a project's newest photos a read carries. */
export const PHOTOS_LIMIT = 20;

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
  const photos =
    key === "photos" && !detail ? listSchema.safeParse(value).data : undefined;
  if (photos) {
    return [
      ["photos", photos.slice(0, PHOTOS_LIMIT)],
      ["photosOlder", Math.max(0, photos.length - PHOTOS_LIMIT)],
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
 * the ones left out), its newest photos (`photosOlder`, the same) and its
 * measures as facts, never the health score. With `detail`, every photo, the
 * daily series and evidence windows come too.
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
  readonly state: { readonly activity: readonly number[] } | null;
}

/** How many of the newest days say what someone is working on now. */
const THIS_WEEK = 7;

function daysActive(row: ActivityRow): number {
  return (row.state?.activity ?? []).filter((day) => day > 0).length;
}

function movedThisWeek(row: ActivityRow): number {
  return (row.state?.activity ?? [])
    .slice(-THIS_WEEK)
    .reduce((sum, day) => sum + day, 0);
}

/**
 * The row an agent should read first: the one with the most recorded in its
 * last seven days, then the one that moved on the most days. Counting days
 * alone picked a quiet project over the one its person spent the week on
 * (12/17), and a site's daily check made every live site look busy.
 */
export function busiestRow<Row extends ActivityRow>(
  rows: readonly Row[],
): Row | undefined {
  const busier = (a: Row, b: Row) =>
    movedThisWeek(a) - movedThisWeek(b) || daysActive(a) - daysActive(b);
  return rows.reduce<Row | undefined>(
    (best, row) => (best === undefined || busier(row, best) > 0 ? row : best),
    undefined,
  );
}

/** What a first read of every project leaves to the read of one. */
const ROW_STATE_LEFT_OUT = ["checks", "measures"];
const ROW_PROJECT_LEFT_OUT = ["memberIds"];
const PERSON_LEFT_OUT = ["photo", "initials"];

function leanRow(row: Json): Json {
  const fields = fieldsSchema.safeParse(row).data;
  if (!fields) {
    return row;
  }
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([key]) => key !== "trend")
      .map(([key, value]): [string, Json] => {
        if (key === "state") {
          return [
            key,
            without(value, (name) => ROW_STATE_LEFT_OUT.includes(name)),
          ];
        }
        return key === "project"
          ? [key, without(value, (name) => ROW_PROJECT_LEFT_OUT.includes(name))]
          : [key, value];
      }),
  );
}

function leanPeople(people: Json): Json {
  const fields = fieldsSchema.safeParse(people).data;
  return fields
    ? Object.fromEntries(
        Object.entries(fields).map(([uid, person]) => [
          uid,
          without(person, (name) => PERSON_LEFT_OUT.includes(name)),
        ]),
      )
    : people;
}

/**
 * The portfolio as a list to pick from: each row without its five-day trend
 * (the activity strip covers it), its checks and measures (failingChecks
 * stays; the rest is in that project's own read) and who is on it; people
 * by name only. 27 projects read 31K characters before this (12/17).
 */
export function leanPortfolio(portfolio: Json): Json {
  const fields = fieldsSchema.safeParse(portfolio);
  const rows = listSchema.safeParse(fields.data?.["projects"]);
  if (!fields.success || !rows.success) {
    return portfolio;
  }
  return Object.fromEntries(
    Object.entries(fields.data).map(([key, value]): [string, Json] => {
      if (key === "projects") {
        return [key, rows.data.map(leanRow)];
      }
      return [key, key === "people" ? leanPeople(value) : value];
    }),
  );
}

/**
 * Who else works here. By default only the agents themselves; with `full`,
 * also what they recorded lately and the log of their calls.
 */
export function leanAgents(agents: Json, full: boolean): Json {
  if (full) {
    return agents;
  }
  const lean = without(
    agents,
    (key) => key === "recent" || key === "calls" || key === "projects",
  );
  const fields = fieldsSchema.safeParse(lean).data;
  const list = listSchema.safeParse(fields?.["agents"]).data;
  // Each agent's reach and weekly counts are in the full read.
  return fields && list
    ? {
        ...fields,
        agents: list.map((agent) =>
          without(agent, (key) => key === "projects" || key === "weeks"),
        ),
      }
    : lean;
}
