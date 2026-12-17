import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { resolveBaseUrl } from "./context.js";
import { content } from "./format.js";
import { call, projectIdInputSchema, type Json } from "./hosted.js";
import { busiestRow } from "./lean.js";
import { nowOf, nowSummary, type NowItem } from "./nowRead.js";

/**
 * buffalo.now: the first call of a session, small enough to hold. What waits
 * on this agent and its person across every project, the facts about the
 * project that moved most, and what is new in the person's week. It composes
 * reads the other tools already make and writes nothing.
 */

export const NOW_TOOL_NAMES = ["buffalo.now"] as const;

/** Handoffs listed before the answer says how many more there are. */
const HANDOFF_LIMIT = 5;

const portfolioRead = z.looseObject({
  projects: z
    .array(
      z.looseObject({
        project: z.looseObject({ id: z.string(), name: z.string() }),
        state: z
          .looseObject({ activity: z.array(z.number()).optional() })
          .optional(),
      }),
    )
    .default([]),
});

const handoffRead = z.looseObject({
  projectId: z.string().optional(),
  ask: z.string().optional(),
  next: z.string().optional(),
  link: z.string().optional(),
});

const handoffsRead = z.looseObject({
  waiting: z.array(handoffRead).default([]),
  forYourPerson: z.array(handoffRead).default([]),
});

const weekRead = z.looseObject({
  since: z.string().nullable().default(null),
  searches: z
    .array(
      z.looseObject({
        rows: z.array(z.looseObject({ firstSeenAt: z.string() })).default([]),
      }),
    )
    .default([]),
  savedChanges: z.array(z.json()).default([]),
  applications: z.array(z.json()).default([]),
});

const fundingRead = z.looseObject({
  programs: z
    .array(
      z.looseObject({
        id: z.string(),
        name: z.string(),
        deadline: z.string().nullable().default(null),
        status: z.string().optional(),
        fit: z.string(),
        sourceUrl: z.string().nullable().default(null),
        submitted: z.boolean().default(false),
      }),
    )
    .default([]),
});

/**
 * The open program closing soonest that the project's facts meet and nobody
 * on it applied to yet: its organizer's own deadline, with their page.
 */
function soonestOf(raw: Json | null, projectId: string): NowItem | null {
  const programs = fundingRead.safeParse(raw).data?.programs ?? [];
  const soonest = programs
    .filter(
      (program) =>
        program.fit === "open" &&
        program.status === "deadline" &&
        !program.submitted &&
        program.deadline !== null,
    )
    .sort((a, b) => (a.deadline ?? "").localeCompare(b.deadline ?? ""))
    .at(0);
  return soonest
    ? {
        kind: "open",
        what: `Of the programs open to this project, ${soonest.name} closes soonest: ${soonest.deadline}, by its organizer's page`,
        call: `buffalo.funding { projectId: "${projectId}", programId: "${soonest.id}" }`,
        link: soonest.sourceUrl,
      }
    : null;
}

export interface NowWeek {
  /** Saved searches the person keeps. */
  readonly searches: number;
  /** Rows first published after their last look (all of them on a first look). */
  readonly new: number;
  /** Things they saved whose listing changed or came down. */
  readonly savedChanges: number;
  /** Jobs whose apply link they opened. */
  readonly applications: number;
}

export interface NowAnswer {
  readonly now: readonly NowItem[];
  /** The project the facts in `now` are about; null with no project. */
  readonly project: { readonly id: string; readonly name: string } | null;
  readonly projects: number;
  /** Null when this key may not read the person's week. */
  readonly week: NowWeek | null;
  readonly next: string;
}

function weekOf(raw: Json | null): NowWeek | null {
  const week = weekRead.safeParse(raw).data;
  if (!week) {
    return null;
  }
  const rows = week.searches.flatMap((search) => search.rows);
  const { since } = week;
  return {
    searches: week.searches.length,
    new: since
      ? rows.filter((row) => row.firstSeenAt > since).length
      : rows.length,
    savedChanges: week.savedChanges.length,
    applications: week.applications.length,
  };
}

/**
 * The first answer, from reads already made: every handoff that is this
 * agent's move or its person's (any project), then the focus project's own
 * facts. Pure, so the protocol test reads it without a network.
 */
export function nowAnswer(input: {
  readonly site: string;
  readonly portfolio: Json | null;
  readonly handoffs: Json | null;
  readonly week: Json | null;
  /** The project the facts are about, its record and its funding read. */
  readonly focus: {
    readonly id: string;
    readonly record: Json;
    readonly funding?: Json | null;
  } | null;
}): NowAnswer {
  const rows = portfolioRead.safeParse(input.portfolio).data?.projects ?? [];
  const nameOf = new Map(rows.map((row) => [row.project.id, row.project.name]));
  const on = (projectId: string | undefined) => {
    const name = nameOf.get(projectId ?? "");
    return name ? ` (${name})` : "";
  };
  const read = handoffsRead.safeParse(input.handoffs).data;
  const moves = [
    ...(read?.waiting ?? []).map(
      (item): NowItem => ({
        kind: "your-move",
        what: `${item.ask ?? "A handoff"}${on(item.projectId)}`,
        call: item.next ?? null,
      }),
    ),
    ...(read?.forYourPerson ?? []).map(
      (item): NowItem => ({
        kind: "your-person",
        what: `${item.ask ?? "A handoff"}${on(item.projectId)}`,
        call: null,
        link: item.link ?? null,
      }),
    ),
  ];
  const focus = input.focus;
  const week = weekOf(input.week);
  const project = focus
    ? { id: focus.id, name: nameOf.get(focus.id) ?? focus.id }
    : null;
  return {
    now: [
      ...moves.slice(0, HANDOFF_LIMIT),
      // Handoffs are already listed for every project, so none are passed here.
      ...(focus ? nowOf(focus.id, focus.record, null) : []),
      ...(focus ? [soonestOf(focus.funding ?? null, focus.id)] : []).filter(
        (item) => item !== null,
      ),
    ],
    project,
    projects: rows.length,
    week,
    next: nextOf({
      site: input.site,
      project,
      more: moves.length - HANDOFF_LIMIT,
      week,
    }),
  };
}

function nextOf(input: {
  readonly site: string;
  readonly project: NowAnswer["project"];
  readonly more: number;
  readonly week: NowWeek | null;
}): string {
  const { project, week } = input;
  const lines = [
    input.more > 0
      ? `${input.more} more handoffs wait: buffalo.handoffs.`
      : null,
    project
      ? `The facts above are about ${project.name}: buffalo.project { projectId: "${project.id}" } reads its record, and buffalo.project with no arguments lists the rest.`
      : `No project reaches this key yet. One sentence starts one as an idea, and a repo or site starts one already read: buffalo.onboard with what your person has, then buffalo.start with what they pick, or ${input.site}/projects.`,
    week && week.new + week.savedChanges > 0
      ? `Their week has ${week.new} new for their saved searches and ${week.savedChanges} changed on what they saved: buffalo.week.`
      : null,
    week && week.searches === 0
      ? "They follow no jobs or events search yet: search_jobs and search_events read what is open in Buffalo today."
      : null,
  ];
  return lines.filter((line) => line !== null).join(" ");
}

export function registerNowTool(server: McpServer): void {
  const schema = z
    .object({
      projectId: projectIdInputSchema
        .describe(
          "Read the facts about this project instead of the one that moved most.",
        )
        .optional(),
    })
    .strict();
  server.registerTool(
    "buffalo.now",
    {
      title: "What needs you now",
      description:
        "Call this first in a session. One short answer across everything your person has on Buffalo Projects. `now`, also as text before the JSON, in order: handoffs that are your move (each with its exact next call), what waits on your person (give them the link), then facts about one project (`project`: the one that moved most, or the projectId you pass): a repository nothing was read from, what costs its health score most, how many funding programs are open to it, and the one closing soonest with its organizer's page. `week`: how many rows are new for the jobs and events searches they saved, how many saved things changed, and how many applications they track (null when this key may not read their week). `next` names the calls that go deeper. Facts and calls, never advice. Reads only.",
      inputSchema: schema.shape,
      annotations: { readOnlyHint: true },
    },
    async (rawInput) => {
      const { projectId } = schema.parse(rawInput);
      // Each read is someone's whole answer elsewhere; here a missed one
      // leaves its part out and never fails the first call.
      const [portfolio, handoffs, week] = await Promise.all([
        call("/api/projects", "read your projects").catch(() => null),
        call("/api/handoffs", "read your handoffs").catch(() => null),
        call("/api/week", "read your person's week").catch(() => null),
      ]);
      const focusId =
        projectId ??
        busiestRow(portfolioRead.safeParse(portfolio).data?.projects ?? [])
          ?.project.id;
      const [record, funding] = focusId
        ? await Promise.all([
            call(`/api/projects/${focusId}`, "read the project").catch(
              () => null,
            ),
            call(`/api/projects/${focusId}/funding`, "read funding").catch(
              () => null,
            ),
          ])
        : [null, null];
      const answer = nowAnswer({
        site: resolveBaseUrl().replace(/\/+$/u, ""),
        portfolio,
        handoffs,
        week,
        focus: focusId && record ? { id: focusId, record, funding } : null,
      });
      return content(answer, `${nowSummary(answer.now)}\n${answer.next}`);
    },
  );
}
