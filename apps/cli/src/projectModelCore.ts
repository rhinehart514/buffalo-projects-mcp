import { isString, recordIdSchema } from "@buffalo/schema";
import type {
  ProjectReference,
  ProjectContext,
  OwnerModel as ProjectModel,
  OwnerPresence as PresenceView,
  OwnerTask as AgentTask,
  OwnerConnection as AgentConnection,
  AgentTaskStatus,
  PresenceOverlap,
  ModelChangeInput as ModelChange,
} from "@buffalo/schema";
type PresenceSession = PresenceView["sessions"][number];

const RECORD_ID_PATTERN = /^[A-Za-z0-9_-]+$/u;
const MAX_RECORD_ID = 128;

/** Fold any host session id into the server's record-id alphabet. */
export function sanitizeRecordId(value: string | undefined): string | null {
  if (!value) {
    return null;
  }
  const cleaned = value
    .trim()
    .replace(/[^A-Za-z0-9_-]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, MAX_RECORD_ID);
  return cleaned && RECORD_ID_PATTERN.test(cleaned) ? cleaned : null;
}

export interface SessionIdSources {
  hookSessionId?: string;
  envSessionId?: string;
  storedSessionId?: string;
  generate: () => string;
}

export interface ResolvedSessionId {
  sessionId: string;
  /** True when the id was minted here and should be saved for later calls. */
  persist: boolean;
}

/**
 * Hook stdin wins (Claude Code and Codex both pass `session_id`), then the
 * environment, then the id this workspace already minted, then a fresh one.
 */
export function resolveSessionId(sources: SessionIdSources): ResolvedSessionId {
  const fromHost =
    sanitizeRecordId(sources.hookSessionId) ??
    sanitizeRecordId(sources.envSessionId);
  if (fromHost) {
    return { sessionId: fromHost, persist: false };
  }
  const stored = sanitizeRecordId(sources.storedSessionId);
  if (stored) {
    return { sessionId: stored, persist: false };
  }
  return {
    sessionId: sanitizeRecordId(sources.generate()) ?? "cli-session",
    persist: true,
  };
}

export interface HookInput {
  sessionId?: string;
  prompt?: string;
}

interface HookPayload {
  session_id?: string;
  prompt?: string;
}

/** Read the fields Buffalo uses from a hook's stdin JSON; ignore the rest. */
export function parseHookInput(raw: string): HookInput {
  const text = raw.trim();
  if (!text.startsWith("{")) {
    return {};
  }
  try {
    const payload: HookPayload = JSON.parse(text);
    return {
      sessionId: isString(payload.session_id) ? payload.session_id : undefined,
      prompt: isString(payload.prompt) ? payload.prompt : undefined,
    };
  } catch {
    return {};
  }
}

/** "codex" when the Codex runtime set any CODEX_* variable, else Claude Code. */
export function detectAgent(envKeys: readonly string[]): string {
  return envKeys.some((key) => key.startsWith("CODEX_"))
    ? "codex"
    : "claude-code";
}

/** First line of the user's prompt, trimmed to the presence summary limit. */
export function focusSummary(
  explicit: string | undefined,
  prompt: string | undefined,
): string | null {
  const source = explicit?.trim() || prompt?.trim() || "";
  const collapsed = source.replace(/\s+/gu, " ").trim();
  return collapsed ? collapsed.slice(0, 160) : null;
}

/** Changed paths from `git status --porcelain`, renames reported by their new path. */
export function parsePorcelainPaths(stdout: string, max = 20): string[] {
  const paths: string[] = [];
  for (const line of stdout.split("\n")) {
    if (line.length < 4) {
      continue;
    }
    let path = line.slice(3);
    const arrow = path.indexOf(" -> ");
    if (arrow !== -1) {
      path = path.slice(arrow + 4);
    }
    path = path.replace(/^"(.*)"$/u, "$1").trim();
    if (path && !paths.includes(path)) {
      paths.push(path.slice(0, 300));
    }
    if (paths.length >= max) {
      break;
    }
  }
  return paths;
}

export interface FocusState {
  reference?: ProjectReference;
  projectId?: string;
  me?: string;
  names?: Record<string, string>;
  overlapKeys?: string[];
  taskStatuses?: Record<string, AgentTaskStatus>;
  sessionIds?: string[];
}

export interface FocusInput {
  sessionId: string;
  presence: PresenceView;
  tasks: AgentTask[];
}

export interface FocusDiff {
  lines: string[];
  next: FocusState;
}

function overlapKey(overlap: PresenceOverlap): string {
  return `${[...overlap.sessionIds].sort().join("+")}:${overlap.path}`;
}

function sessionLabel(
  session: PresenceSession | undefined,
  names: Record<string, string>,
): string {
  if (!session) {
    return "another session";
  }
  const who = names[session.builderId];
  return who
    ? `${who}'s ${session.agent} session`
    : `a ${session.agent} session`;
}

/**
 * Only what changed since the last prompt: new overlaps on this session,
 * tasks that now need this person, and agents that just showed up.
 */
export function diffFocus(previous: FocusState, input: FocusInput): FocusDiff {
  const names = previous.names ?? {};
  const mine = input.presence.sessions.find(
    (session) => session.sessionId === input.sessionId,
  );
  const me = mine?.builderId ?? previous.me;
  const bySession = new Map(
    input.presence.sessions.map((session) => [session.sessionId, session]),
  );
  const lines: string[] = [];

  const seenOverlaps = new Set(previous.overlapKeys ?? []);
  const overlapKeys: string[] = [];
  for (const overlap of input.presence.overlaps) {
    if (!overlap.sessionIds.includes(input.sessionId)) {
      continue;
    }
    const key = overlapKey(overlap);
    overlapKeys.push(key);
    if (seenOverlaps.has(key)) {
      continue;
    }
    const otherId = overlap.sessionIds.find((id) => id !== input.sessionId);
    const other = otherId ? bySession.get(otherId) : undefined;
    lines.push(
      `Overlap: ${sessionLabel(other, names)} is also changing ${overlap.path}${
        other ? ` ("${other.summary}")` : ""
      }. Coordinate before editing it.`,
    );
  }

  const previousStatuses = previous.taskStatuses ?? {};
  const taskStatuses: Record<string, AgentTaskStatus> = {};
  for (const task of input.tasks) {
    taskStatuses[task.id] = task.status;
    if (previousStatuses[task.id] === task.status || !me) {
      continue;
    }
    if (task.status === "returned" && task.requestedBy === me) {
      lines.push(
        `Task ${task.id} came back: "${task.moveText}"${
          task.artifactUrl ? ` → ${task.artifactUrl}` : ""
        }. Review with \`buffalo task accept ${task.id}\` or \`buffalo task reject ${task.id}\`.`,
      );
    } else if (task.status === "proposed" && task.connectionOwnerId === me) {
      lines.push(
        `Task ${task.id} wants your agent: "${task.moveText}" on ${task.repo}. Start it with \`buffalo task start ${task.id}\`.`,
      );
    }
  }

  const seenSessions = new Set(previous.sessionIds ?? []);
  const sessionIds: string[] = [];
  for (const session of input.presence.sessions) {
    sessionIds.push(session.sessionId);
    if (
      session.sessionId === input.sessionId ||
      seenSessions.has(session.sessionId)
    ) {
      continue;
    }
    lines.push(
      `${capitalize(sessionLabel(session, names))} started: "${session.summary}".`,
    );
  }

  return {
    lines,
    next: { ...previous, me, overlapKeys, taskStatuses, sessionIds },
  };
}

/** A brief already showed everything current, so it becomes the focus baseline. */
export function baselineFromBrief(
  previous: FocusState,
  brief: {
    context: ProjectContext;
    presence: PresenceView;
    tasks: AgentTask[];
    names: Record<string, string>;
  },
  sessionId: string,
): FocusState {
  const { next } = diffFocus(
    { ...previous, names: brief.names },
    { sessionId, presence: brief.presence, tasks: brief.tasks },
  );
  return {
    ...next,
    reference: brief.context.reference,
    projectId: brief.context.reference.projectId,
    names: brief.names,
  };
}

function capitalize(value: string): string {
  return value ? `${value[0]?.toUpperCase() ?? ""}${value.slice(1)}` : value;
}

export class ChangeInputError extends Error {}

function requireId(value: string | undefined, label: string): string {
  const id = value?.trim() ?? "";
  if (!id || !recordIdSchema.safeParse(id).success) {
    throw new ChangeInputError(
      `${label} must use letters, numbers, "-" or "_" (got "${value ?? ""}").`,
    );
  }
  return id;
}

function finiteNumber(
  value: string | undefined,
  label: string,
): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const parsed = Number(value);
  if (!value.trim() || !Number.isFinite(parsed)) {
    throw new ChangeInputError(`${label} must be a number (got "${value}").`);
  }
  return parsed;
}

export interface GoalSetInput {
  id?: string;
  title?: string;
  target?: string;
  unit?: string;
  by?: string;
  current?: string;
}

/** setGoal; flags left off keep the goal's existing values. */
export function buildGoalSet(
  model: ProjectModel,
  input: GoalSetInput,
): ModelChange {
  const id = requireId(input.id, "Goal id");
  const existing = model.goals.find((goal) => goal.id === id);
  const title = input.title?.trim() || existing?.title;
  const unit = input.unit?.trim() || existing?.unit;
  const target = finiteNumber(input.target, "--target") ?? existing?.target;
  if (!title) {
    throw new ChangeInputError("A new goal needs a title.");
  }
  if (target === undefined) {
    throw new ChangeInputError("A new goal needs --target <number>.");
  }
  if (!unit) {
    throw new ChangeInputError("A new goal needs --unit <unit>.");
  }
  if (input.by !== undefined && !/^\d{4}-\d{2}-\d{2}$/u.test(input.by)) {
    throw new ChangeInputError("--by must be YYYY-MM-DD.");
  }
  const current = finiteNumber(input.current, "--current");
  return {
    kind: "setGoal",
    goal: {
      id,
      title,
      unit,
      target,
      targetDate: input.by ?? existing?.targetDate ?? null,
      // Left undefined, the server keeps the goal's current reading.
      current,
    },
  };
}

export function buildGoalObserve(
  id: string | undefined,
  value: string | undefined,
): ModelChange {
  const observed = finiteNumber(value, "Observed value");
  if (observed === undefined) {
    throw new ChangeInputError("Usage: buffalo goal observe <id> <value>");
  }
  return {
    kind: "observeGoal",
    goalId: requireId(id, "Goal id"),
    value: observed,
    observedBy: "owner",
  };
}

export interface PartSetInput {
  id?: string;
  name?: string;
  progress?: string;
  state?: string;
  gaps: string[];
  goalIds: string[];
}

/** setPart replaces the whole part, so merge what the flags leave out. */
export function buildPartSet(
  model: ProjectModel,
  input: PartSetInput,
): ModelChange {
  const id = requireId(input.id, "Part id");
  const existing = model.parts.find((part) => part.id === id);
  const name = input.name?.trim() || existing?.name;
  if (!name) {
    throw new ChangeInputError("A new part needs a name.");
  }
  const progress = finiteNumber(input.progress, "--progress");
  if (
    progress !== undefined &&
    (!Number.isInteger(progress) || progress < 0 || progress > 100)
  ) {
    throw new ChangeInputError("--progress must be a whole number 0-100.");
  }
  const goalIds = input.goalIds.map((goal) => requireId(goal, "--goal"));
  return {
    kind: "setPart",
    part: {
      id,
      name,
      state: input.state?.trim() || existing?.state || null,
      progress: progress ?? existing?.progress ?? null,
      gaps: input.gaps.length
        ? input.gaps.map((gap) => gap.trim()).filter(Boolean)
        : (existing?.gaps ?? []),
      goalIds: goalIds.length ? goalIds : (existing?.goalIds ?? []),
    },
  };
}

export interface MoveAddInput {
  id: string;
  text?: string;
  why?: string;
  goalIds: string[];
  via: string;
}

export function buildMoveAdd(input: MoveAddInput): ModelChange {
  const text = input.text?.trim();
  if (!text) {
    throw new ChangeInputError('Usage: buffalo move add "<text>" --goal <id>');
  }
  const goalIds = input.goalIds.map((goal) => requireId(goal, "--goal"));
  if (!goalIds.length) {
    throw new ChangeInputError("A move needs at least one --goal <id>.");
  }
  return {
    kind: "proposeMove",
    move: {
      id: requireId(input.id, "Move id"),
      text,
      why: input.why?.trim() || undefined,
      goalIds,
      proposedVia: input.via,
    },
  };
}

export function buildMoveClose(
  id: string | undefined,
  outcome: "done" | "dropped",
): ModelChange {
  return { kind: "closeMove", moveId: requireId(id, "Move id"), outcome };
}

/** A short random move id, e.g. "m-k3x9q2". */
export function newMoveId(random: () => number = Math.random): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  let suffix = "";
  for (let index = 0; index < 6; index += 1) {
    suffix += alphabet[Math.floor(random() * alphabet.length)] ?? "x";
  }
  return `m-${suffix}`;
}

/** The caller's connection for a repo, else any Project owner's. */
export function pickConnection(
  connections: readonly AgentConnection[],
  repo: string,
  me: string | undefined,
  explicitId?: string,
): AgentConnection | null {
  if (explicitId) {
    return (
      connections.find((connection) => connection.id === explicitId) ?? null
    );
  }
  const forRepo = connections.filter((connection) =>
    connection.repos.some(
      (candidate) => candidate.toLowerCase() === repo.toLowerCase(),
    ),
  );
  return (
    forRepo.find((connection) => connection.builderId === me) ??
    forRepo[0] ??
    null
  );
}

interface LedgerCoverage {
  area?: string;
  state?: string;
  note?: string;
}

interface LedgerDocument {
  context?: { coverage?: LedgerCoverage[] };
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/gu, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Turns the coverage areas of a Latent PRODUCT_MODEL.md ledger into Project
 * parts. Each area keeps the ledger's own state and its "Next check" as the
 * gap. No progress number is invented: the ledger records none.
 */
export function ledgerPartChanges(
  markdown: string,
  existingPartIds: readonly string[],
): ModelChange[] {
  const block = /```json product-model\n([\s\S]*?)\n```/u.exec(markdown)?.[1];
  if (!block) {
    throw new ChangeInputError(
      "No ```json product-model block found in that file.",
    );
  }
  const ledger: LedgerDocument = JSON.parse(block);
  const coverage = (ledger.context?.coverage ?? []).filter(
    (item) => isString(item.area) && isString(item.note),
  );
  if (coverage.length === 0) {
    throw new ChangeInputError("The ledger has no coverage areas to import.");
  }
  const parts = coverage.slice(0, 12).map((item) => {
    const area = item.area ?? "";
    const note = item.note ?? "";
    const [exists, rawNextCheck] = note.split(/Next check:/u);
    const nextCheck = rawNextCheck?.trim().split(/(?<=\.)\s/u)[0];
    const slug = area
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, "-")
      .replace(/^-|-$/gu, "")
      .slice(0, 40);
    return {
      id: `ledger-${slug}`,
      name: clip(area, 80),
      state: clip(`${item.state ?? "unknown"}: ${exists ?? ""}`, 80),
      progress: null,
      gaps: [
        clip(
          nextCheck
            ? `Next check: ${nextCheck}`
            : (note.split(/(?<=\.)\s/u)[0] ?? note),
          160,
        ),
      ],
      goalIds: [],
    };
  });
  const incoming = new Set(parts.map((part) => part.id));
  const stale = existingPartIds.filter(
    (id) => id.startsWith("ledger-") && !incoming.has(id),
  );
  return [
    ...stale.map((partId): ModelChange => ({ kind: "removePart", partId })),
    ...parts.map((part): ModelChange => ({ kind: "setPart", part })),
  ];
}
