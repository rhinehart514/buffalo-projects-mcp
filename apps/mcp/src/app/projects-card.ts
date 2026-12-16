/**
 * Your projects and your teams, drawn inside the chat (Claude, ChatGPT and any
 * host with MCP Apps) when an agent reads buffalo.project or buffalo.team.
 * Everything shown arrives in a tool result: a row opens a project or a team
 * by calling the same tools through the host, and a team's value column is
 * written with buffalo.column, so the card never fetches anything itself.
 */
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import {
  JsonText,
  SITE,
  lastText,
  node,
  plural,
  shortDate,
  type Place,
} from "./card-kit.js";
import {
  handoffViews,
  readHandoffResult,
  type HandoffArgs,
  type HandoffRead,
} from "./handoffs-view.js";
import {
  onboardViews,
  readOnboard,
  type Onboard,
  type OnboardArgs,
} from "./onboard-view.js";
const STAGES = ["idea", "building", "live", "used"] as const;

const text = z.string().nullish();
const SourceSchema = z.looseObject({ kind: z.string(), label: text });
const StateSchema = z.looseObject({
  stage: text,
  quiet: z.boolean().nullish(),
  activity: z.array(z.number()).nullish(),
  sources: z.array(SourceSchema).nullish(),
  lastMovementAt: text,
  attention: z
    .array(z.looseObject({ why: text, title: text, since: text }))
    .nullish(),
  nextStage: z
    .looseObject({
      to: text,
      items: z
        .array(z.looseObject({ label: z.string(), done: z.boolean() }))
        .nullish(),
    })
    .nullish(),
  activeAgents: z.array(z.looseObject({ label: text })).nullish(),
});
const ProjectSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  line: text,
});
const PortfolioSchema = z.looseObject({
  projects: z.array(
    z.looseObject({ project: ProjectSchema, state: StateSchema.nullish() }),
  ),
});
const NowSchema = z.looseObject({
  kind: z.string(),
  what: z.string(),
  points: z.number().nullish(),
  link: text,
});
const OneSchema = z.looseObject({
  now: z.array(NowSchema).default([]),
  record: z.looseObject({
    project: ProjectSchema,
    state: StateSchema.nullish(),
    measures: z
      .looseObject({
        focus: text,
        weekEvents: z.array(z.number()).nullish(),
        health: z
          .looseObject({
            score: z.number().nullish(),
            weeks: z.array(z.number().nullable()).nullish(),
            funding: z.looseObject({ meets: z.number() }).nullish(),
          })
          .nullish(),
      })
      .nullish(),
  }),
});
const TeamsSchema = z.looseObject({
  teams: z.array(
    z.looseObject({ id: z.string(), name: z.string(), role: text }),
  ),
});
const CellValue = z.union([z.string(), z.number(), z.boolean()]).nullish();
const CellSchema = z
  .looseObject({
    kind: z.string(),
    value: CellValue,
    by: z.looseObject({ kind: z.string(), name: text, label: text }).nullish(),
  })
  .nullable();
const ColumnSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
  valueType: text,
});
const TeamRowSchema = z.looseObject({
  project: ProjectSchema,
  focus: text,
  quiet: z.boolean().nullish(),
  stage: text,
  health: z
    .looseObject({
      score: z.number().nullish(),
      urgent: z
        .array(
          z.looseObject({ fact: z.string(), points: z.number().nullish() }),
        )
        .nullish(),
    })
    .nullish(),
  weekDays: z.array(z.number()).nullish(),
  cells: z.record(z.string(), CellSchema).default({}),
});
const TeamSchema = z.looseObject({
  team: z.looseObject({ id: z.string(), name: z.string(), role: text }),
  people: z.array(z.looseObject({ name: z.string() })).default([]),
  columns: z.array(ColumnSchema).default([]),
  groupings: z
    .array(z.looseObject({ id: z.string(), name: z.string() }))
    .default([]),
  rows: z.array(TeamRowSchema),
  readings: z
    .looseObject({
      reallyWorkedOn: z.number().nullish(),
      teamWeekDays: z.array(z.number()).nullish(),
    })
    .nullish(),
  view: z
    .looseObject({
      groupingId: z.string(),
      groups: z.array(
        z.looseObject({
          group: z.string().nullable(),
          projectIds: z.array(z.string()),
        }),
      ),
    })
    .nullish(),
  // Every open handoff on the team's projects, read in the same call.
  open: z.array(z.looseObject({ projectId: z.string() })).default([]),
});
type Portfolio = z.infer<typeof PortfolioSchema>;
type Teams = z.infer<typeof TeamsSchema>;
type Team = z.infer<typeof TeamSchema>;
type TeamRow = z.infer<typeof TeamRowSchema>;
type Column = z.infer<typeof ColumnSchema>;
type One = z.infer<typeof OneSchema>;
type Row = Portfolio["projects"][number];
type State = z.infer<typeof StateSchema>;

export type Read =
  | { kind: "list"; data: Portfolio }
  | { kind: "one"; data: One }
  | { kind: "teams"; data: Teams }
  | { kind: "team"; data: Team }
  | { kind: "onboard"; data: Onboard }
  | HandoffRead;

export function readResult(result: CallToolResult): Read | null {
  const text = lastText(result);
  const handoffs = readHandoffResult(text);
  if (handoffs) return handoffs;
  // Ahead of teams and the list: an onboard read carries teams and projects too.
  const onboard = readOnboard(text);
  if (onboard) return { kind: "onboard", data: onboard };
  const one = JsonText.pipe(OneSchema).safeParse(text);
  if (one.success) return { kind: "one", data: one.data };
  const team = JsonText.pipe(TeamSchema).safeParse(text);
  if (team.success) return { kind: "team", data: team.data };
  const teams = JsonText.pipe(TeamsSchema).safeParse(text);
  if (teams.success) return { kind: "teams", data: teams.data };
  const list = JsonText.pipe(PortfolioSchema).safeParse(text);
  return list.success ? { kind: "list", data: list.data } : null;
}

/** The arguments the card passes to this server's own tools. */
type ToolArgs = HandoffArgs & {
  readonly teamId?: string;
  readonly grouping?: string;
  readonly columnId?: string;
  readonly value?: string | number | boolean | null;
};

/** A written or computed cell as a person reads it. */
function cellText(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  if (value === true) return "Yes";
  if (value === false) return "No";
  const number = z.number().safeParse(value);
  if (number.success)
    return Number.isInteger(number.data)
      ? String(number.data)
      : number.data.toFixed(1);
  return String(value);
}

const sum = (values: readonly number[] | null | undefined) =>
  (values ?? []).reduce((total, value) => total + value, 0);
const daysMoved = (values: readonly number[] | null | undefined) =>
  (values ?? []).filter((value) => value > 0).length;
const isQuiet = (state: State | null | undefined) =>
  state?.quiet === true ||
  (state?.attention ?? []).some((a) => a.why === "quiet");
/** Rows that show before "Show all". */
const FIRST_ROWS = 8;

/** Bars, one per day or week, oldest first; height relative to the busiest. */
function bars(values: readonly (number | null)[], label: string): HTMLElement {
  const strip = node("span", "bars");
  strip.setAttribute("role", "img");
  strip.setAttribute("aria-label", label);
  const top = Math.max(1, ...values.map((value) => value ?? 0));
  for (const value of values) {
    const bar = node("span", value ? "bar on" : "bar");
    bar.style.height = `${value ? Math.max(18, (value / top) * 100) : 12}%`;
    strip.append(bar);
  }
  return strip;
}

function stageChip(stage: string | null | undefined): HTMLElement {
  const known = STAGES.find((name) => name === stage) ?? "idea";
  const chip = node("span", `stage stage-${known}`, known);
  chip.title = `Stage: ${known}`;
  return chip;
}

/** What a person reads under the name: the one fact that matters most. */
function rowFact(state: State | null | undefined): string {
  const attention = state?.attention?.[0];
  if (attention?.why === "quiet") {
    const since = shortDate(attention.since);
    return since ? `Quiet since ${since}` : "Quiet for two weeks";
  }
  if (attention?.title) return attention.title;
  const days = daysMoved(state?.activity);
  if (days > 0)
    return `Moved on ${days} of the last ${state?.activity?.length ?? 14} days`;
  const sources = state?.sources?.length ?? 0;
  return sources === 0
    ? "Nothing connected yet"
    : `${plural(sources, "source")}, nothing read yet`;
}

export function startProjectsApp(): App {
  const app = new App({ name: "Buffalo Projects", version: "1.2.0" });
  const root = document.getElementById("root")!;
  const status = document.getElementById("status")!;
  let connected = false;
  let generation = 0;
  /** Where Back goes: each entry redraws a view the person came from. */
  const trail: Place[] = [];

  function message(value: string, error = false): void {
    status.textContent = value;
    status.dataset["error"] = String(error);
  }

  function link(label: string, url: string, className = "link"): HTMLElement {
    const anchor = node("a", className, label);
    anchor.href = url;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.addEventListener("click", (event) => {
      if (!connected) return;
      event.preventDefault();
      void app
        .openLink({ url }, { timeout: 20_000 })
        .catch(() => message(`Open ${url} in your browser.`, true));
    });
    return anchor;
  }

  function header(title: string, meta: string): HTMLElement {
    const head = node("header");
    head.append(node("h1", "", title), node("p", "meta", meta));
    return head;
  }

  function backButton(): HTMLElement | null {
    const last = trail[trail.length - 1];
    if (!last) return null;
    const back = node("button", "back", last.label);
    back.type = "button";
    back.addEventListener("click", () => {
      generation++;
      message("");
      trail.pop()?.draw();
    });
    return back;
  }

  function show(...nodes: (HTMLElement | null)[]): void {
    root.replaceChildren(...nodes.filter((n): n is HTMLElement => n !== null));
  }

  function footer(
    text = "Read from each project's own sources. Private to you.",
  ): HTMLElement {
    const foot = node("footer");
    foot.append(
      node("span", "meta", text),
      link("Open Projects", `${SITE}/projects`),
    );
    return foot;
  }

  /** Call one of this server's tools through the host: its result, or the error it gave. */
  async function attempt(
    name: string,
    args: ToolArgs | OnboardArgs,
  ): Promise<{ result: CallToolResult | null; error: string | null }> {
    // A first result can arrive before the handshake settles: wait for it.
    if (!(await ready)) return { result: null, error: null };
    try {
      const result = await app.callServerTool(
        { name, arguments: { ...args } },
        { timeout: 30_000 },
      );
      if (!result.isError) return { result, error: null };
      const said = lastText(result).trim();
      // A plain sentence is worth showing; JSON or a stack is not.
      return {
        result: null,
        error: said && said.length <= 240 && !/^[[{]/u.test(said) ? said : null,
      };
    } catch {
      return { result: null, error: null };
    }
  }

  /** Call one of this server's tools through the host; null when it fails. */
  async function call(
    name: string,
    args: ToolArgs,
  ): Promise<CallToolResult | null> {
    return (await attempt(name, args)).result;
  }

  /**
   * Open another view by reading it through the host. The view the person is
   * on goes onto the trail, so Back returns to it.
   */
  async function open(
    name: string,
    args: ToolArgs,
    what: string,
    from: Place | null,
  ): Promise<void> {
    if (!connected) {
      message(`Ask your agent to read ${what}.`, true);
      return;
    }
    const mine = ++generation;
    root.setAttribute("aria-busy", "true");
    message(`Reading ${what}…`);
    const result = await call(name, args);
    if (mine !== generation) return;
    root.setAttribute("aria-busy", "false");
    const read = result ? readResult(result) : null;
    if (!read) {
      message(
        `Couldn't read ${what}. Ask your agent to read it instead.`,
        true,
      );
      return;
    }
    message("");
    if (from) trail.push(from);
    draw(read);
  }

  const handoffs = handoffViews({
    app,
    connected: () => connected,
    call,
    open,
    message,
    link,
    header,
    backButton,
    show,
    trail,
  });

  const onboard = onboardViews({
    connected: () => connected,
    attempt,
    open,
    message,
    link,
    header,
    backButton,
    show,
    footer,
  });

  function draw(read: Read): void {
    if (read.kind === "list") renderList(read.data);
    else if (read.kind === "one") renderOne(read.data);
    else if (read.kind === "teams") renderTeams(read.data);
    else if (read.kind === "team") renderTeam(read.data);
    else if (read.kind === "onboard") onboard.draw(read.data);
    else handoffs.draw(read);
  }

  function renderList(data: Portfolio): void {
    // Busiest first: days moved, then how much moved; quiet ones last.
    const rank = (row: Row) =>
      isQuiet(row.state)
        ? -1
        : daysMoved(row.state?.activity) * 10_000 + sum(row.state?.activity);
    const rows = [...data.projects].sort((a, b) => rank(b) - rank(a));
    const moving = rows.filter(
      (row) => !isQuiet(row.state) && daysMoved(row.state?.activity) > 0,
    ).length;
    const live = rows.filter((row) =>
      ["live", "used"].includes(row.state?.stage ?? ""),
    ).length;
    const here = { label: "All projects", draw: () => renderList(data) };
    show(
      backButton(),
      header(
        "Your projects",
        rows.length === 0
          ? "None yet"
          : `${plural(rows.length, "project")} · ${moving} moved in two weeks · ${live} live`,
      ),
    );
    if (rows.length === 0) {
      const empty = node("section", "empty");
      empty.append(
        node(
          "p",
          "",
          "Ask your agent to bring your projects in: it names your repos and their last twelve weeks are read now.",
        ),
        link("Start one on Buffalo Projects", `${SITE}/projects`, "button"),
      );
      root.append(empty);
      return;
    }
    const ol = node("ol", "rows");
    const item = (row: Row) =>
      projectRow({
        id: row.project.id,
        name: row.project.name,
        stage: row.state?.stage,
        line: row.project.line,
        fact: rowFact(row.state),
        quiet: isQuiet(row.state),
        strip: row.state?.activity ?? [],
        stripLabel: (n, of) => `Moved on ${n} of the last ${of} days`,
        from: here,
      });
    for (const row of rows.slice(0, FIRST_ROWS)) ol.append(item(row));
    root.append(ol);
    root.append(...showAll(rows, ol, item));
    root.append(footer());
  }

  function showAll<T>(
    rows: readonly T[],
    ol: HTMLElement,
    item: (row: T) => HTMLElement,
  ): HTMLElement[] {
    if (rows.length <= FIRST_ROWS) return [];
    const more = node("button", "more", `Show all ${rows.length}`);
    more.type = "button";
    more.addEventListener("click", () => {
      for (const row of rows.slice(FIRST_ROWS)) ol.append(item(row));
      more.remove();
    });
    return [more];
  }

  interface ProjectRowInput {
    readonly id: string;
    readonly name: string;
    readonly stage: string | null | undefined;
    readonly line?: string | null | undefined;
    readonly fact: string;
    readonly quiet: boolean;
    readonly strip: readonly number[];
    readonly stripLabel: (moved: number, of: number) => string;
    readonly score?: number | null | undefined;
    readonly waiting?: number;
    readonly from: Place;
    readonly extra?: HTMLElement | null;
  }

  function projectRow(input: ProjectRowInput): HTMLElement {
    const item = node("li", "item");
    item.dataset["projectId"] = input.id;
    const button = node("button", "row");
    button.type = "button";
    if (input.quiet) button.dataset["quiet"] = "true";
    const name = node("span", "name");
    name.append(node("span", "title", input.name), stageChip(input.stage));
    if (input.waiting)
      name.append(
        node("span", "waiting", `${plural(input.waiting, "handoff")} waiting`),
      );
    const body = node("span", "body");
    body.append(name);
    if (input.line) body.append(node("span", "line", input.line));
    body.append(node("span", "fact", input.fact));
    const side = node("span", "side");
    side.append(
      bars(
        input.strip,
        input.stripLabel(daysMoved(input.strip), input.strip.length),
      ),
    );
    if (input.score !== undefined) {
      const score = node("span", "score");
      score.append(
        node(
          "span",
          "",
          input.score === null ? "—" : String(Math.round(input.score)),
        ),
        node("span", "score-label", "health"),
      );
      side.append(score);
    }
    button.append(body, side);
    button.setAttribute("aria-label", `Open ${input.name}`);
    button.addEventListener(
      "click",
      () =>
        void open(
          "buffalo.project",
          { projectId: input.id },
          input.name,
          input.from,
        ),
    );
    item.append(button);
    if (input.extra) item.append(input.extra);
    return item;
  }

  function renderOne(data: One): void {
    const { project, state, measures } = data.record;
    const nodes: (HTMLElement | null)[] = [backButton()];
    const head = header(project.name, project.line ?? "");
    head.querySelector("h1")!.append(stageChip(state?.stage));
    nodes.push(head);

    const score = measures?.health?.score;
    const weeks = measures?.weekEvents ?? [];
    const stats = node("section", "stats");
    const health = node("div", "stat");
    health.append(
      node("span", "label", "Health"),
      node(
        "span",
        "number",
        score === null || score === undefined ? "—" : String(Math.round(score)),
      ),
    );
    if (measures?.health?.weeks?.length)
      health.append(
        bars(measures.health.weeks, "Health score, last twelve weeks"),
      );
    const activity = node("div", "stat");
    activity.append(
      node("span", "label", "Weeks it moved, of 12"),
      node("span", "number", String(daysMoved(weeks))),
      bars(
        weeks,
        `Moved in ${daysMoved(weeks)} of the last ${weeks.length} weeks`,
      ),
    );
    stats.append(health, activity);
    nodes.push(stats);
    if (measures?.focus) nodes.push(node("p", "focus", measures.focus));
    nodes.push(
      handoffs.entry(project.id, project.name, {
        label: project.name,
        draw: () => renderOne(data),
      }),
    );
    const meets = measures?.health?.funding?.meets ?? 0;
    if (meets > 0) {
      const funding = node("p", "focus");
      funding.append(
        `Its company facts meet ${plural(meets, "open funding program")}. `,
        link("See them", `${SITE}/funding`),
      );
      nodes.push(funding);
    }

    if (data.now.length > 0) {
      const section = node("section");
      section.append(node("h2", "", "Now"));
      const ol = node("ol", "now");
      for (const item of data.now) {
        const li = node("li", `now-${item.kind}`);
        li.append(node("span", "", item.what));
        if (item.points)
          li.append(
            node("span", "points", `−${Math.round(item.points)} health`),
          );
        if (item.link) li.append(link("Open", item.link));
        ol.append(li);
      }
      section.append(ol);
      nodes.push(section);
    }

    const next = state?.nextStage;
    if (next?.to && next.items?.length) {
      const section = node("section");
      section.append(node("h2", "", `To reach ${next.to}`));
      const ul = node("ul", "checks");
      for (const item of next.items) {
        const li = node("li", item.done ? "done" : "", item.label);
        li.setAttribute(
          "aria-label",
          `${item.done ? "Done" : "Not yet"}: ${item.label}`,
        );
        ul.append(li);
      }
      section.append(ul);
      nodes.push(section);
    }

    const sources = state?.sources ?? [];
    if (sources.length > 0) {
      const section = node("section");
      section.append(node("h2", "", "Sources"));
      const ul = node("ul", "sources");
      for (const source of sources)
        ul.append(node("li", "", `${source.kind} · ${source.label ?? ""}`));
      section.append(ul);
      nodes.push(section);
    }
    nodes.push(footer("Read from its own sources."));
    show(...nodes);
  }

  function renderTeams(data: Teams): void {
    const here = { label: "Your teams", draw: () => renderTeams(data) };
    show(
      backButton(),
      header(
        "Your teams",
        data.teams.length === 0
          ? "None yet"
          : plural(data.teams.length, "team"),
      ),
    );
    if (data.teams.length === 0) {
      const empty = node("section", "empty");
      empty.append(
        node(
          "p",
          "",
          "A team is started by a person on Buffalo Projects: one table of everyone's projects, kept true from their sources.",
        ),
        link("Start a team", `${SITE}/projects`, "button"),
      );
      root.append(empty);
      return;
    }
    const ol = node("ol", "rows");
    for (const team of data.teams) {
      const li = node("li");
      const button = node("button", "row");
      button.type = "button";
      const body = node("span", "body");
      body.append(
        node("span", "title", team.name),
        node(
          "span",
          "fact",
          team.role === "owner" ? "You own it" : "You're on it",
        ),
      );
      button.append(body, node("span", "chev", "›"));
      button.setAttribute("aria-label", `Open ${team.name}`);
      button.addEventListener(
        "click",
        () => void open("buffalo.team", { teamId: team.id }, team.name, here),
      );
      li.append(button);
      ol.append(li);
    }
    root.append(ol, footer());
  }

  function renderTeam(data: Team): void {
    const here = { label: data.team.name, draw: () => renderTeam(data) };
    const waiting = new Map<string, number>();
    for (const handoff of data.open) {
      waiting.set(handoff.projectId, (waiting.get(handoff.projectId) ?? 0) + 1);
    }
    const rowsById = new Map(data.rows.map((row) => [row.project.id, row]));
    const really = data.readings?.reallyWorkedOn;
    const teamWeeks = data.readings?.teamWeekDays ?? [];
    const quiet = data.rows.filter((row) => row.quiet).length;
    const nodes: (HTMLElement | null)[] = [
      backButton(),
      header(
        data.team.name,
        `${plural(data.people.length, "person", "people")} · ${plural(data.rows.length, "project")}${quiet ? ` · ${quiet} quiet` : ""}`,
      ),
    ];
    if (data.rows.length > 0) {
      const stats = node("section", "stats");
      const focus = node("div", "stat");
      focus.append(
        node("span", "label", "Really working on"),
        node(
          "span",
          "number",
          really === null || really === undefined ? "—" : really.toFixed(1),
        ),
        node("span", "label", "projects, from days with progress in 28"),
      );
      const days = node("div", "stat");
      days.append(
        node("span", "label", "Days with progress, 12 weeks"),
        node("span", "number", String(sum(teamWeeks))),
        bars(
          teamWeeks,
          `Days with progress on any project, each of the last ${teamWeeks.length} weeks`,
        ),
      );
      stats.append(focus, days);
      nodes.push(stats);
    }
    if (data.groupings.length > 0) {
      const views = node("div", "views");
      views.setAttribute("role", "group");
      views.setAttribute("aria-label", "Saved views");
      const current = data.view?.groupingId ?? null;
      for (const choice of [{ id: null, name: "All" }, ...data.groupings]) {
        const chip = node("button", "view", choice.name);
        chip.type = "button";
        chip.setAttribute("aria-pressed", String(choice.id === current));
        chip.addEventListener("click", () => {
          if (choice.id === current) return;
          void open(
            "buffalo.team",
            choice.id
              ? { teamId: data.team.id, grouping: choice.id }
              : { teamId: data.team.id },
            choice.name,
            null,
          );
        });
        views.append(chip);
      }
      nodes.push(views);
    }
    if (data.rows.length === 0) {
      const empty = node("section", "empty");
      empty.append(
        node(
          "p",
          "",
          "No projects on this team yet. A teammate adds theirs from Projects on Buffalo Projects.",
        ),
      );
      nodes.push(empty);
    }
    const item = (row: TeamRow) =>
      projectRow({
        id: row.project.id,
        name: row.project.name,
        stage: row.stage,
        fact: row.quiet
          ? (row.focus ?? "Quiet for two weeks or more")
          : (row.health?.urgent?.[0]?.fact ?? row.focus ?? ""),
        quiet: row.quiet === true,
        strip: row.weekDays ?? [],
        stripLabel: (n, of) => `Moved in ${n} of the last ${of} weeks`,
        score: row.health ? (row.health.score ?? null) : undefined,
        waiting: waiting.get(row.project.id) ?? 0,
        from: here,
        extra: cells(data, row),
      });
    const groups = data.view?.groups ?? [
      { group: null, projectIds: data.rows.map((row) => row.project.id) },
    ];
    for (const group of groups) {
      const rows = group.projectIds.flatMap((id) => {
        const row = rowsById.get(id);
        return row ? [row] : [];
      });
      if (rows.length === 0) continue;
      if (data.view) nodes.push(node("h2", "", group.group ?? "No value"));
      const ol = node("ol", "rows");
      for (const row of rows.slice(0, FIRST_ROWS)) ol.append(item(row));
      nodes.push(ol, ...showAll(rows, ol, item));
    }
    nodes.push(
      footer("Read from each project's own sources. Seen only by this team."),
    );
    show(...nodes);
  }

  /** The team's columns for one project: formulas read, values written in place. */
  function cells(data: Team, row: TeamRow): HTMLElement | null {
    if (data.columns.length === 0) return null;
    const line = node("div", "cells");
    for (const column of data.columns) {
      const cell = row.cells[column.id] ?? null;
      if (column.kind !== "value") {
        const chip = node("span", "cell");
        chip.append(
          node("span", "cell-name", column.name),
          cellText(cell?.value),
        );
        line.append(chip);
        continue;
      }
      const chip = node("button", "cell editable");
      chip.type = "button";
      chip.append(
        node("span", "cell-name", column.name),
        cellText(cell?.value),
      );
      const who = cell?.by?.label ?? cell?.by?.name;
      chip.title = who ? `Written by ${who}` : `Write ${column.name}`;
      chip.setAttribute(
        "aria-label",
        `${column.name}: ${cellText(cell?.value)}${who ? `, written by ${who}` : ""}. Edit`,
      );
      chip.addEventListener("click", () =>
        chip.replaceWith(editor(data, row, column, cell?.value ?? null)),
      );
      line.append(chip);
    }
    return line;
  }

  function editor(
    data: Team,
    row: TeamRow,
    column: Column,
    value: string | number | boolean | null,
  ): HTMLElement {
    const form = node("form", "cell-edit");
    const label = node("label", "cell-name", column.name);
    const field =
      column.valueType === "yes-no" ? node("select") : node("input");
    field.id = `edit-${column.id}-${row.project.id}`;
    label.htmlFor = field.id;
    if (field instanceof HTMLSelectElement) {
      for (const [option, shown] of [
        ["", "—"],
        ["true", "Yes"],
        ["false", "No"],
      ]) {
        const choice = node("option", "", shown);
        choice.value = option ?? "";
        field.append(choice);
      }
      field.value = value === null ? "" : String(value);
    } else {
      field.type = column.valueType === "number" ? "number" : "text";
      if (field.type === "number") field.step = "any";
      field.value = value === null ? "" : String(value);
    }
    const save = node("button", "save", "Save");
    save.type = "submit";
    const note = node("span", "meta", "Shows as your agent's, with your name.");
    form.append(label, field, save, note);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const raw = field.value.trim();
      if (raw === "") {
        void write(data, row, column, null, save);
        return;
      }
      if (column.valueType === "number") {
        const number = Number(raw);
        if (!Number.isFinite(number)) {
          message(`${column.name} takes a number.`, true);
          return;
        }
        void write(data, row, column, number, save);
        return;
      }
      void write(
        data,
        row,
        column,
        column.valueType === "yes-no" ? raw === "true" : raw,
        save,
      );
    });
    form.addEventListener("keydown", (event) => {
      if (event.key === "Escape") renderTeam(data);
    });
    queueMicrotask(() => field.focus());
    return form;
  }

  async function write(
    data: Team,
    row: TeamRow,
    column: Column,
    value: string | number | boolean | null,
    save: HTMLButtonElement,
  ): Promise<void> {
    save.disabled = true;
    save.textContent = "Saving…";
    const done = await call("buffalo.column", {
      teamId: data.team.id,
      columnId: column.id,
      projectId: row.project.id,
      value,
    });
    if (!done) {
      save.disabled = false;
      save.textContent = "Save";
      message(
        `Couldn't save ${column.name}. Ask your agent to write it.`,
        true,
      );
      return;
    }
    message(`Saved ${column.name} for ${row.project.name}.`);
    // Read the table again so every cell shows what the record holds now.
    const fresh = await call(
      "buffalo.team",
      data.view
        ? { teamId: data.team.id, grouping: data.view.groupingId }
        : { teamId: data.team.id },
    );
    const read = fresh ? readResult(fresh) : null;
    renderTeam(read?.kind === "team" ? read.data : data);
  }

  function receive(result: CallToolResult): void {
    generation++;
    trail.length = 0;
    root.setAttribute("aria-busy", "false");
    if (result.isError) {
      message("Your agent's read didn't go through. Its reply says why.", true);
      return;
    }
    const read = readResult(result);
    if (!read) {
      message("Nothing to show here. Your agent's reply has the read.", true);
      return;
    }
    message("");
    // Draw once the handshake settles, so the card knows what the host offers.
    const mine = generation;
    void ready.then(() => {
      if (mine === generation) draw(read);
    });
  }

  function hostContext(context: McpUiHostContext): void {
    if (context.theme) applyDocumentTheme(context.theme);
    if (context.styles?.variables)
      applyHostStyleVariables(context.styles.variables);
  }
  app.ontoolinput = () => {
    root.setAttribute("aria-busy", "true");
    message("Reading…");
  };
  app.ontoolresult = (result) =>
    receive({ ...result, content: result.content ?? [] });
  app.ontoolcancelled = () => message("The read was cancelled.", true);
  app.onhostcontextchanged = hostContext;
  const ready = app.connect(undefined, { timeout: 20_000 }).then(
    () => {
      connected = true;
      const context = app.getHostContext();
      if (context) hostContext(context);
      return true;
    },
    () => {
      message(
        "This host can't show the card. Your agent's reply has the read.",
        true,
      );
      return false;
    },
  );
  return app;
}

if (typeof document !== "undefined" && document.getElementById("root"))
  startProjectsApp();
