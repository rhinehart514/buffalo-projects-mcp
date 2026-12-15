/**
 * Your projects, drawn inside the chat (Claude, ChatGPT and any host with MCP
 * Apps) when an agent reads buffalo.project. Everything shown arrives in the
 * tool's own result; a row opens one project by calling buffalo.project again
 * through the host, so the card never fetches anything itself.
 */
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

const SITE = "https://buffaloprojects.com";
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
type Portfolio = z.infer<typeof PortfolioSchema>;
type One = z.infer<typeof OneSchema>;
type Row = Portfolio["projects"][number];
type State = z.infer<typeof StateSchema>;

/** The tool's JSON is the last text block; a summary line may come first. */
export function readResult(
  result: CallToolResult,
): { kind: "list"; data: Portfolio } | { kind: "one"; data: One } | null {
  const blocks = (result.content ?? []).filter((block) => block.type === "text");
  const last = blocks[blocks.length - 1];
  if (!last || last.type !== "text") return null;
  let json: unknown;
  try {
    json = JSON.parse(last.text);
  } catch {
    return null;
  }
  const one = OneSchema.safeParse(json);
  if (one.success) return { kind: "one", data: one.data };
  const list = PortfolioSchema.safeParse(json);
  return list.success ? { kind: "list", data: list.data } : null;
}

function node<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  content = "",
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content) element.textContent = content;
  return element;
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

function shortDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const sum = (values: readonly number[] | null | undefined) =>
  (values ?? []).reduce((total, value) => total + value, 0);
const daysMoved = (values: readonly number[] | null | undefined) =>
  (values ?? []).filter((value) => value > 0).length;
const isQuiet = (state: State | null | undefined) =>
  state?.quiet === true || (state?.attention ?? []).some((a) => a.why === "quiet");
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
  if (days > 0) return `Moved on ${days} of the last ${state?.activity?.length ?? 14} days`;
  const sources = state?.sources?.length ?? 0;
  return sources === 0
    ? "Nothing connected yet"
    : `${plural(sources, "source")}, nothing read yet`;
}

export function startProjectsApp(): App {
  const app = new App({ name: "Buffalo Projects", version: "1.0.0" });
  const root = document.getElementById("root")!;
  const status = document.getElementById("status")!;
  let connected = false;
  let list: Portfolio | null = null;
  let generation = 0;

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

  function renderList(data: Portfolio): void {
    list = data;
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
    root.replaceChildren(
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
    for (const row of rows.slice(0, FIRST_ROWS)) ol.append(renderRow(row));
    root.append(ol);
    if (rows.length > FIRST_ROWS) {
      const more = node("button", "more", `Show all ${rows.length}`);
      more.type = "button";
      more.addEventListener("click", () => {
        for (const row of rows.slice(FIRST_ROWS)) ol.append(renderRow(row));
        more.remove();
      });
      root.append(more);
    }
    root.append(footer());
  }

  function renderRow(row: Row): HTMLElement {
    const item = node("li");
    const button = node("button", "row");
    button.type = "button";
    if (isQuiet(row.state)) button.dataset["quiet"] = "true";
    const name = node("span", "name");
    name.append(node("span", "title", row.project.name), stageChip(row.state?.stage));
    const fact = node("span", "fact", rowFact(row.state));
    const body = node("span", "body");
    body.append(name);
    if (row.project.line) body.append(node("span", "line", row.project.line));
    body.append(fact);
    const activity = row.state?.activity ?? [];
    button.append(
      body,
      bars(activity, `Moved on ${daysMoved(activity)} of the last ${activity.length} days`),
    );
    button.setAttribute("aria-label", `Open ${row.project.name}`);
    button.addEventListener("click", () => void openProject(row.project.id, row.project.name));
    item.append(button);
    return item;
  }

  function footer(): HTMLElement {
    const foot = node("footer");
    foot.append(
      node("span", "meta", "Read from each project's own sources. Private to you."),
      link("Open Projects", `${SITE}/projects`),
    );
    return foot;
  }

  async function openProject(projectId: string, name: string): Promise<void> {
    if (!connected) {
      message("Ask your agent to read this project.", true);
      return;
    }
    const mine = ++generation;
    root.setAttribute("aria-busy", "true");
    message(`Reading ${name}…`);
    try {
      const result = await app.callServerTool(
        { name: "buffalo.project", arguments: { projectId } },
        { timeout: 30_000 },
      );
      if (mine !== generation) return;
      const read = result.isError ? null : readResult(result);
      if (read?.kind !== "one") {
        message(`Couldn't read ${name}. Ask your agent to read it instead.`, true);
        return;
      }
      message("");
      renderOne(read.data);
    } catch {
      if (mine === generation)
        message(`Couldn't read ${name}. Ask your agent to read it instead.`, true);
    } finally {
      if (mine === generation) root.setAttribute("aria-busy", "false");
    }
  }

  function renderOne(data: One): void {
    const { project, state, measures } = data.record;
    const nodes: HTMLElement[] = [];
    if (list) {
      const back = node("button", "back", "All projects");
      back.type = "button";
      back.addEventListener("click", () => {
        generation++;
        message("");
        if (list) renderList(list);
      });
      nodes.push(back);
    }
    const head = header(project.name, project.line ?? "");
    head.querySelector("h1")!.append(stageChip(state?.stage));
    nodes.push(head);

    const score = measures?.health?.score;
    const weeks = measures?.weekEvents ?? [];
    const stats = node("section", "stats");
    const health = node("div", "stat");
    health.append(
      node("span", "label", "Health"),
      node("span", "number", score === null || score === undefined ? "—" : String(Math.round(score))),
    );
    if (measures?.health?.weeks?.length)
      health.append(bars(measures.health.weeks, "Health score, last twelve weeks"));
    const activity = node("div", "stat");
    activity.append(
      node("span", "label", "Weeks it moved, of 12"),
      node("span", "number", String(daysMoved(weeks))),
      bars(weeks, `Moved in ${daysMoved(weeks)} of the last ${weeks.length} weeks`),
    );
    stats.append(health, activity);
    nodes.push(stats);
    if (measures?.focus) nodes.push(node("p", "focus", measures.focus));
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
        if (item.points) li.append(node("span", "points", `−${Math.round(item.points)} health`));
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
        li.setAttribute("aria-label", `${item.done ? "Done" : "Not yet"}: ${item.label}`);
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
    nodes.push(footer());
    root.replaceChildren(...nodes);
  }

  function receive(result: CallToolResult): void {
    generation++;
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
    if (read.kind === "list") renderList(read.data);
    else renderOne(read.data);
  }

  function hostContext(context: McpUiHostContext): void {
    if (context.theme) applyDocumentTheme(context.theme);
    if (context.styles?.variables) applyHostStyleVariables(context.styles.variables);
  }
  app.ontoolinput = () => {
    root.setAttribute("aria-busy", "true");
    message("Reading your projects…");
  };
  app.ontoolresult = (result) => receive({ ...result, content: result.content ?? [] });
  app.ontoolcancelled = () => message("The read was cancelled.", true);
  app.onhostcontextchanged = hostContext;
  void app
    .connect(undefined, { timeout: 20_000 })
    .then(() => {
      connected = true;
      const context = app.getHostContext();
      if (context) hostContext(context);
    })
    .catch(() => message("This host can't show the card. Your agent's reply has the read.", true));
  return app;
}

if (typeof document !== "undefined" && document.getElementById("root"))
  startProjectsApp();
