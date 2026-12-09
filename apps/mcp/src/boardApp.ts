import {
  BOUNDARY_SURFACE_WORD,
  boundarySurfaceSchema,
  STAGE_WORD,
} from "@buffalo/schema";
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { projectIdInputSchema } from "./briefMemory.js";

import { resolveBaseUrl } from "./context.js";
import { boardHtml } from "./generated/board-html.js";
import { hostedFetch } from "./hosted.js";

/**
 * The board inside the chat: an MCP App (ui:// resource rendered by the host)
 * showing the portfolio, what needs a person, and each project's open work.
 * The view model is built here, so hosts without Apps get the same picture
 * as text, and the iframe only draws and calls tools.
 *
 * Approving a request or answering a question is a person's act; this server
 * acts with an agent's key, so those open on Buffalo instead of pretending.
 */

export const BOARD_RESOURCE_URI = "ui://buffalo-projects/board.html";

const id = z.string().min(1).max(128);
const severities = [
  "critical",
  "high",
  "medium",
  "low",
  "info",
  "unrated",
] as const;
type Severity = (typeof severities)[number];

const attentionSchema = z.looseObject({
  why: z.string(),
  title: z.string(),
  loopId: z.string().nullable(),
});
const stateSchema = z.looseObject({
  stage: z.enum(["idea", "building", "live", "used", "paid"]),
  attention: z.array(attentionSchema).catch([]),
  activity: z.array(z.number()).catch([]),
  openBySeverity: z.record(z.string(), z.number()).catch({}),
  next: z.looseObject({ title: z.string() }).nullable().catch(null),
  nextStage: z
    .looseObject({
      to: z.enum(["idea", "building", "live", "used", "paid"]),
      items: z.array(z.looseObject({ done: z.boolean() })),
    })
    .nullable()
    .catch(null),
});
const portfolioSchema = z.looseObject({
  projects: z.array(
    z.looseObject({
      project: z.looseObject({
        id,
        name: z.string(),
        line: z.string().catch(""),
        status: z.enum(["active", "paused", "archived"]),
      }),
      state: stateSchema,
    }),
  ),
  people: z.record(z.string(), z.looseObject({ name: z.string() })).catch({}),
});
const crewSchema = z.looseObject({
  people: z.record(z.string(), z.looseObject({ name: z.string() })).catch({}),
  agents: z
    .array(z.looseObject({ holderId: z.string(), label: z.string() }))
    .catch([]),
});
const loopSchema = z.looseObject({
  id,
  kind: z.string(),
  needs: z.string(),
  title: z.string(),
  state: z.string(),
  openEventId: z.string(),
  severity: z.enum(severities).optional(),
  assignee: z
    .looseObject({ holderId: z.string(), label: z.string().nullable() })
    .nullable()
    .optional(),
  claim: z.looseObject({ until: z.string() }).nullable().optional(),
  run: z.unknown().optional(),
  openedAt: z.string(),
});
const briefSchema = z.looseObject({
  project: z.looseObject({ id, name: z.string() }),
  openLoops: z.array(loopSchema).catch([]),
  recent: z
    .array(
      z.looseObject({
        id: z.string(),
        data: z.unknown().nullable().optional(),
        body: z.string().nullable().optional(),
      }),
    )
    .catch([]),
});
const requestDataSchema = z.looseObject({
  surface: boundarySurfaceSchema,
  preview: z.string().url().optional(),
});

export type Condition =
  | "decide"
  | "failing"
  | "risk"
  | "stalled"
  | "moving"
  | "steady"
  | "paused"
  | "archived";

export const CONDITION_WORD: Readonly<Record<Condition, string>> = {
  decide: "Your call",
  failing: "Failing",
  risk: "At risk",
  stalled: "Stalled",
  moving: "Moving",
  steady: "Steady",
  paused: "Paused",
  archived: "Archived",
};

const CONDITION_ORDER: readonly Condition[] = [
  "decide",
  "failing",
  "risk",
  "stalled",
  "moving",
  "steady",
  "paused",
  "archived",
];

export interface BoardCall {
  readonly projectId: string;
  readonly projectName: string;
  readonly loopId: string;
  readonly kind: "request" | "question";
  readonly title: string;
  readonly surface: string | null;
  readonly preview: string | null;
  readonly href: string;
}

export interface BoardRow {
  readonly id: string;
  readonly name: string;
  readonly line: string;
  readonly condition: Condition;
  readonly stage: string;
  /** "3 to Used": what's left before the next stage, when there is one. */
  readonly toNext: string | null;
  readonly open: number;
  readonly serious: number;
  readonly nextStep: string | null;
  readonly href: string;
}

export interface BoardWork {
  readonly loopId: string;
  readonly title: string;
  readonly kind: string;
  readonly severity: Severity;
  /** Who it was handed to, in words; null when nobody holds it. */
  readonly handedTo: string | null;
  readonly held: boolean;
}

export interface BoardHand {
  readonly holderId: string;
  /** null hands it to the person themselves. */
  readonly label: string | null;
  readonly name: string;
}

export interface BoardView {
  readonly calls: readonly BoardCall[];
  readonly rows: readonly BoardRow[];
  readonly hands: readonly BoardHand[];
  readonly totals: {
    readonly projects: number;
    readonly open: number;
    readonly serious: number;
  };
}

export interface BoardProjectView {
  readonly projectId: string;
  readonly name: string;
  readonly work: readonly BoardWork[];
  readonly more: number;
  readonly href: string;
}

type PortfolioRow = z.infer<typeof portfolioSchema>["projects"][number];

export function conditionOf(row: PortfolioRow): Condition {
  if (row.project.status !== "active") {
    return row.project.status;
  }
  const why = new Set(row.state.attention.map((a) => a.why));
  if (why.has("needs-person")) {
    return "decide";
  }
  if (why.has("failing")) {
    return "failing";
  }
  if (why.has("unclaimed")) {
    return "risk";
  }
  if (why.has("quiet")) {
    return "stalled";
  }
  return row.state.activity.slice(-7).some((n) => n > 0) ? "moving" : "steady";
}

function countOpen(bySeverity: Readonly<Record<string, number>>): number {
  return severities.reduce((sum, s) => sum + (bySeverity[s] ?? 0), 0);
}

function countSerious(bySeverity: Readonly<Record<string, number>>): number {
  return (bySeverity["critical"] ?? 0) + (bySeverity["high"] ?? 0);
}

function projectHref(base: string, projectId: string): string {
  return `${base.replace(/\/+$/u, "")}/app/p/${encodeURIComponent(projectId)}`;
}

/** The board from what the record answered: pure, so it's tested without a network. */
export function boardView(input: {
  readonly portfolio: unknown;
  readonly crew: unknown;
  readonly briefs: readonly unknown[];
  readonly base: string;
}): BoardView {
  const portfolio = portfolioSchema.parse(input.portfolio);
  const crew = crewSchema.catch({ people: {}, agents: [] }).parse(input.crew);
  const requestData = new Map<string, z.infer<typeof requestDataSchema>>();
  const callLoops = new Map<string, { kind: string }>();
  for (const raw of input.briefs) {
    const brief = briefSchema.safeParse(raw).data;
    if (!brief) {
      continue;
    }
    for (const loop of brief.openLoops) {
      if (loop.needs !== "person") {
        continue;
      }
      callLoops.set(loop.id, { kind: loop.kind });
      const opened = brief.recent.find((e) => e.id === loop.openEventId);
      const data = requestDataSchema.safeParse(opened?.data).data;
      if (data) {
        requestData.set(loop.id, data);
      }
    }
  }
  const live = portfolio.projects.filter(
    (row) => row.project.status === "active",
  );
  const calls: BoardCall[] = live.flatMap((row) =>
    row.state.attention
      .filter((a) => a.why === "needs-person" && a.loopId)
      .map((a) => {
        const loopId = a.loopId ?? "";
        const data = requestData.get(loopId);
        const kind =
          callLoops.get(loopId)?.kind === "request" || data
            ? "request"
            : "question";
        return {
          projectId: row.project.id,
          projectName: row.project.name,
          loopId,
          kind,
          title: a.title,
          surface: data ? BOUNDARY_SURFACE_WORD[data.surface] : null,
          preview: data?.preview ?? null,
          href: projectHref(input.base, row.project.id),
        } satisfies BoardCall;
      }),
  );
  const rows = live
    .map((row): BoardRow => {
      const next = row.state.nextStage;
      const left = next ? next.items.filter((item) => !item.done).length : 0;
      return {
        id: row.project.id,
        name: row.project.name,
        line: row.project.line,
        condition: conditionOf(row),
        stage: STAGE_WORD[row.state.stage],
        toNext: next && left ? `${left} to ${STAGE_WORD[next.to]}` : null,
        open: countOpen(row.state.openBySeverity),
        serious: countSerious(row.state.openBySeverity),
        nextStep: row.state.next?.title ?? null,
        href: projectHref(input.base, row.project.id),
      };
    })
    .sort(
      (a, b) =>
        CONDITION_ORDER.indexOf(a.condition) -
          CONDITION_ORDER.indexOf(b.condition) ||
        b.serious - a.serious ||
        b.open - a.open ||
        a.name.localeCompare(b.name),
    );
  const nameOf = (uid: string) =>
    crew.people[uid]?.name ?? portfolio.people[uid]?.name ?? "Someone";
  const firstName = (uid: string) => nameOf(uid).split(" ")[0] ?? "Someone";
  const hands: BoardHand[] = [
    ...Object.keys(crew.people).map((uid) => ({
      holderId: uid,
      label: null,
      name: nameOf(uid),
    })),
    ...crew.agents.map((agent) => ({
      holderId: agent.holderId,
      label: agent.label,
      name: `${firstName(agent.holderId)}’s ${agent.label}`,
    })),
  ];
  return {
    calls,
    rows,
    hands,
    totals: {
      projects: rows.length,
      open: rows.reduce((sum, row) => sum + row.open, 0),
      serious: rows.reduce((sum, row) => sum + row.serious, 0),
    },
  };
}

/** One project's open work, worst first: what "Open" on a row shows. */
export function boardProjectView(input: {
  readonly brief: unknown;
  readonly crew: unknown;
  readonly base: string;
  readonly now: Date;
  readonly limit?: number;
}): BoardProjectView {
  const brief = briefSchema.parse(input.brief);
  const crew = crewSchema.catch({ people: {}, agents: [] }).parse(input.crew);
  const limit = input.limit ?? 12;
  const work = brief.openLoops
    .filter(
      (loop) =>
        (loop.kind === "finding" || loop.kind === "task") &&
        loop.needs !== "person" &&
        !loop.run,
    )
    .sort(
      (a, b) =>
        severities.indexOf(a.severity ?? "unrated") -
          severities.indexOf(b.severity ?? "unrated") ||
        b.openedAt.localeCompare(a.openedAt),
    )
    .map((loop): BoardWork => {
      const to = loop.assignee;
      const person = to ? (crew.people[to.holderId]?.name ?? "Someone") : null;
      return {
        loopId: loop.id,
        title: loop.title,
        kind: loop.kind,
        severity: loop.severity ?? "unrated",
        handedTo: to
          ? to.label
            ? `${(person ?? "Someone").split(" ")[0]}’s ${to.label}`
            : person
          : null,
        held: Boolean(
          loop.claim && Date.parse(loop.claim.until) > input.now.getTime(),
        ),
      };
    });
  return {
    projectId: brief.project.id,
    name: brief.project.name,
    work: work.slice(0, limit),
    more: Math.max(0, work.length - limit),
    href: projectHref(input.base, brief.project.id),
  };
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** The same board as text, for hosts that don't render Apps and for the model. */
export function boardText(view: BoardView): string {
  const lines = [
    `${plural(view.totals.projects, "project")} · ${view.calls.length ? `${view.calls.length} need you` : "nothing needs you"} · ${view.totals.open} open${view.totals.serious ? ` (${view.totals.serious} serious)` : ""}`,
  ];
  if (view.calls.length) {
    lines.push("", "Your call (a person answers these on Buffalo):");
    for (const call of view.calls) {
      lines.push(
        `- ${call.projectName}: ${call.title}${call.surface ? ` [${call.surface}]` : ""}${call.preview ? ` preview ${call.preview}` : ""} ${call.href}`,
      );
    }
  }
  lines.push("", "Projects:");
  for (const row of view.rows) {
    const work = row.open
      ? `${row.open} open${row.serious ? `, ${row.serious} serious` : ""}`
      : "clear";
    lines.push(
      `- ${row.name}: ${CONDITION_WORD[row.condition]} · ${row.stage}${row.toNext ? `, ${row.toNext}` : ""} · ${work}${row.nextStep ? ` · next: ${row.nextStep}` : ""}`,
    );
  }
  return lines.join("\n");
}

function workText(view: BoardProjectView): string {
  if (!view.work.length) {
    return `${view.name}: no open work.`;
  }
  return [
    `${view.name}: ${plural(view.work.length + view.more, "open item")}`,
    ...view.work.map(
      (w) =>
        `- ${w.severity === "unrated" ? w.kind : w.severity}: ${w.title}${w.handedTo ? ` (with ${w.handedTo})` : ""}`,
    ),
    ...(view.more ? [`- and ${view.more} more`] : []),
  ].join("\n");
}

async function readJson<Schema extends z.ZodType>(
  path: string,
  action: string,
  schema: Schema,
): Promise<z.output<Schema>> {
  const response = await hostedFetch(path);
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `Couldn't ${action} (${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`,
    );
  }
  return schema.parse(await response.json());
}

async function loadBoard(): Promise<BoardView> {
  const [portfolio, crew] = await Promise.all([
    readJson("/api/projects", "read the portfolio", portfolioSchema),
    readJson(
      "/api/projects/crew",
      "read who's on the projects",
      crewSchema,
    ).catch(() => null),
  ]);
  const parsed = portfolio;
  // Only projects waiting on a person need their brief: to tell a request
  // (with its surface and preview) from a question.
  const asking = parsed.projects
    .filter(
      (row) =>
        row.project.status === "active" &&
        row.state.attention.some((a) => a.why === "needs-person"),
    )
    .slice(0, 12);
  const briefs = await Promise.all(
    asking.map((row) =>
      readJson(
        `/api/projects/${encodeURIComponent(row.project.id)}`,
        "read a project",
        briefSchema,
      ).catch(() => null),
    ),
  );
  return boardView({ portfolio, crew, briefs, base: resolveBaseUrl() });
}

export function registerBoardApp(server: McpServer): void {
  registerAppTool(
    server,
    "buffalo.board",
    {
      title: "Show the board",
      description:
        "Show every project as one board the person can work from in the chat: what needs them first, then each project's condition, stage and what's left to the next one, open work and next step. Rows open to their open work, where items can be handed to a person or agent or marked done. Use it when the person asks where things stand. The text result is the same board for reading.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
      _meta: {
        ui: {
          resourceUri: BOARD_RESOURCE_URI,
          visibility: ["model", "app"],
        },
      },
    },
    async () => {
      const view = await loadBoard();
      return {
        content: [{ type: "text", text: boardText(view) }],
        structuredContent: { board: view },
      };
    },
  );

  // The board's own read of one project's open work: the app calls it when a
  // row opens. The model reads the same through buffalo.project.
  registerAppTool(
    server,
    "buffalo.board_project",
    {
      title: "Open a project on the board",
      description:
        "One project's open work, worst first, for the board's open row.",
      inputSchema: { projectId: projectIdInputSchema },
      annotations: { readOnlyHint: true },
      _meta: { ui: { visibility: ["app"] } },
    },
    async ({ projectId }) => {
      const [brief, crew] = await Promise.all([
        readJson(
          `/api/projects/${encodeURIComponent(projectId)}`,
          "read the project",
          briefSchema,
        ),
        readJson(
          "/api/projects/crew",
          "read who's on the projects",
          crewSchema,
        ).catch(() => null),
      ]);
      const view = boardProjectView({
        brief,
        crew,
        base: resolveBaseUrl(),
        now: new Date(),
      });
      return {
        content: [{ type: "text", text: workText(view) }],
        structuredContent: { project: view },
      };
    },
  );

  registerAppResource(
    server,
    "buffalo-board",
    BOARD_RESOURCE_URI,
    {
      title: "Buffalo Projects board",
      description:
        "The portfolio as one board: what needs a person, each project's condition, stage and open work, with handing on and closing in place.",
      mimeType: RESOURCE_MIME_TYPE,
      _meta: {
        ui: {
          // Self-contained: every read and write goes through this server's tools.
          csp: { connectDomains: [], resourceDomains: [] },
          prefersBorder: true,
        },
      },
    },
    async () => ({
      contents: [
        {
          uri: BOARD_RESOURCE_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: boardHtml,
        },
      ],
    }),
  );
}
