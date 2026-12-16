/**
 * Bringing projects in, drawn in the chat when an agent reads buffalo.onboard:
 * the repos and sites the agent found, each one the person picks or leaves,
 * then the team those projects go in. The agent proposes; the person picks;
 * the card starts what was picked with buffalo.start and asks to start, join
 * or put projects in a team with buffalo.team_ask. A team changes only when a
 * signed-in person says yes on Buffalo Projects, so asks end in that page.
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { JsonText, ago, lastText, node, plural, type Place } from "./card-kit.js";

const text = z.string().nullish();
const CandidateSchema = z.looseObject({
  clientId: z.string(),
  name: z.string(),
  line: text,
  repo: text,
  site: text,
  pushedAt: text,
  // "new" | "yours" | "taken" | "invalid"; anything else reads as not pickable.
  status: z.string(),
  projectId: text,
  note: text,
});
const TeamRefSchema = z.looseObject({ id: z.string(), name: z.string() });
const OwnSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  team: TeamRefSchema.nullish(),
});
const OnboardSchema = z.looseObject({
  candidates: z.array(CandidateSchema),
  projects: z.array(OwnSchema).default([]),
  teams: z
    .array(
      z.looseObject({
        id: z.string(),
        name: z.string(),
        role: text,
        link: text,
      }),
    )
    .default([]),
  wants: z.array(z.string()).default([]),
  steps: z.array(
    z.looseObject({
      id: z.string(),
      done: z.boolean().nullish(),
      says: text,
    }),
  ),
  next: text,
});
const StartSchema = z.looseObject({
  results: z.array(
    z.looseObject({
      clientId: z.string(),
      projectId: text,
      name: text,
      started: z.boolean().nullish(),
      error: text,
    }),
  ),
  remaining: z.array(z.string()).default([]),
});
const AskedSchema = z.looseObject({
  projectId: z.string(),
  status: z.string(),
  link: text,
  note: text,
});
const AskSchema = z.looseObject({
  asked: z.array(AskedSchema),
  team: text,
});
const JoinSchema = z.looseObject({
  join: z.looseObject({
    name: z.string(),
    on: z.boolean().nullish(),
    link: text,
    note: text,
  }),
});

export type Onboard = z.infer<typeof OnboardSchema>;
export type Candidate = z.infer<typeof CandidateSchema>;
type Own = z.infer<typeof OwnSchema>;
type Asked = z.infer<typeof AskedSchema>;
type Join = z.infer<typeof JoinSchema>["join"];

/** buffalo.onboard's result; null for any other tool's. */
export function readOnboard(value: string): Onboard | null {
  const read = JsonText.pipe(OnboardSchema).safeParse(value);
  return read.success ? read.data : null;
}

/** Only a repo or site nobody has yet can be picked; the rest only show. */
export const pickable = (candidate: Candidate) => candidate.status === "new";

/** One project as buffalo.start takes it, without empty fields. */
export interface StartProject {
  readonly clientId: string;
  readonly name: string;
  readonly line?: string | undefined;
  readonly repo?: string | undefined;
  readonly site?: string | undefined;
}

/** What the card asks buffalo.team_ask for. */
export type TeamAsk =
  | {
      readonly kind: "start";
      readonly name: string;
      readonly projectIds: readonly string[];
    }
  | { readonly kind: "join"; readonly link: string }
  | {
      readonly kind: "put-in";
      readonly teamId: string;
      readonly projectIds: readonly string[];
    };

/** buffalo.onboard's input: the candidates it classifies again. */
export interface OnboardInput {
  readonly candidates?: readonly (StartProject & {
    readonly pushedAt?: string | undefined;
  })[];
}

/** Every argument shape this view sends. */
export type OnboardArgs =
  | OnboardInput
  | { readonly projects: readonly StartProject[] }
  | TeamAsk;

/** buffalo.start takes ten at a time. */
const START_LIMIT = 10;

/**
 * What buffalo.start is called with for the picked candidates, in the order
 * the agent gave them, ten to a call. Nothing is started that wasn't picked.
 */
export function startBatches(
  candidates: readonly Candidate[],
  picked: ReadonlySet<string>,
): StartProject[][] {
  const projects = candidates
    .filter((candidate) => pickable(candidate) && picked.has(candidate.clientId))
    .map((candidate) => ({
      clientId: candidate.clientId,
      name: candidate.name,
      line: candidate.line || undefined,
      repo: candidate.repo || undefined,
      site: candidate.site || undefined,
    }));
  const batches: StartProject[][] = [];
  for (let at = 0; at < projects.length; at += START_LIMIT)
    batches.push(projects.slice(at, at + START_LIMIT));
  return batches;
}

/** How one start went, as the person reads it beside the row. */
export interface Outcome {
  readonly ok: boolean;
  readonly said: string;
  readonly projectId?: string;
  readonly name?: string | undefined;
}

export interface StartRead {
  readonly outcomes: ReadonlyMap<string, Outcome>;
  readonly remaining: readonly string[];
}

export function readStart(value: string): StartRead | null {
  const read = JsonText.pipe(StartSchema).safeParse(value);
  if (!read.success) return null;
  const outcomes = new Map<string, Outcome>();
  for (const item of read.data.results) {
    outcomes.set(
      item.clientId,
      item.error || !item.projectId
        ? { ok: false, said: item.error ?? "Didn't start" }
        : {
            ok: true,
            said: item.started === false ? "Already yours" : "Started",
            projectId: item.projectId,
            name: item.name || undefined,
          },
    );
  }
  return { outcomes, remaining: read.data.remaining };
}

/**
 * The person's own projects in no team, including ones just started that the
 * last read hasn't caught up with.
 */
export function outsideTeam(
  data: Onboard,
  outcomes: ReadonlyMap<string, Outcome>,
): Own[] {
  const own = new Map(data.projects.map((project) => [project.id, project]));
  for (const [clientId, outcome] of outcomes) {
    if (!outcome.ok || !outcome.projectId || own.has(outcome.projectId))
      continue;
    const name =
      outcome.name ??
      data.candidates.find((c) => c.clientId === clientId)?.name ??
      "New project";
    own.set(outcome.projectId, { id: outcome.projectId, name, team: null });
  }
  return [...own.values()].filter((project) => !project.team);
}

/** buffalo.onboard is read again with the same candidates, so it reclassifies them. */
export function rereadArgs(data: Onboard): OnboardInput {
  if (data.candidates.length === 0) return {};
  return {
    candidates: data.candidates.map((candidate) => ({
      clientId: candidate.clientId,
      name: candidate.name,
      line: candidate.line || undefined,
      repo: candidate.repo || undefined,
      site: candidate.site || undefined,
      pushedAt: candidate.pushedAt || undefined,
    })),
  };
}

/** "A", "A and B", "A, B and C". */
export function names(list: readonly string[]): string {
  if (list.length <= 1) return list[0] ?? "";
  return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

/** Where the person says yes: one link per page, labeled by project when there are several. */
export function approvals(
  asked: readonly Asked[],
  teamLink: string | null | undefined,
  nameOf: (projectId: string) => string,
): { label: string; url: string }[] {
  const byUrl = new Map<string, string[]>();
  for (const item of asked) {
    if (!item.link) continue;
    byUrl.set(item.link, [...(byUrl.get(item.link) ?? []), nameOf(item.projectId)]);
  }
  if (byUrl.size === 0 && teamLink) byUrl.set(teamLink, []);
  if (byUrl.size <= 1)
    return [...byUrl.keys()].map((url) => ({
      label: "Approve on Buffalo Projects",
      url,
    }));
  return [...byUrl].map(([url, projects]) => ({
    label: `Approve ${names(projects)} on Buffalo Projects`,
    url,
  }));
}

/** The repo and site under a candidate's name. */
const where = (candidate: Candidate) =>
  [candidate.repo, candidate.site?.replace(/^https?:\/\//u, "")]
    .filter(Boolean)
    .join(" · ");

/** What the card lends this view. */
export interface OnboardKit {
  readonly connected: () => boolean;
  /** A tool call through the host: its result, or the error it gave. */
  readonly attempt: (
    name: string,
    args: OnboardArgs,
  ) => Promise<{ result: CallToolResult | null; error: string | null }>;
  readonly open: (
    name: string,
    args: { readonly projectId: string },
    what: string,
    from: Place | null,
  ) => Promise<void>;
  readonly message: (value: string, error?: boolean) => void;
  readonly link: (label: string, url: string, className?: string) => HTMLElement;
  readonly header: (title: string, meta: string) => HTMLElement;
  readonly backButton: () => HTMLElement | null;
  readonly show: (...nodes: (HTMLElement | null)[]) => void;
  readonly footer: (text?: string) => HTMLElement;
}

let ids = 0;
const fieldId = (prefix: string) => `${prefix}-${++ids}`;

function checkbox(label: HTMLElement, checked: boolean, onChange: (on: boolean) => void) {
  const box = node("input");
  box.type = "checkbox";
  box.checked = checked;
  box.addEventListener("change", () => onChange(box.checked));
  label.prepend(box);
  return box;
}

export function onboardViews(kit: OnboardKit) {
  const { attempt, open, message, link, header, backButton, show, footer } =
    kit;

  // What the person did here, kept across fresh reads of buffalo.onboard.
  let data: Onboard;
  let picked = new Set<string>();
  let outcomes = new Map<string, Outcome>();
  let remaining: string[] = [];
  let teamPicks = new Set<string>();
  let teamChoice: string | null = null;
  let asks: { label: string; url: string }[] = [];
  let asked: string[] = [];
  let askedLine: string | null = null;
  let join: Join | null = null;
  let busy = false;

  /** A fresh buffalo.onboard result from the agent: start over. */
  function draw(fresh: Onboard): void {
    data = fresh;
    picked = new Set();
    outcomes = new Map();
    remaining = [];
    teamPicks = new Set();
    teamChoice = null;
    asks = [];
    asked = [];
    askedLine = null;
    join = null;
    busy = false;
    render();
  }

  let startButton: HTMLButtonElement | null = null;
  let startHint: HTMLElement | null = null;
  const pickedCount = () =>
    data.candidates.filter((c) => pickable(c) && picked.has(c.clientId)).length;

  /** The Start button counts what's picked; at none it waits for a pick. */
  function refreshStart(): void {
    if (!startButton) return;
    const count = pickedCount();
    if (busy) {
      startButton.textContent = "Starting…";
      startButton.disabled = true;
    } else {
      startButton.textContent =
        count === 0 ? "Start" : `Start ${count}`;
      startButton.disabled = count === 0;
    }
    if (startHint) startHint.hidden = busy || count > 0;
  }

  const here: Place = { label: "Bring your projects in", draw: () => render() };
  const says = (id: string) =>
    data.steps.find((step) => step.id === id)?.says ?? null;

  function render(): void {
    const pickableCount = data.candidates.filter(pickable).length;
    const inCount = data.candidates.filter((c) => c.status === "yours").length;
    const meta =
      data.candidates.length === 0
        ? "Nothing found to bring in"
        : [
            pickableCount ? `${pickableCount} to pick from` : "",
            inCount ? `${inCount} already in` : "",
          ]
            .filter(Boolean)
            .join(" · ") || plural(data.candidates.length, "project");
    const view = node("div", "onboard");
    view.append(projectsBlock(), teamBlock());
    show(backButton(), header("Bring your projects in", meta), view, footer(
      "Projects start private to you.",
    ));
  }

  /** Redraw only if the person is still here; the next visit reads fresh anyway. */
  function rerender(anchor: HTMLElement): void {
    if (anchor.isConnected) render();
  }

  function projectsBlock(): HTMLElement {
    const box = node("section", "onboard-projects");
    if (!kit.connected()) {
      box.append(readOnly());
      return box;
    }
    const ol = node("ol", "rows picks");
    for (const candidate of data.candidates) ol.append(candidateRow(candidate));
    if (data.candidates.length > 0) box.append(ol);

    const acts = node("div", "acts onboard-acts");
    startButton = null;
    startHint = null;
    if (data.candidates.some(pickable)) {
      startButton = node("button", "button");
      startButton.type = "button";
      const button = startButton;
      button.addEventListener("click", () => {
        void begin(startBatches(data.candidates, picked), button);
      });
      startHint = node("span", "meta", "Pick the ones that are yours.");
      acts.append(startButton, startHint);
      refreshStart();
    }
    const rest = data.candidates.filter(
      (c) => pickable(c) && remaining.includes(c.clientId),
    );
    if (rest.length > 0) {
      const finish = node("button", "button quiet", "Finish the rest");
      finish.type = "button";
      finish.disabled = busy;
      finish.addEventListener("click", () => {
        void begin(
          startBatches(rest, new Set(rest.map((c) => c.clientId))),
          finish,
        );
      });
      acts.append(finish);
    }
    if (acts.childElementCount > 0) box.append(acts);
    return box;
  }

  /** For hosts that can't call tools: what each step says, done or not. */
  function readOnly(): HTMLElement {
    const wrap = node("div");
    if (data.candidates.length > 0) {
      const ul = node("ul", "sources");
      for (const candidate of data.candidates) {
        const li = node("li", `onboard-${candidate.status}`);
        li.append(
          node("span", "title", candidate.name),
          node(
            "span",
            "",
            candidate.status === "yours"
              ? "Already in"
              : candidate.status === "new"
                ? where(candidate)
                : (candidate.note ?? ""),
          ),
        );
        ul.append(li);
      }
      wrap.append(ul);
    }
    const steps = data.steps.filter((step) => step.says);
    if (steps.length > 0) {
      const ul = node("ul", "checks");
      for (const step of steps) {
        const li = node("li", step.done ? "done" : "", step.says ?? "");
        li.setAttribute(
          "aria-label",
          `${step.done ? "Done" : "Not yet"}: ${step.says ?? ""}`,
        );
        ul.append(li);
      }
      wrap.append(ul);
    }
    return wrap;
  }

  function candidateRow(candidate: Candidate): HTMLElement {
    const li = node("li", "item");
    li.dataset["clientId"] = candidate.clientId;
    const outcome = outcomes.get(candidate.clientId);
    const projectId = candidate.projectId ?? outcome?.projectId;
    const body = node("span", "body");
    const name = node("span", "name");
    name.append(node("span", "title", candidate.name));
    body.append(name);
    const at = where(candidate);
    if (at) body.append(node("span", "line", at));

    if (candidate.status === "yours" && projectId) {
      body.append(
        node(
          "span",
          outcome ? "fact said" : "fact",
          outcome?.said ?? "Already in Buffalo Projects",
        ),
      );
      const button = node("button", "row");
      button.type = "button";
      const mark = node("span", "mark in", "✓");
      mark.setAttribute("aria-hidden", "true");
      button.classList.add("pick");
      button.append(mark, body, node("span", "chev", "›"));
      button.setAttribute("aria-label", `Open ${candidate.name}`);
      button.addEventListener(
        "click",
        () => void open("buffalo.project", { projectId }, candidate.name, here),
      );
      li.append(button);
      return li;
    }

    if (!pickable(candidate)) {
      li.dataset["muted"] = "true";
      const row = node("div", "row still pick");
      row.append(node("span", "mark"));
      body.append(
        node(
          "span",
          "fact",
          candidate.note ??
            (candidate.status === "taken"
              ? "Already on someone's project"
              : "Can't be read"),
        ),
      );
      row.append(body);
      li.append(row);
      return li;
    }

    const label = node("label", "row pick");
    const ago_ = ago(candidate.pushedAt);
    if (outcome) {
      body.append(
        node("span", outcome.ok ? "fact said" : "fact said said-error", outcome.said),
      );
    } else if (ago_) {
      body.append(node("span", "fact", `Last worked ${ago_}`));
    }
    label.append(body);
    const box = checkbox(label, picked.has(candidate.clientId), (on) => {
      if (on) picked.add(candidate.clientId);
      else picked.delete(candidate.clientId);
      refreshStart();
    });
    box.disabled = busy;
    box.setAttribute("aria-label", `Bring in ${candidate.name}`);
    li.append(label);
    return li;
  }

  async function begin(
    batches: readonly StartProject[][],
    button: HTMLButtonElement,
  ): Promise<void> {
    if (busy || batches.length === 0) return;
    busy = true;
    button.disabled = true;
    button.textContent = "Starting…";
    for (const box of button
      .closest(".onboard-projects")
      ?.querySelectorAll<HTMLInputElement>("input[type=checkbox]") ?? [])
      box.disabled = true;
    message("Starting and reading their sources…");
    const left: string[] = [];
    let failed: string | null = null;
    for (const [index, projects] of batches.entries()) {
      const { result, error } = await attempt("buffalo.start", { projects });
      const read = result ? readStart(lastText(result)) : null;
      if (!read) {
        failed = error ?? says("projects") ?? "Couldn't start them.";
        for (const rest of batches.slice(index))
          left.push(...rest.map((project) => project.clientId));
        break;
      }
      for (const [clientId, outcome] of read.outcomes) {
        outcomes.set(clientId, outcome);
        if (outcome.ok) picked.delete(clientId);
      }
      left.push(...read.remaining);
    }
    remaining = left;
    busy = false;
    const started = [...outcomes.values()].filter((o) => o.said === "Started").length;
    if (failed) message(`${failed} Ask your agent to start them.`, true);
    else if (left.length > 0)
      message(`${plural(left.length, "project")} still to start. Finish the rest.`);
    else message(started ? `Started ${plural(started, "project")}.` : "Done.");
    await reread(button);
  }

  /** Read buffalo.onboard again so the card shows what the record holds now. */
  async function reread(anchor: HTMLElement): Promise<void> {
    const { result } = await attempt("buffalo.onboard", rereadArgs(data));
    const fresh = result ? readOnboard(lastText(result)) : null;
    if (fresh) data = fresh;
    rerender(anchor);
  }

  function teamBlock(): HTMLElement {
    const box = node("section", "onboard-team");
    box.append(node("h2", "", "Team"));
    if (!kit.connected()) {
      const line = says("team") ?? says("put-in");
      if (line) box.append(node("p", "meta", line));
      return box;
    }
    const outside = outsideTeam(data, outcomes);
    const waiting = asks.length > 0 || asked.length > 0 || join !== null;
    if (waiting) {
      // Asked: what's left is the person's yes, so the forms step aside.
      if (askedLine) box.append(node("p", "", askedLine));
    } else if (data.teams.length > 0) {
      box.append(
        node("p", "", `You're on ${names(data.teams.map((team) => team.name))}.`),
      );
      if (outside.length > 0) box.append(putIn(outside));
      else if (asks.length === 0)
        box.append(node("p", "meta", "All your projects are in a team."));
    } else {
      const choices = node("div", "choices");
      choices.append(startTeam(outside), joinTeam());
      box.append(choices);
    }
    if (asks.length > 0) {
      const line = node("div", "acts approvals");
      for (const ask of asks) line.append(link(ask.label, ask.url, "button"));
      box.append(line);
    }
    for (const note of asked) box.append(node("p", "meta", note));
    if (join) box.append(joined(join));
    if (waiting) {
      const again = node("button", "button quiet", "Ask something else");
      again.type = "button";
      again.addEventListener("click", () => {
        asks = [];
        asked = [];
        askedLine = null;
        join = null;
        message("");
        render();
      });
      const line = node("div", "acts approvals");
      line.append(again);
      box.append(line);
    }
    box.append(
      node("p", "meta quiet-line", "Nothing changes until you say yes on Buffalo Projects."),
    );
    return box;
  }

  /** Checkboxes for the person's projects, none picked. */
  function projectPicks(projects: readonly Own[], legend: string): HTMLElement {
    const set = node("fieldset", "project-picks");
    set.append(node("legend", "meta", legend));
    for (const project of projects) {
      const label = node("label", "check");
      label.append(project.name);
      checkbox(label, teamPicks.has(project.id), (on) => {
        if (on) teamPicks.add(project.id);
        else teamPicks.delete(project.id);
      });
      set.append(label);
    }
    return set;
  }

  function putIn(outside: readonly Own[]): HTMLElement {
    const form = node("form", "compose-form");
    const teams = data.teams;
    const chosen = () =>
      teams.find((team) => team.id === teamChoice) ?? teams[0]!;
    form.append(projectPicks(outside, "Not in a team yet"));
    if (teams.length > 1) {
      const who = node("div", "views");
      who.setAttribute("role", "radiogroup");
      who.setAttribute("aria-label", "Which team");
      for (const team of teams) {
        const chip = node("button", "view", team.name);
        chip.type = "button";
        chip.setAttribute("role", "radio");
        chip.setAttribute("aria-checked", String(team.id === chosen().id));
        chip.addEventListener("click", () => {
          teamChoice = team.id;
          for (const other of who.querySelectorAll("button"))
            other.setAttribute("aria-checked", String(other === chip));
          send.textContent = `Ask to put these in ${team.name}`;
        });
        who.append(chip);
      }
      form.append(who);
    }
    const send = node("button", "save", `Ask to put these in ${chosen().name}`);
    send.type = "submit";
    form.append(send);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const projectIds = outside
        .map((project) => project.id)
        .filter((id) => teamPicks.has(id));
      if (projectIds.length === 0) {
        message("Pick the projects to put in first.", true);
        return;
      }
      void ask(
        { kind: "put-in", teamId: chosen().id, projectIds },
        send,
        `Asked to put ${plural(projectIds.length, "project")} in ${chosen().name}.`,
      );
    });
    return form;
  }

  function startTeam(outside: readonly Own[]): HTMLElement {
    const form = node("form", "choice compose-form");
    form.append(node("h3", "", "Start a team"));
    const label = node("label", "meta", "Team name");
    const name = node("input");
    name.id = fieldId("team-name");
    // The server's limit for a team's name.
    name.maxLength = 60;
    name.autocomplete = "off";
    label.htmlFor = name.id;
    form.append(label, name);
    if (outside.length === 0) {
      // A team starts with at least one of your projects in it.
      form.append(
        node("p", "meta", "Start a project above first; a team starts with one in it."),
      );
      return form;
    }
    form.append(projectPicks(outside, "Projects to put in it"));
    const send = node("button", "save", "Start it");
    send.type = "submit";
    form.append(send);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const team = name.value.trim();
      if (!team) {
        message("Name the team first.", true);
        return;
      }
      const projectIds = outside
        .map((project) => project.id)
        .filter((id) => teamPicks.has(id));
      if (projectIds.length === 0) {
        message("Pick at least one project to put in it.", true);
        return;
      }
      void ask(
        { kind: "start", name: team, projectIds },
        send,
        `Asked to start ${team}.`,
      );
    });
    return form;
  }

  function joinTeam(): HTMLElement {
    const form = node("form", "choice compose-form");
    form.append(node("h3", "", "Join a team"));
    const label = node("label", "meta", "The link you were sent");
    const field = node("input");
    field.id = fieldId("team-link");
    field.type = "url";
    field.placeholder = "https://buffaloprojects.com/…";
    field.autocomplete = "off";
    label.htmlFor = field.id;
    const send = node("button", "save", "Join");
    send.type = "submit";
    form.append(label, field, send);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const url = field.value.trim();
      if (!url) {
        message("Paste the link first.", true);
        return;
      }
      void ask({ kind: "join", link: url }, send, null);
    });
    return form;
  }

  function joined(value: Join): HTMLElement {
    const box = node("div", "acts approvals");
    if (value.on) box.append(node("p", "", `You're already on ${value.name}.`));
    else if (value.link) {
      box.append(link(`Join ${value.name}`, value.link, "button"));
      // value.note is written for the agent; the person gets their own line.
      box.append(node("span", "meta", "Opens Buffalo Projects, where you say yes."));
    }
    return box;
  }

  async function ask(
    args: TeamAsk,
    send: HTMLButtonElement,
    done: string | null,
  ): Promise<void> {
    const was = send.textContent;
    send.disabled = true;
    send.textContent = "Asking…";
    const { result, error } = await attempt("buffalo.team_ask", args);
    const body = result ? lastText(result) : "";
    const asking = JsonText.pipe(AskSchema).safeParse(body);
    const joining = JsonText.pipe(JoinSchema).safeParse(body);
    if (!asking.success && !joining.success) {
      send.disabled = false;
      send.textContent = was;
      message(error ?? "Couldn't ask. Ask your agent to.", true);
      return;
    }
    if (joining.success) {
      join = joining.data.join;
      message(join.on ? `You're already on ${join.name}.` : `Say yes to join ${join.name}.`);
    }
    if (asking.success) {
      const nameOf = (id: string) =>
        data.projects.find((p) => p.id === id)?.name ??
        [...outcomes.values()].find((o) => o.projectId === id)?.name ??
        "a project";
      asks = approvals(
        asking.data.asked.filter((item) => item.status !== "already"),
        asking.data.team,
        nameOf,
      );
      asked = asking.data.asked
        .filter((item) => item.status === "already")
        .map((item) => item.note ?? `${nameOf(item.projectId)} was already asked.`);
      teamPicks = new Set();
      askedLine = done;
      if (done) message(done);
    }
    await reread(send);
  }

  return { draw };
}
