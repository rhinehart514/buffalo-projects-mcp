import { createHash } from "node:crypto";
import { isString, ownerBriefResponseSchema } from "@buffalo/schema";

// A Project's live context as a plain file any agent can read, and the small
// snapshot that lets `buffalo brief --since` print only what changed. Pure:
// the brief response and the clock come in as arguments, nothing here does I/O.

export type BriefResponse = ReturnType<typeof ownerBriefResponseSchema.parse>;
type Model = NonNullable<BriefResponse["model"]>;

export const DEFAULT_CONTEXT_PATH = ".buffalo/context.md";
export const DEFAULT_CONTEXT_BUDGET = 6_000;
export const MAX_CONTEXT_BUDGET = 20_000;
export const MIN_CONTEXT_BUDGET = 1_500;

const HASH_PREFIX = "<!-- buffalo-context hash:";
const SECRET_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}/gu,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/gu,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/gu,
  /\bAKIA[0-9A-Z]{16}\b/gu,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/gu,
  /\b(?:api[_-]?key|token|secret|password)\s*[:=]\s*\S{8,}/giu,
];

/** Context is shared with teammates and may be committed by accident. */
export function scrubSecrets(text: string): string {
  return SECRET_PATTERNS.reduce(
    (out, pattern) => out.replace(pattern, "[redacted]"),
    text,
  );
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/gu, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

function formatNumber(value: number): string {
  return Number.isInteger(value)
    ? value.toLocaleString("en-US")
    : value.toFixed(1);
}

function goalDistance(goal: Model["goals"][number]): number {
  if (goal.current === null || goal.target === 0) {
    return 1;
  }
  return Math.min(1, Math.max(0, 1 - goal.current / goal.target));
}

/** Open moves, ranked like the brief: untasked first, then by goal distance. */
export function rankOpenMoves(model: Model): Model["moves"] {
  const distance = new Map(
    model.goals.map((goal) => [goal.id, goalDistance(goal)]),
  );
  const score = (move: Model["moves"][number]) =>
    Math.max(0, ...move.goalIds.map((id) => distance.get(id) ?? 0));
  return model.moves
    .filter((move) => move.status === "open" || move.status === "tasked")
    .map((move, index) => ({ move, index }))
    .sort(
      (a, b) =>
        Number(a.move.status === "tasked") -
          Number(b.move.status === "tasked") ||
        score(b.move) - score(a.move) ||
        a.index - b.index,
    )
    .map(({ move }) => move);
}

export interface BriefSnapshot {
  revision: number;
  ambition: string | null;
  goals: Record<
    string,
    { title: string; unit: string; current: number | null; target: number }
  >;
  parts: Record<
    string,
    {
      name: string;
      progress: number | null;
      state: string | null;
      gaps: string[];
    }
  >;
  moves: Record<string, { text: string; status: string }>;
  /** Tasks waiting on a person: id → status. */
  waiting: Record<string, string>;
  /** Other agent sessions now: sessionId → label. */
  agents: Record<string, string>;
  overlaps: string[];
}

function agentLabel(
  brief: BriefResponse,
  session: BriefResponse["presence"]["sessions"][number],
): string {
  const who = brief.names[session.builderId];
  return `${who ? `${who}'s ` : ""}${session.agent}: ${clip(session.summary, 120)}`;
}

function waitingTasks(brief: BriefResponse): BriefResponse["tasks"] {
  return brief.tasks
    .filter((task) => task.status === "proposed" || task.status === "returned")
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** Equal ignoring who is online: presence comes and goes without a change. */
export function sameProject(a: BriefSnapshot, b: BriefSnapshot): boolean {
  const strip = (snapshot: BriefSnapshot) =>
    JSON.stringify({ ...snapshot, agents: {}, overlaps: [] });
  return strip(a) === strip(b);
}

/** What a session has been told so far; `viewerSessionId` is left out of agents. */
export function snapshotBrief(
  brief: BriefResponse,
  viewerSessionId: string | null,
): BriefSnapshot {
  const model = brief.model;
  const snapshot: BriefSnapshot = {
    revision: model?.revision ?? 0,
    ambition: model?.ambition ?? null,
    goals: {},
    parts: {},
    moves: {},
    waiting: {},
    agents: {},
    overlaps: [],
  };
  for (const goal of model?.goals ?? []) {
    snapshot.goals[goal.id] = {
      title: goal.title,
      unit: goal.unit,
      current: goal.current,
      target: goal.target,
    };
  }
  for (const part of model?.parts ?? []) {
    snapshot.parts[part.id] = {
      name: part.name,
      progress: part.progress,
      state: part.state,
      gaps: part.gaps,
    };
  }
  for (const move of model?.moves ?? []) {
    snapshot.moves[move.id] = { text: move.text, status: move.status };
  }
  for (const task of waitingTasks(brief)) {
    snapshot.waiting[task.id] = task.status;
  }
  for (const session of brief.presence.sessions) {
    if (session.sessionId !== viewerSessionId) {
      snapshot.agents[session.sessionId] = agentLabel(brief, session);
    }
  }
  snapshot.overlaps = brief.presence.overlaps
    .filter((overlap) => overlap.sessionIds.includes(viewerSessionId ?? ""))
    .map(
      (overlap) =>
        `${[...overlap.sessionIds].sort().join("+")}:${overlap.path}`,
    )
    .sort();
  return snapshot;
}

function show(value: number | null, unit?: string): string {
  const text = value === null ? "?" : formatNumber(value);
  return unit ? `${text} ${unit}` : text;
}

export interface SnapshotDiffOptions {
  /** Include other agents and overlaps (the focus hook already prints these). */
  presence: boolean;
}

/** One line per change, in a stable order. Empty when nothing changed. */
export function diffSnapshots(
  previous: BriefSnapshot,
  next: BriefSnapshot,
  options: SnapshotDiffOptions = { presence: true },
): string[] {
  const lines: string[] = [];
  for (const [id, goal] of Object.entries(next.goals)) {
    const before = previous.goals[id];
    if (!before) {
      lines.push(
        `New goal: ${goal.title} (${show(goal.current)} of ${formatNumber(goal.target)} ${goal.unit}).`,
      );
    } else if (
      before.current !== goal.current ||
      before.target !== goal.target
    ) {
      lines.push(
        `Goal "${goal.title}": ${show(before.current)} → ${show(goal.current)} of ${formatNumber(goal.target)} ${goal.unit}.`,
      );
    }
  }
  for (const [id, goal] of Object.entries(previous.goals)) {
    if (!next.goals[id]) {
      lines.push(`Goal removed: ${goal.title}.`);
    }
  }
  for (const [id, part] of Object.entries(next.parts)) {
    const before = previous.parts[id];
    if (!before) {
      lines.push(
        `New part: ${part.name}${part.progress === null ? "" : ` at ${part.progress}%`}.`,
      );
      continue;
    }
    const bits: string[] = [];
    if (before.progress !== part.progress) {
      bits.push(
        `${before.progress === null ? "?" : `${before.progress}%`} → ${part.progress === null ? "?" : `${part.progress}%`}`,
      );
    }
    if (before.state !== part.state && part.state) {
      bits.push(`now "${part.state}"`);
    }
    const newGaps = part.gaps.filter((gap) => !before.gaps.includes(gap));
    if (newGaps[0]) {
      bits.push(`new gap: ${clip(newGaps[0], 100)}`);
    }
    if (bits.length > 0) {
      lines.push(`Part "${part.name}": ${bits.join("; ")}.`);
    }
  }
  for (const [id, part] of Object.entries(previous.parts)) {
    if (!next.parts[id]) {
      lines.push(`Part removed: ${part.name}.`);
    }
  }
  for (const [id, move] of Object.entries(next.moves)) {
    const before = previous.moves[id];
    const open = move.status === "open" || move.status === "tasked";
    if (!before && open) {
      lines.push(`New move: ${clip(move.text, 140)} [${id}]`);
    } else if (before && before.status !== move.status) {
      lines.push(`Move ${move.status}: ${clip(move.text, 140)} [${id}]`);
    }
  }
  for (const [id, status] of Object.entries(next.waiting)) {
    if (previous.waiting[id] !== status) {
      lines.push(
        `Task ${id} is ${status} and waiting on a person (see \`buffalo task list\`).`,
      );
    }
  }
  if (options.presence) {
    for (const [id, label] of Object.entries(next.agents).sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      if (!previous.agents[id]) {
        lines.push(`Another agent is working on this Project: ${label}`);
      }
    }
    for (const key of next.overlaps) {
      if (!previous.overlaps.includes(key)) {
        lines.push(
          `Overlap: another agent is changing ${key.slice(key.indexOf(":") + 1)}. Coordinate before editing it.`,
        );
      }
    }
  }
  if (next.ambition !== previous.ambition && next.ambition) {
    lines.push(`Ambition updated: ${clip(next.ambition, 160)}`);
  }
  return lines;
}

export interface ProductStateLine {
  stage: string;
  summary?: string;
  next?: string;
}

/**
 * Product state is computed on the server from evidence. When the brief carries
 * a `productState` object, it appears in the file; until the server sends one
 * this is empty and the section is omitted. This is the seam for it.
 */
export function productStateLines(brief: BriefResponse): string[] {
  const raw = brief["productState"];
  if (!raw) {
    return [];
  }
  const stage = Object(raw)["stage"];
  const summary = Object(raw)["summary"];
  const next = Object(raw)["next"];
  if (!isString(stage)) {
    return [];
  }
  return [
    `Stage: ${stage}${isString(summary) ? ` · ${clip(summary, 160)}` : ""}`,
    ...(isString(next) ? [`Next: ${clip(next, 160)}`] : []),
  ];
}

interface ClosedMove {
  text: string;
  status: string;
  closedAt: string | null;
}

function recentlyClosed(model: Model): ClosedMove[] {
  return model.moves
    .filter((move) => move.status === "done" || move.status === "dropped")
    .map((move) => {
      const closedAt = move["closedAt"];
      return {
        text: move.text,
        status: move.status,
        closedAt: isString(closedAt) ? closedAt : null,
      };
    })
    .sort((a, b) => (b.closedAt ?? "").localeCompare(a.closedAt ?? ""))
    .slice(0, 5);
}

export interface ContextRender {
  /** Body without the hash line or the written-at line: what the hash covers. */
  body: string;
  hash: string;
  /** Full file text, header included. */
  text: string;
}

export interface ContextInput {
  brief: BriefResponse;
  /** The snapshot the file last showed a change against, or null the first time. */
  previous: BriefSnapshot | null;
  budget?: number;
}

function section(title: string, lines: string[]): string[] {
  return lines.length > 0 ? ["", `## ${title}`, ...lines] : [];
}

export function clampBudget(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return DEFAULT_CONTEXT_BUDGET;
  }
  return Math.min(
    MAX_CONTEXT_BUDGET,
    Math.max(MIN_CONTEXT_BUDGET, Math.round(value)),
  );
}

/**
 * Sections are added in priority order and whole sections are dropped from the
 * bottom when the budget runs out. Ordering inside every section is stable, so
 * an unchanged Project always renders the same bytes.
 */
export function renderContextBody(input: ContextInput): string {
  const { brief } = input;
  const model = brief.model;
  const budget = clampBudget(input.budget);
  const goalIndex = new Map(
    (model?.goals ?? []).map((goal, index) => [goal.id, index + 1]),
  );
  const head = [
    `# ${scrubSecrets(clip(brief.context.title, 120))} · live context`,
    `Access: ${brief.context.access === "edit" ? "you can change the model (`buffalo goal|part|move`)" : "read-only: propose moves, do not edit the model"}.`,
  ];
  const rules = [
    "",
    "## Rules",
    "Act toward the goals without waiting to be asked. Ask an owner before money, sending or publishing anything, production data, or anything irreversible.",
    "A goal's number changes only from an observation or an owner's report, never because a task finished.",
  ];

  const blocks: string[][] = [];
  if (!model || (model.goals.length === 0 && model.parts.length === 0)) {
    blocks.push([
      "",
      "## Model",
      "Not set up yet. Run `buffalo brief` and build it with the owner from the repository; never invent numbers.",
    ]);
  } else {
    if (model.ambition) {
      blocks.push(
        section("What this could become", [clip(model.ambition, 600)]),
      );
    }
    blocks.push(
      section(
        "Goals",
        model.goals.map((goal, index) => {
          const due = goal.targetDate ? ` by ${goal.targetDate}` : "";
          return `${index + 1}. ${goal.title}: ${show(goal.current)} → ${formatNumber(goal.target)} ${goal.unit}${due} [${goal.id}]`;
        }),
      ),
    );
    blocks.push(
      section(
        "Parts (rough % · gaps)",
        model.parts.map((part) => {
          const pct = part.progress === null ? "?" : `${part.progress}%`;
          const gaps = part.gaps.slice(0, 3).map((gap) => clip(gap, 120));
          return `- ${part.name}: ${pct}${part.state ? ` · ${part.state}` : ""}${gaps.length ? ` · gaps: ${gaps.join("; ")}` : ""} [${part.id}]`;
        }),
      ),
    );
    const ranked = rankOpenMoves(model).slice(0, 8);
    blocks.push(
      section(
        "Next moves (ranked)",
        ranked.map((move, index) => {
          const goals = move.goalIds
            .map((id) => goalIndex.get(id) ?? id)
            .join("·");
          return `${index + 1}. ${clip(move.text, 160)} → goal ${goals}${move.status === "tasked" ? " (handed to an agent)" : ""} [${move.id}]`;
        }),
      ),
    );
  }
  // Every session is listed, this one included, so any agent renders the same file.
  const current = snapshotBrief(brief, null);
  if (input.previous) {
    blocks.push(
      section(
        "Changed since the previous write",
        diffSnapshots(input.previous, current, { presence: false }).map(
          (line) => `- ${line}`,
        ),
      ),
    );
  }
  blocks.push(section("Product state", productStateLines(brief)));
  const waiting = waitingTasks(brief);
  blocks.push(
    section(
      `Waiting on owners (${waiting.length})`,
      waiting.map(
        (task) =>
          `- ${task.status === "proposed" ? "Start" : "Review"}: ${clip(task.moveText, 140)} [${task.id}]`,
      ),
    ),
  );
  if (model) {
    blocks.push(
      section(
        "Recently closed moves",
        recentlyClosed(model).map(
          (move) =>
            `- ${move.status === "done" ? "Done" : "Dropped"}${move.closedAt ? ` ${move.closedAt.slice(0, 10)}` : ""}: ${clip(move.text, 140)}`,
        ),
      ),
    );
  }
  const others = Object.entries(current.agents)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, label]) => `- ${label}`);
  blocks.push(section("Agents working on this Project now", others));

  const ruleText = rules.join("\n");
  const out: string[] = [head.join("\n")];
  let used = out[0]!.length + ruleText.length + 1;
  for (const block of blocks) {
    if (block.length === 0) {
      continue;
    }
    const text = block.join("\n");
    if (used + text.length + 1 > budget) {
      continue;
    }
    out.push(text);
    used += text.length + 1;
  }
  out.push(ruleText);
  return scrubSecrets(out.join("\n"));
}

export function hashBody(body: string): string {
  return createHash("sha256").update(body).digest("hex").slice(0, 12);
}

/** The file: a hash line, one header paragraph, then the hashed body. */
export function renderContextFile(
  input: ContextInput,
  writtenAt: Date,
): ContextRender {
  const body = renderContextBody(input);
  const hash = hashBody(body);
  const header = [
    `${HASH_PREFIX}${hash} -->`,
    `<!-- Last changed ${writtenAt.toISOString()}. Refresh: \`buffalo context --write\`. Generated: edit the model with buffalo, not this file. -->`,
  ];
  return { body, hash, text: `${header.join("\n")}\n${body}\n` };
}

/** The hash recorded in an existing context file, if it has one. */
export function existingHash(fileText: string): string | null {
  const first = fileText.split("\n", 1)[0] ?? "";
  if (!first.startsWith(HASH_PREFIX)) {
    return null;
  }
  return first.slice(HASH_PREFIX.length).replace(/\s*-->$/u, "") || null;
}
