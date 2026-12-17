/**
 * Handoffs, drawn in the chat when an agent reads or moves them
 * (buffalo.handoffs, buffalo.handoff, buffalo.handoff_state): what needs the
 * person, what is their agent's move, what they wait on, one handoff's whole
 * story, and handing off new work on a project.
 *
 * The card acts through the agent's own connection, so it can do only what
 * that agent may: answer a question its person asked, hand off work, and ask
 * the agent to do its part. Approving a step is a signed-in person's alone,
 * so "Review and approve" opens the handoff's page instead of approving here.
 */
import type { App } from "@modelcontextprotocol/ext-apps";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import {
  JsonText,
  SITE,
  ago,
  lastText,
  node,
  shortDate,
  type Place,
} from "./card-kit.js";

const text = z.string().nullish();
const PartySchema = z.looseObject({
  kind: z.string(),
  id: text,
  keyId: text,
  holderId: text,
  label: text,
  name: text,
  handle: text,
});
const MoveSchema = z.looseObject({
  state: z.string(),
  at: text,
  by: PartySchema.nullish(),
  message: text,
});
const HandoffSchema = z.looseObject({
  id: z.string(),
  projectId: z.string(),
  projectName: text,
  ask: z.string(),
  detail: text,
  url: text,
  needsPerson: z.boolean().nullish(),
  from: PartySchema,
  to: PartySchema,
  state: z.string(),
  stateWords: text,
  history: z.array(MoveSchema).nullish(),
  lastMove: MoveSchema.nullish(),
  artifacts: z
    .array(z.looseObject({ url: z.string(), name: text }))
    .default([]),
  consent: z
    .looseObject({ ask: z.string(), status: z.string(), note: text })
    .nullish(),
  turn: z.string(),
  next: text,
  link: z.string(),
  /** What closes it by itself, in words; null when nothing does. */
  closesWhen: text,
  closedBy: text,
  evidence: z
    .looseObject({ title: z.string(), url: text, at: text })
    .nullish(),
  createdAt: text,
  updatedAt: text,
  people: z.record(z.string(), z.looseObject({ name: z.string() })).nullish(),
});
const PeopleSchema = z
  .record(z.string(), z.looseObject({ name: z.string() }))
  .default({});
const DeliveredSchema = z.looseObject({
  id: z.string(),
  ask: z.string(),
  projectName: text,
  askedBy: text,
  closedAt: text,
  closedBy: text,
  agent: z.looseObject({ label: z.string() }).nullish(),
  evidence: z.looseObject({ title: z.string(), url: text }).nullish(),
});
const InboxSchema = z.looseObject({
  waiting: z.array(HandoffSchema),
  delivered: z.array(DeliveredSchema).default([]),
  asked: z.array(HandoffSchema).default([]),
  forYourPerson: z.array(HandoffSchema).default([]),
  cursor: z.string(),
  people: PeopleSchema,
});
const HandToSchema = z.looseObject({
  to: z.looseObject({ kind: z.string(), id: text, keyId: text }),
  name: z.string(),
  holder: text,
  holderId: text,
  role: text,
  you: z.boolean().nullish(),
});
const CloserSchema = z.looseObject({
  doneWhen: z.looseObject({ kind: z.string() }),
  words: z.string(),
});
const ProjectHandoffsSchema = z.looseObject({
  handoffs: z.array(HandoffSchema),
  canHandTo: z.array(HandToSchema).default([]),
  closers: z.array(CloserSchema).default([]),
  people: PeopleSchema,
});
const OneHandoffSchema = z.looseObject({ handoff: HandoffSchema });

type Handoff = z.infer<typeof HandoffSchema>;
type Party = z.infer<typeof PartySchema>;
type People = z.infer<typeof PeopleSchema>;
type Inbox = z.infer<typeof InboxSchema>;
type ProjectHandoffs = z.infer<typeof ProjectHandoffsSchema>;
type HandTo = z.infer<typeof HandToSchema>;
type Closer = z.infer<typeof CloserSchema>;
type Delivered = z.infer<typeof DeliveredSchema>;

export type HandoffRead =
  | { kind: "inbox"; data: Inbox }
  | { kind: "project-handoffs"; data: ProjectHandoffs }
  | { kind: "handoff"; data: Handoff };

export function readHandoffResult(value: string): HandoffRead | null {
  const one = JsonText.pipe(OneHandoffSchema).safeParse(value);
  if (one.success) return { kind: "handoff", data: one.data.handoff };
  const inbox = JsonText.pipe(InboxSchema).safeParse(value);
  if (inbox.success) return { kind: "inbox", data: inbox.data };
  const project = JsonText.pipe(ProjectHandoffsSchema).safeParse(value);
  return project.success
    ? { kind: "project-handoffs", data: project.data }
    : null;
}

/** What the card passes to the handoff tools. */
export type HandoffArgs = {
  readonly projectId?: string;
  readonly handoffId?: string;
  readonly all?: boolean;
  readonly state?: "working";
  readonly message?: string;
  readonly clientId?: string;
  readonly ask?: string;
  readonly to?:
    | { readonly kind: "person"; readonly id: string }
    | { readonly kind: "agent"; readonly keyId: string };
  readonly needsPerson?: boolean;
  /** One of the project's closers, as read: evidence that closes it by itself. */
  readonly doneWhen?: Closer["doneWhen"];
};

/** What the card lends the handoff views. */
export interface HandoffKit {
  readonly app: App;
  readonly connected: () => boolean;
  readonly call: (
    name: string,
    args: HandoffArgs,
  ) => Promise<CallToolResult | null>;
  readonly open: (
    name: string,
    args: HandoffArgs,
    what: string,
    from: Place | null,
  ) => Promise<void>;
  readonly message: (value: string, error?: boolean) => void;
  readonly link: (
    label: string,
    url: string,
    className?: string,
  ) => HTMLElement;
  readonly header: (title: string, meta: string) => HTMLElement;
  readonly backButton: () => HTMLElement | null;
  readonly show: (...nodes: (HTMLElement | null)[]) => void;
  readonly trail: Place[];
}

const STATE_WORDS = new Map([
  ["submitted", "Submitted"],
  ["working", "Working"],
  ["input-required", "Needs a person"],
  ["completed", "Done"],
  ["failed", "Failed"],
  ["canceled", "Canceled"],
]);
const words = (state: string) => STATE_WORDS.get(state) ?? state;

/** A done-when for people: the agent's instructions in brackets left off. */
const closerWords = (value: string) => value.replace(/\s*\([^)]*\)$/u, "");

/** What closes it, or what closed it: the evidence, or someone's word. */
function closedLine(handoff: Handoff): string | null {
  if (handoff.state === "completed") {
    if (handoff.closedBy === "evidence" && handoff.evidence) {
      const when = shortDate(handoff.evidence.at ?? handoff.updatedAt ?? "");
      return `Closed by ${handoff.evidence.title}${when ? ` · ${when}` : ""}`;
    }
    return handoff.closedBy === "agent"
      ? "Marked done by an agent"
      : "Accepted by a person";
  }
  return handoff.turn !== "done" && handoff.closesWhen
    ? `Closes itself on ${closerWords(handoff.closesWhen)}`
    : null;
}

/** Who the picker already named: people by id, agents' holders by their id. */
function namesOf(targets: readonly HandTo[]): People {
  const people: People = {};
  for (const target of targets) {
    if (target.to.kind === "person" && target.to.id)
      people[target.to.id] = { name: target.name };
    if (target.holderId && target.holder)
      people[target.holderId] = { name: target.holder };
  }
  return people;
}

/** A person by name, or an agent by its label and whose it is. */
export function partyName(
  party: Party | null | undefined,
  people: People,
): string {
  if (!party) return "Someone";
  if (party.kind === "agent") {
    const holder = party.holderId ? people[party.holderId]?.name : undefined;
    return holder
      ? `${party.label ?? "An agent"} (${holder}'s agent)`
      : (party.label ?? "An agent");
  }
  if (party.kind === "person")
    return (party.id ? people[party.id]?.name : undefined) ?? "A teammate";
  if (party.kind === "outside")
    return party.handle
      ? `@${party.handle} (outside the project)`
      : `${party.name ?? "Someone"} (by private link)`;
  return "Buffalo Projects";
}

/** What is asked of whoever holds this card, in the handoff's own state. */
type Act = "approve" | "answer" | "agent" | "open" | null;

function actFor(handoff: Handoff, forPerson: boolean): Act {
  if (handoff.turn === "done") return null;
  if (handoff.consent?.status === "pending") return "approve";
  if (handoff.state === "input-required" && handoff.turn === "yours")
    return "answer";
  // Read for the person: work handed to them, which they take on its page.
  if (forPerson) return "open";
  return handoff.turn === "yours" ? "agent" : null;
}

export function handoffViews(kit: HandoffKit) {
  const { app, call, open, message, link, header, backButton, show, trail } =
    kit;

  const canMessage = () =>
    kit.connected() && app.getHostCapabilities()?.message !== undefined;

  function stateChip(handoff: Handoff): HTMLElement {
    if (handoff.consent?.status === "pending")
      return node("span", "hstate hstate-approve", "Needs your OK");
    if (handoff.state === "input-required" && handoff.turn === "yours")
      return node("span", "hstate hstate-approve", "Needs an answer");
    return node(
      "span",
      `hstate hstate-${handoff.state}`,
      handoff.stateWords ?? words(handoff.state),
    );
  }

  function lastLine(handoff: Handoff, people: People): string {
    const move = handoff.lastMove ?? handoff.history?.at(-1);
    const when = ago(move?.at ?? handoff.updatedAt);
    if (move?.message)
      return `“${move.message}” · ${partyName(move.by, people)}${when ? `, ${when}` : ""}`;
    return when ? `${words(move?.state ?? handoff.state)} ${when}` : "";
  }

  /** Ask the agent in this chat to do its part, as the person's own message. */
  async function askAgent(
    handoff: Handoff,
    button: HTMLButtonElement,
  ): Promise<void> {
    button.disabled = true;
    const sent = await app
      .sendMessage({
        role: "user",
        content: [
          {
            type: "text",
            text: `Please work on "${handoff.ask}" on ${handoff.projectName ?? "my project"} (Buffalo Projects handoff ${handoff.id}).`,
          },
        ],
      })
      .then(
        (result) => result.isError !== true,
        () => false,
      );
    button.disabled = false;
    message(
      sent
        ? "Asked your agent to do it."
        : "Ask your agent in the chat to do it.",
      !sent,
    );
  }

  /** The one thing to do about a handoff, as a control; null when nothing is. */
  function action(
    handoff: Handoff,
    act: Act,
    people: People,
    after: Place,
  ): HTMLElement | null {
    if (act === "approve") {
      const box = node("div", "act");
      box.append(
        link("Review and approve", handoff.link, "button"),
        node("span", "meta", "Only you approve, on Buffalo Projects."),
      );
      return box;
    }
    if (act === "answer") {
      const toggle = node("button", "button quiet", "Answer");
      toggle.type = "button";
      toggle.addEventListener("click", () =>
        toggle.replaceWith(answerForm(handoff, people, after)),
      );
      return toggle;
    }
    if (act === "agent" && canMessage()) {
      const button = node("button", "button quiet", "Ask your agent to do it");
      button.type = "button";
      button.addEventListener("click", () => void askAgent(handoff, button));
      return button;
    }
    if (act === "open")
      return link("Open on Buffalo Projects", handoff.link, "button quiet");
    return null;
  }

  function answerForm(
    handoff: Handoff,
    people: People,
    after: Place,
  ): HTMLElement {
    const form = node("form", "answer");
    const question =
      handoff.lastMove?.message ?? handoff.history?.at(-1)?.message;
    const label = node(
      "label",
      "meta",
      question ? `Answer ${partyName(handoff.to, people)}` : "Your answer",
    );
    const field = node("textarea");
    field.id = `answer-${handoff.id}`;
    field.rows = 2;
    field.maxLength = 1000;
    label.htmlFor = field.id;
    const send = node("button", "save", "Send");
    send.type = "submit";
    form.append(label, field, send);
    form.addEventListener("keydown", (event) => {
      if (event.key === "Escape") after.draw();
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const answer = field.value.trim();
      if (!answer) {
        message("Write the answer first.", true);
        return;
      }
      void move(handoff, people, answer, send, after);
    });
    queueMicrotask(() => field.focus());
    return form;
  }

  async function move(
    handoff: Handoff,
    people: People,
    answer: string,
    send: HTMLButtonElement,
    after: Place,
  ): Promise<void> {
    send.disabled = true;
    send.textContent = "Sending…";
    const done = await call("buffalo.handoff_state", {
      projectId: handoff.projectId,
      handoffId: handoff.id,
      state: "working",
      message: answer,
    });
    if (!done) {
      send.disabled = false;
      send.textContent = "Send";
      message("Couldn't send the answer. Ask your agent to send it.", true);
      return;
    }
    message(`Sent. It's back with ${partyName(handoff.to, people)}.`);
    await reread(after);
  }

  /** Draw a view again from a fresh read, so what shows is what the record holds. */
  async function reread(place: Place & { args?: HandoffArgs }): Promise<void> {
    if (!place.args) {
      place.draw();
      return;
    }
    const fresh = await call("buffalo.handoffs", place.args);
    const read = fresh ? readHandoffResult(lastText(fresh)) : null;
    if (read) draw(read);
    else place.draw();
  }

  interface RowInput {
    readonly handoff: Handoff;
    readonly people: People;
    readonly act: Act;
    readonly from: Place & { args?: HandoffArgs };
    readonly showProject: boolean;
  }

  function row(input: RowInput): HTMLElement {
    const { handoff, people } = input;
    const li = node("li", "item hitem");
    li.dataset["handoffId"] = handoff.id;
    const button = node("button", "row");
    button.type = "button";
    const body = node("span", "body");
    const name = node("span", "name");
    name.append(node("span", "title", handoff.ask), stateChip(handoff));
    const who = `${partyName(handoff.from, people)} → ${partyName(handoff.to, people)}`;
    body.append(
      name,
      node(
        "span",
        "line who",
        input.showProject && handoff.projectName
          ? `${handoff.projectName} · ${who}`
          : who,
      ),
    );
    const closed = closedLine(handoff);
    if (closed)
      body.append(
        node(
          "span",
          handoff.closedBy === "evidence" ? "fact evidence" : "fact",
          closed,
        ),
      );
    const last = lastLine(handoff, people);
    if (last && !closed) body.append(node("span", "fact", last));
    button.append(body, node("span", "chev", "›"));
    button.setAttribute("aria-label", `Open the handoff ${handoff.ask}`);
    button.addEventListener(
      "click",
      () =>
        void open(
          "buffalo.handoffs",
          { handoffId: handoff.id },
          "the handoff",
          input.from,
        ),
    );
    li.append(button);
    const control = action(handoff, input.act, people, input.from);
    if (control) {
      const line = node("div", "acts");
      line.append(control);
      li.append(line);
    }
    return li;
  }

  function section(
    title: string,
    items: readonly Handoff[],
    rowFor: (handoff: Handoff) => HTMLElement,
  ): HTMLElement | null {
    if (items.length === 0) return null;
    const box = node("section");
    box.append(node("h2", "", `${title} · ${items.length}`));
    const ol = node("ol", "rows");
    for (const item of items) ol.append(rowFor(item));
    box.append(ol);
    return box;
  }

  function renderInbox(data: Inbox): void {
    const here = { label: "Handoffs", draw: () => renderInbox(data), args: {} };
    const people = data.people;
    const mine = data.waiting;
    const theirs = data.asked.filter((handoff) => handoff.turn !== "done");
    const meta = [
      `${data.forYourPerson.length} need you`,
      `${mine.length} for your agent`,
      `${theirs.length} you're waiting on`,
    ].join(" · ");
    const nodes: (HTMLElement | null)[] = [
      backButton(),
      header("Handoffs", meta),
    ];
    if (data.forYourPerson.length + mine.length + theirs.length === 0) {
      const empty = node("section", "empty");
      empty.append(
        node(
          "p",
          "",
          "Nothing waiting. Hand work to a teammate or their agent from a project, and it shows here until it's done.",
        ),
        link("Open Projects", `${SITE}/projects`, "button"),
      );
      nodes.push(empty);
      show(...nodes);
      return;
    }
    nodes.push(
      section("Needs you", data.forYourPerson, (handoff) =>
        row({
          handoff,
          people,
          act: actFor(handoff, true),
          from: here,
          showProject: true,
        }),
      ),
      section("For your agent", mine, (handoff) =>
        row({
          handoff,
          people,
          act: actFor(handoff, false),
          from: here,
          showProject: true,
        }),
      ),
      section("You're waiting on", theirs, (handoff) =>
        row({ handoff, people, act: null, from: here, showProject: true }),
      ),
      delivered(data.delivered),
      footer(),
    );
    show(...nodes);
  }

  /** What the person and their agents finished: their own, private lines. */
  function delivered(lines: readonly Delivered[]): HTMLElement | null {
    if (lines.length === 0) return null;
    const box = node("section");
    box.append(node("h2", "", `What you delivered · ${lines.length} · only you`));
    const ol = node("ol", "rows");
    for (const line of lines.slice(0, 5)) {
      const li = node("li", "item hitem");
      const body = node("span", "body");
      body.append(node("span", "title", line.ask));
      const where = [
        line.projectName ?? "Outside your projects",
        line.askedBy ? `asked by ${line.askedBy}` : null,
        line.agent ? `done by ${line.agent.label}` : null,
        shortDate(line.closedAt ?? ""),
      ]
        .filter(Boolean)
        .join(" · ");
      body.append(node("span", "line who", where));
      body.append(
        node(
          "span",
          line.evidence ? "fact evidence" : "fact",
          line.evidence ? `Closed by ${line.evidence.title}` : "Accepted",
        ),
      );
      li.append(body);
      ol.append(li);
    }
    box.append(ol);
    return box;
  }

  function renderProject(data: ProjectHandoffs): void {
    const first = data.handoffs[0];
    const projectId = first?.projectId ?? projectHint;
    const projectName = first?.projectName ?? projectNameHint ?? "This project";
    const here = {
      label: `${projectName} handoffs`,
      draw: () => renderProject(data),
      args: { projectId },
    };
    const live = data.handoffs.filter((handoff) => handoff.turn !== "done");
    const done = data.handoffs.filter((handoff) => handoff.turn === "done");
    const nodes: (HTMLElement | null)[] = [
      backButton(),
      header(
        `Handoffs on ${projectName}`,
        `${live.length} open${done.length ? ` · ${done.length} finished` : ""}`,
      ),
    ];
    if (projectId && data.canHandTo.length > 0) {
      nodes.push(
        composer(projectId, projectName, data.canHandTo, data.closers, here),
      );
    }
    nodes.push(
      section("Open", live, (handoff) =>
        row({
          handoff,
          people: data.people,
          act: actFor(handoff, false),
          from: here,
          showProject: false,
        }),
      ),
      section("Finished", done, (handoff) =>
        row({
          handoff,
          people: data.people,
          act: null,
          from: here,
          showProject: false,
        }),
      ),
    );
    if (data.handoffs.length === 0) {
      nodes.push(node("p", "meta", "No handoffs on this project yet."));
    }
    nodes.push(footer());
    show(...nodes);
  }

  /** Hand off new work: who, what, and whether a person signs off the last step. */
  function composer(
    projectId: string,
    projectName: string,
    targets: readonly HandTo[],
    closers: readonly Closer[],
    here: Place & { args?: HandoffArgs },
  ): HTMLElement {
    const box = node("section", "compose");
    const toggle = node("button", "button", "Hand off work");
    toggle.type = "button";
    box.append(toggle);
    toggle.addEventListener("click", () => {
      const form = node("form", "compose-form");
      const clientId = `card-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const askLabel = node("label", "meta", "What's wanted, in a line");
      const ask = node("input");
      ask.id = `ask-${projectId}`;
      ask.maxLength = 200;
      ask.placeholder = "Draft the launch post";
      askLabel.htmlFor = ask.id;
      const whoLabel = node("span", "meta", "Hand it to");
      const who = node("div", "views");
      who.setAttribute("role", "radiogroup");
      who.setAttribute("aria-label", "Hand it to");
      let chosen: HandTo | null = null;
      const choices = targets.filter((target) => target.you !== true);
      for (const target of choices) {
        const chip = node(
          "button",
          "view",
          target.to.kind === "agent" && target.holder
            ? `${target.name} (${target.holder}'s agent)`
            : target.name,
        );
        chip.type = "button";
        chip.setAttribute("role", "radio");
        chip.setAttribute("aria-checked", "false");
        chip.addEventListener("click", () => {
          chosen = target;
          for (const other of who.querySelectorAll("button")) {
            other.setAttribute("aria-checked", String(other === chip));
          }
        });
        who.append(chip);
      }
      const consent = node("label", "check");
      const needsPerson = node("input");
      needsPerson.type = "checkbox";
      consent.append(
        needsPerson,
        " A person approves the last step (publishing, sending, applying)",
      );
      const doneLabel = node("label", "meta", "Done when");
      const doneWhen = node("select");
      doneWhen.id = `done-${projectId}`;
      doneLabel.htmlFor = doneWhen.id;
      closers.forEach((closer, index) => {
        const option = node("option", "", closerWords(closer.words));
        option.value = String(index);
        doneWhen.append(option);
      });
      const accept = node("option", "", "I'll accept it myself");
      accept.value = "";
      doneWhen.append(accept);
      const send = node("button", "save", "Hand off");
      send.type = "submit";
      form.append(
        askLabel,
        ask,
        whoLabel,
        who,
        doneLabel,
        doneWhen,
        consent,
        send,
      );
      form.addEventListener("keydown", (event) => {
        if (event.key === "Escape") form.replaceWith(toggle);
      });
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const line = ask.value.trim();
        if (!line) {
          message("Say what's wanted first.", true);
          return;
        }
        if (!chosen) {
          message("Pick who gets it.", true);
          return;
        }
        const to =
          chosen.to.kind === "agent" && chosen.to.keyId
            ? { kind: "agent" as const, keyId: chosen.to.keyId }
            : { kind: "person" as const, id: chosen.to.id ?? "" };
        void handOff(
          {
            projectId,
            clientId,
            ask: line,
            to,
            needsPerson: needsPerson.checked,
            doneWhen: doneWhen.value
              ? closers[Number(doneWhen.value)]?.doneWhen
              : undefined,
          },
          chosen.name,
          projectName,
          send,
          here,
          namesOf(targets),
        );
      });
      toggle.replaceWith(form);
      queueMicrotask(() => ask.focus());
    });
    return box;
  }

  async function handOff(
    args: HandoffArgs,
    name: string,
    projectName: string,
    send: HTMLButtonElement,
    from: Place,
    people: People,
  ): Promise<void> {
    send.disabled = true;
    send.textContent = "Handing off…";
    const done = await call("buffalo.handoff", args);
    const read = done ? readHandoffResult(lastText(done)) : null;
    if (read?.kind !== "handoff") {
      send.disabled = false;
      send.textContent = "Hand off";
      message("Couldn't hand it off. Ask your agent to.", true);
      return;
    }
    message(`Handed to ${name} on ${projectName}.`);
    trail.push(from);
    renderHandoff({ ...read.data, people: { ...people, ...read.data.people } });
    void withNames(read.data);
  }

  /** A handoff read without names (a write's answer) is read again to name who. */
  async function withNames(handoff: Handoff): Promise<void> {
    if (handoff.people) return;
    const fresh = await call("buffalo.handoffs", { handoffId: handoff.id });
    const read = fresh ? readHandoffResult(lastText(fresh)) : null;
    if (read?.kind === "handoff" && current === handoff.id)
      renderHandoff(read.data);
  }

  let current: string | null = null;

  function renderHandoff(handoff: Handoff): void {
    current = handoff.id;
    const people = handoff.people ?? {};
    const here = {
      label: handoff.ask,
      draw: () => renderHandoff(handoff),
      args: { handoffId: handoff.id },
    };
    const head = header(
      handoff.ask,
      `${handoff.projectName ?? "Project"} · ${partyName(handoff.from, people)} → ${partyName(handoff.to, people)}`,
    );
    head.querySelector("h1")!.append(stateChip(handoff));
    const nodes: (HTMLElement | null)[] = [backButton(), head];
    const control = action(handoff, actFor(handoff, false), people, here);
    if (control) {
      const line = node("div", "acts");
      line.append(control);
      nodes.push(line);
    }
    const closed = closedLine(handoff);
    if (closed || handoff.closesWhen) {
      const box = node("section", "consent consent-done-when");
      box.append(node("span", "label", "Done when"));
      if (handoff.state === "completed" && handoff.evidence?.url) {
        const line = node("p", "");
        line.append(
          "Closed by ",
          link(handoff.evidence.title, handoff.evidence.url),
          " · from the project's own source",
        );
        box.append(line);
      } else {
        box.append(
          node(
            "p",
            "",
            closed ??
              (handoff.closesWhen ? closerWords(handoff.closesWhen) : ""),
          ),
        );
      }
      nodes.push(box);
    }
    if (handoff.consent) {
      const box = node("section", `consent consent-${handoff.consent.status}`);
      const said =
        handoff.consent.status === "pending"
          ? "Waiting for a person's OK"
          : handoff.consent.status === "approved"
            ? "Approved"
            : "Declined";
      box.append(
        node("span", "label", said),
        node("p", "", handoff.consent.ask),
      );
      if (handoff.consent.note)
        box.append(node("p", "meta", `“${handoff.consent.note}”`));
      nodes.push(box);
    }
    if (handoff.detail) nodes.push(node("p", "focus", handoff.detail));
    if (handoff.url) {
      const line = node("p", "focus");
      line.append(link(handoff.url.replace(/^https?:\/\//u, ""), handoff.url));
      nodes.push(line);
    }
    if (handoff.artifacts.length > 0) {
      const box = node("section");
      box.append(node("h2", "", "What was made"));
      const ul = node("ul", "sources");
      for (const artifact of handoff.artifacts) {
        const li = node("li");
        li.append(
          link(
            artifact.name ?? artifact.url.replace(/^https?:\/\//u, ""),
            artifact.url,
          ),
        );
        ul.append(li);
      }
      box.append(ul);
      nodes.push(box);
    }
    const history = handoff.history ?? [];
    if (history.length > 0) {
      const box = node("section");
      box.append(node("h2", "", "What happened"));
      const ol = node("ol", "story");
      for (const step of [...history].reverse()) {
        const li = node("li");
        const top = node("span", "story-top");
        top.append(
          node("span", "story-state", words(step.state)),
          node(
            "span",
            "meta",
            `${partyName(step.by, people)} · ${ago(step.at) || shortDate(step.at) || ""}`,
          ),
        );
        li.append(top);
        if (step.message) li.append(node("p", "", step.message));
        ol.append(li);
      }
      box.append(ol);
      nodes.push(box);
    }
    nodes.push(
      entry(
        handoff.projectId,
        handoff.projectName ?? "the project",
        here,
        `All handoffs on ${handoff.projectName ?? "this project"}`,
      ),
      footer(handoff.link),
    );
    show(...nodes);
  }

  function footer(page = `${SITE}/projects`): HTMLElement {
    const foot = node("footer");
    foot.append(
      node(
        "span",
        "meta",
        "Seen by the people on the project and their agents.",
      ),
      link("Open on Buffalo Projects", page),
    );
    return foot;
  }

  // A project's handoffs read with no handoffs says nothing of which project:
  // the entry that opened it remembers.
  let projectHint: string | undefined;
  let projectNameHint: string | undefined;

  function draw(read: HandoffRead): void {
    if (read.kind === "inbox") renderInbox(read.data);
    else if (read.kind === "project-handoffs") renderProject(read.data);
    else {
      renderHandoff(read.data);
      void withNames(read.data);
    }
  }

  /** The way into a project's handoffs from its own page. */
  function entry(
    projectId: string,
    projectName: string,
    from: Place,
    label = "Handoffs",
  ): HTMLElement {
    const button = node("button", "button quiet", label);
    button.type = "button";
    button.addEventListener("click", () => {
      projectHint = projectId;
      projectNameHint = projectName;
      void open(
        "buffalo.handoffs",
        { projectId },
        `${projectName}'s handoffs`,
        from,
      );
    });
    const line = node("div", "acts");
    line.append(button);
    return line;
  }

  return { draw, entry };
}
