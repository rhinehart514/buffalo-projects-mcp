/**
 * Buffalo Projects board: iframe-side script (MCP Apps).
 *
 * Bundled by scripts/build-app.mjs into board.html and served as
 * ui://buffalo-projects/board.html. Draws the board the buffalo.board tool
 * built, opens a row's open work through buffalo.board_project, and hands on
 * or closes items through the record's own tools, optimistically, putting an
 * item back with the reason when the record refuses.
 */
import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import type {
  BoardCall,
  BoardHand,
  BoardProjectView,
  BoardRow,
  BoardView,
  BoardWork,
  Condition,
} from "../boardApp.js";

const CONDITION_WORD: Readonly<Record<Condition, string>> = {
  decide: "Your call",
  failing: "Failing",
  risk: "At risk",
  stalled: "Stalled",
  moving: "Moving",
  steady: "Steady",
  paused: "Paused",
  archived: "Archived",
};

const root = document.getElementById("root") as HTMLElement;

type Opened =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly view: BoardProjectView }
  | { readonly status: "error"; readonly error: string };

interface ItemState {
  readonly handedTo?: string | null;
  readonly done?: boolean;
  readonly busy?: boolean;
  readonly error?: string;
}

let board: BoardView | null = null;
let boardError: string | null = null;
let refreshing = false;
const opened = new Map<string, Opened>();
const items = new Map<string, ItemState>();

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function button(
  label: string,
  onClick: () => void,
  className = "btn",
): HTMLButtonElement {
  const node = el("button", className, label);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

function isRecord<T>(value: T): value is T & Record<string, unknown> {
  return value instanceof Object;
}

function isBoardView<T>(value: T): value is T & BoardView {
  return (
    isRecord(value) &&
    Array.isArray(value["calls"]) &&
    Array.isArray(value["rows"]) &&
    Array.isArray(value["hands"]) &&
    isRecord(value["totals"])
  );
}

function isProjectView<T>(value: T): value is T & BoardProjectView {
  return (
    isRecord(value) &&
    Array.isArray(value["work"]) &&
    value["projectId"] !== undefined &&
    value["href"] !== undefined
  );
}

/** The board a tool sent back, from its structured content. */
function structuredBoard(result: CallToolResult): BoardView | null {
  const board = isRecord(result.structuredContent)
    ? result.structuredContent["board"]
    : null;
  return isBoardView(board) ? board : null;
}

/** One project's open work a tool sent back. */
function structuredProject(result: CallToolResult): BoardProjectView | null {
  const project = isRecord(result.structuredContent)
    ? result.structuredContent["project"]
    : null;
  return isProjectView(project) ? project : null;
}

/** Why a write didn't land: a tool error, or the record saying it wrote nothing. */
function refusal(result: CallToolResult): string | null {
  const text = result.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n");
  if (result.isError) {
    return recordReason(text) ?? (text.replace(/^Error:\s*/u, "").slice(0, 240) || "That didn’t go through.");
  }
  for (const block of result.content) {
    if (block.type !== "text") {
      continue;
    }
    try {
      const parsed: unknown = JSON.parse(block.text);
      if (isRecord(parsed) && parsed["written"] === false) {
        return String(parsed["why"] ?? "Nothing was written.").slice(0, 240);
      }
    } catch {
      // A summary line, not JSON.
    }
  }
  return null;
}

/**
 * The record's own reason, when a tool error carries it ("Server said:
 * {"error": "..."}"): a rule the record applied reads as that rule, never as
 * the client's generic advice about keys.
 */
function recordReason(text: string): string | null {
  const said = /Server said:\s*(\{.*\})/su.exec(text)?.[1];
  if (!said) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(said);
    return isRecord(parsed) && parsed["error"] !== undefined
      ? String(parsed["error"])
      : null;
  } catch {
    // Cut off mid-way: take the message up to its closing quote.
    return /"error"\s*:\s*"([^"]+)/u.exec(said)?.[1] ?? null;
  }
}

function plainError<E>(error: E): string {
  return error instanceof Error ? error.message : "That didn’t go through.";
}

function conditionMark(condition: Condition): HTMLElement {
  const mark = el("span", "condition");
  mark.dataset["condition"] = condition;
  mark.append(el("span", "dot"), CONDITION_WORD[condition]);
  return mark;
}

function openLink(url: string): void {
  void app.openLink({ url }).catch(() => undefined);
}

function renderCall(call: BoardCall): HTMLElement {
  const row = el("li", "call");
  row.append(el("span", "call-title", call.title));
  const meta = [
    call.projectName,
    call.kind === "request"
      ? `asks to touch ${call.surface ?? "something"}`
      : "a question",
  ].join(" · ");
  row.append(el("span", "call-meta", meta));
  const actions = el("span", "call-actions");
  if (call.preview) {
    const preview = call.preview;
    actions.append(button("Preview", () => openLink(preview)));
  }
  // Approving and answering are a person's: they happen signed in on Buffalo.
  actions.append(
    button(
      call.kind === "request" ? "Approve or decline" : "Answer",
      () => openLink(call.href),
      "btn btn-primary",
    ),
  );
  row.append(actions);
  return row;
}

function handSelect(
  row: BoardRow,
  work: BoardWork,
  hands: readonly BoardHand[],
): HTMLSelectElement {
  const select = el("select", "hand");
  select.setAttribute("aria-label", `Hand “${work.title}” to`);
  const placeholder = el("option", undefined, "Hand to…");
  placeholder.value = "";
  select.append(placeholder);
  hands.forEach((hand, index) => {
    const option = el("option", undefined, hand.name);
    option.value = String(index);
    select.append(option);
  });
  select.addEventListener("change", () => {
    const hand = hands[Number(select.value)];
    if (hand) {
      void handOn(row, work, hand);
    }
  });
  return select;
}

function renderWork(row: BoardRow, state: Opened): HTMLElement {
  const box = el("div", "work");
  box.id = `work-${row.id}`;
  if (state.status === "loading") {
    box.append(el("p", "empty", "Opening…"));
    return box;
  }
  if (state.status === "error") {
    const line = el("p", "empty");
    line.append(
      el("span", "serious", state.error),
      " ",
      button("Try again", () => void openRow(row), "link"),
    );
    box.append(line);
    return box;
  }
  const { view } = state;
  const shown = view.work.filter((work) => !items.get(work.loopId)?.done);
  if (!shown.length) {
    box.append(el("p", "empty", "No open work."));
  }
  const list = el("ul");
  for (const work of shown) {
    const local = items.get(work.loopId) ?? {};
    const item = el("li", "item");
    const sev = el(
      "span",
      "sev",
      work.severity === "unrated" ? work.kind : work.severity,
    );
    sev.dataset["severity"] = work.severity;
    item.append(sev, el("span", "item-title", work.title));
    const handedTo =
      local.handedTo !== undefined ? local.handedTo : work.handedTo;
    if (handedTo || work.held) {
      item.append(
        el(
          "span",
          "item-with",
          [handedTo ? `With ${handedTo}` : null, work.held ? "being worked on" : null]
            .filter(Boolean)
            .join(" · "),
        ),
      );
    }
    const actions = el("span", "item-actions");
    if (board?.hands.length) {
      const select = handSelect(row, work, board.hands);
      select.disabled = Boolean(local.busy);
      actions.append(select);
    }
    const done = button("Done", () => void close(row, work));
    done.disabled = Boolean(local.busy);
    done.setAttribute("aria-label", `Mark “${work.title}” done`);
    actions.append(done);
    item.append(actions);
    if (local.error) {
      const error = el("span", "error", local.error);
      error.setAttribute("role", "alert");
      item.append(error);
    }
    list.append(item);
  }
  box.append(list);
  const foot = el("p", "more");
  if (view.more) {
    foot.append(`${view.more} more · `);
  }
  foot.append(button("Open on Buffalo", () => openLink(view.href), "link"));
  box.append(foot);
  return box;
}

function renderRow(row: BoardRow): HTMLElement {
  const item = el("li", "row");
  const main = el("button", "row-main");
  main.type = "button";
  const state = opened.get(row.id);
  main.setAttribute("aria-expanded", String(Boolean(state)));
  main.setAttribute("aria-controls", `work-${row.id}`);
  main.append(el("span", "name", row.name));
  const cond = el("span", "cell");
  cond.append(conditionMark(row.condition));
  main.append(cond);
  const stage = el("span", "cell cell-stage", row.stage);
  if (row.toNext) {
    stage.append(" ", el("span", "stage-left", row.toNext));
  }
  main.append(stage);
  const work = el("span", "cell cell-work");
  if (row.open) {
    work.append(`${row.open} open`);
    if (row.serious) {
      work.append(" ", el("span", "serious", `${row.serious} serious`));
    }
  } else {
    work.append(el("span", "quiet", "Clear"));
  }
  main.append(work);
  if (row.nextStep) {
    main.append(el("span", "next", `Next: ${row.nextStep}`));
  }
  main.addEventListener("click", () => {
    if (opened.has(row.id)) {
      opened.delete(row.id);
      render();
    } else {
      void openRow(row);
    }
  });
  item.append(main);
  if (state) {
    item.append(renderWork(row, state));
  }
  return item;
}

function render(): void {
  const focusKey = (document.activeElement as HTMLElement | null)?.getAttribute(
    "aria-label",
  );
  root.replaceChildren();
  if (!board) {
    root.append(
      el("p", "empty", boardError ?? "Loading the board…"),
    );
    return;
  }
  const head = el("div", "head");
  head.append(el("span", "title", "Projects"));
  const totals = el("span", "totals");
  totals.append(`${board.totals.projects} projects · ${board.totals.open} open`);
  if (board.totals.serious) {
    totals.append(" · ", el("span", "serious", `${board.totals.serious} serious`));
  }
  head.append(totals);
  root.append(head);

  if (board.calls.length) {
    root.append(el("p", "section-label", "Your call"));
    const calls = el("ul");
    board.calls.forEach((call) => calls.append(renderCall(call)));
    root.append(calls);
    root.append(el("p", "section-label", "Projects"));
  } else {
    root.append(el("p", "empty", "Nothing needs you."));
  }

  const rows = el("ul");
  if (!board.rows.length) {
    rows.append(el("li", "empty", "No live projects."));
  }
  board.rows.forEach((row) => rows.append(renderRow(row)));
  root.append(rows);

  const foot = el("div", "foot");
  foot.append(
    el("span", undefined, boardError ?? "Open a row to hand on or finish its work."),
  );
  const refresh = button(
    refreshing ? "Refreshing…" : "Refresh",
    () => void refreshBoard(),
    "link",
  );
  refresh.disabled = refreshing;
  foot.append(refresh);
  root.append(foot);

  if (focusKey) {
    const again = Array.from(root.querySelectorAll<HTMLElement>("[aria-label]")).find(
      (node) => node.getAttribute("aria-label") === focusKey,
    );
    again?.focus();
  }
}

async function refreshBoard(): Promise<void> {
  refreshing = true;
  render();
  try {
    const result = await app.callServerTool({ name: "buffalo.board", arguments: {} });
    const view = structuredBoard(result);
    if (view) {
      board = view;
      boardError = null;
    } else {
      boardError = refusal(result) ?? "The board didn’t come back.";
    }
  } catch (error) {
    boardError = plainError(error);
  } finally {
    refreshing = false;
    render();
  }
}

async function openRow(row: BoardRow): Promise<void> {
  opened.set(row.id, { status: "loading" });
  render();
  try {
    const result = await app.callServerTool({
      name: "buffalo.board_project",
      arguments: { projectId: row.id },
    });
    const view = structuredProject(result);
    opened.set(
      row.id,
      view
        ? { status: "ready", view }
        : { status: "error", error: refusal(result) ?? "It didn’t open." },
    );
  } catch (error) {
    opened.set(row.id, { status: "error", error: plainError(error) });
  }
  render();
}

function tell(text: string): void {
  // The model learns what the person did here, without a new turn.
  void app
    .updateModelContext({ content: [{ type: "text", text }] })
    .catch(() => undefined);
}

async function close(row: BoardRow, work: BoardWork): Promise<void> {
  items.set(work.loopId, { done: true, busy: true });
  render();
  try {
    const result = await app.callServerTool({
      name: "buffalo.loop",
      arguments: {
        projectId: row.id,
        loopId: work.loopId,
        change: { action: "close", outcome: "done", evidence: [] },
      },
    });
    const why = refusal(result);
    if (why) {
      items.set(work.loopId, { error: why });
    } else {
      items.set(work.loopId, { done: true });
      tell(`On the board, the person marked “${work.title}” done on ${row.name}.`);
    }
  } catch (error) {
    items.set(work.loopId, { error: plainError(error) });
  }
  render();
}

async function handOn(row: BoardRow, work: BoardWork, hand: BoardHand): Promise<void> {
  const before = items.get(work.loopId)?.handedTo ?? work.handedTo;
  items.set(work.loopId, { handedTo: hand.name, busy: true });
  render();
  try {
    const result = await app.callServerTool({
      name: "buffalo.hand",
      arguments: {
        projectId: row.id,
        loopId: work.loopId,
        to: { holderId: hand.holderId, label: hand.label },
      },
    });
    const why = refusal(result);
    if (why) {
      items.set(work.loopId, { handedTo: before, error: why });
    } else {
      items.set(work.loopId, { handedTo: hand.name });
      tell(`On the board, the person handed “${work.title}” on ${row.name} to ${hand.name}.`);
    }
  } catch (error) {
    items.set(work.loopId, { handedTo: before, error: plainError(error) });
  }
  render();
}

function handleHostContextChanged(ctx: McpUiHostContext): void {
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
  if (ctx.styles?.css?.fonts) {
    applyHostFonts(ctx.styles.css.fonts);
  }
}

const app = new App({ name: "Buffalo Projects board", version: "0.1.0" });

app.ontoolresult = (result) => {
  const view = structuredBoard(result as CallToolResult);
  if (view) {
    board = view;
    boardError = null;
  } else {
    boardError = refusal(result as CallToolResult) ?? "The board didn’t come back.";
  }
  render();
};
app.onhostcontextchanged = handleHostContextChanged;
app.onerror = () => undefined;

void app.connect().then(() => {
  const ctx = app.getHostContext();
  if (ctx) {
    handleHostContextChanged(ctx);
  }
});
