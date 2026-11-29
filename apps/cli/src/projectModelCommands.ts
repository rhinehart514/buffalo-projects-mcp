import { retryProjectModelChange } from "@buffalo/project-client";
import { parseGitRemote } from "@buffalo/scanner";
import { readCliSession, updateCliSession } from "./cliSession.js";
import { saveSessionBriefState } from "./briefSnapshot.js";
import { snapshotBrief } from "./contextFile.js";
import type { JsonParser } from "@buffalo/schema";
import {
  ownerBriefResponseSchema,
  ownerModelResponseSchema,
  ownerPresenceSchema,
  ownerTasksResponseSchema,
  ownerTaskResponseSchema,
  ownerConnectionsResponseSchema,
  ownerConnectionResponseSchema,
} from "@buffalo/schema";
import type { RunnerCredential } from "@buffalo/schema";
import type {
  OwnerTask as AgentTask,
  ModelChangeInput as ModelChange,
  OwnerModelResponse as ModelResponse,
  OwnerModel as ProjectModel,
  ProjectReference,
} from "@buffalo/schema";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { promisify } from "node:util";
import { isString } from "@buffalo/schema";
import type { CliOptions } from "./cliOptions.js";
import {
  CliActionError,
  hostedActionError,
  notConnectedError,
  ok,
  printJson,
  printUsageError,
} from "./cliOutput.js";
import {
  cwdPath,
  loginBaseUrl,
  readAuthToken,
  readConfig,
  readState,
} from "./cliWorkspace.js";
import { createAuthenticatedFetch } from "@buffalo/project-client";
import {
  baselineFromBrief,
  buildGoalObserve,
  buildGoalSet,
  buildMoveAdd,
  buildMoveClose,
  buildPartSet,
  ChangeInputError,
  detectAgent,
  diffFocus,
  focusSummary,
  ledgerPartChanges,
  newMoveId,
  parseHookInput,
  parsePorcelainPaths,
  pickConnection,
  resolveSessionId,
  type FocusState,
  type HookInput,
} from "./projectModelCore.js";

const execFileAsync = promisify(execFile);

/** Hooks run on every prompt; a slow network may never stall the agent. */
const HOOK_TIMEOUT_MS = 1_500;
const STDIN_WAIT_MS = 300;

interface ApiSession {
  baseUrl: string;
  token: string;
}

interface ApiFailure {
  ok: false;
  status: number;
  response: Response | null;
  detail?: string;
}

type ApiResult<T> = { ok: true; data: T } | ApiFailure;

interface ErrorBody {
  error?: string;
}

async function apiRequest<T>(
  schema: JsonParser<T>,
  api: ApiSession,
  method: "GET" | "POST" | "DELETE",
  path: string,
  /** JSON request body, already serialized with JSON.stringify. */
  body?: string,
  timeoutMs?: number,
): Promise<ApiResult<T>> {
  const headers = new Headers({ authorization: `Bearer ${api.token}` });
  if (body) {
    headers.set("content-type", "application/json");
  }
  try {
    const response = await createAuthenticatedFetch({ ...api, timeoutMs })(
      path,
      { method, headers, body },
    );
    if (!response.ok) {
      let detail: string | undefined;
      try {
        const parsed: ErrorBody = await response.json();
        detail = isString(parsed.error) ? parsed.error : undefined;
      } catch {
        detail = undefined;
      }
      return { ok: false, status: response.status, response, detail };
    }
    const data = schema.parse(await response.json());
    return { ok: true, data };
  } catch {
    return { ok: false, status: 0, response: null };
  }
}

function failureError(
  failure: ApiFailure,
  action: string,
  baseUrl: string,
): CliActionError {
  if (
    failure.response &&
    (failure.status === 401 || failure.status === 429 || failure.status >= 500)
  ) {
    return hostedActionError(failure.response, action, baseUrl, failure.detail);
  }
  if (!failure.response) {
    return new CliActionError({
      error: `Could not reach Buffalo Projects to ${action}.`,
      next: "Check your connection and retry.",
    });
  }
  return new CliActionError({
    error:
      failure.detail ??
      `Buffalo refused to ${action} (HTTP ${failure.status}).`,
    next:
      failure.status === 403 || failure.status === 404
        ? "Check the Project id in .buffalo/state.json (or pass --project <id>) and that you own or edit it."
        : undefined,
    status: failure.status,
  });
}

async function mustRequest<T>(
  schema: JsonParser<T>,
  api: ApiSession,
  action: string,
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: string,
): Promise<T> {
  const result = await apiRequest(schema, api, method, path, body);
  if (!result.ok) {
    throw failureError(result, action, api.baseUrl);
  }
  return result.data;
}

async function connect(options: CliOptions): Promise<ApiSession | null> {
  const config = await readConfig();
  const token = await readAuthToken(config);
  if (!token) {
    return null;
  }
  return { baseUrl: loginBaseUrl(options, config), token };
}

async function requireConnection(options: CliOptions): Promise<ApiSession> {
  const api = await connect(options);
  if (!api) {
    const config = await readConfig();
    throw notConnectedError(loginBaseUrl(options, config));
  }
  return api;
}

async function projectIdFor(options: CliOptions): Promise<string | null> {
  if (options.project) {
    return options.project;
  }
  const state = await readState();
  return state?.projectId ?? null;
}

async function requireProjectId(options: CliOptions): Promise<string> {
  const projectId = await projectIdFor(options);
  if (!projectId) {
    throw new CliActionError({
      error: "No Buffalo Project is connected to this folder.",
      next: "Run `buffalo push` to connect one, or pass --project <id>.",
    });
  }
  return projectId;
}

function query(projectId: string, extra: [string, string][] = []): string {
  return new URLSearchParams([["projectId", projectId], ...extra]).toString();
}

/** Every `--name value` pair, for flags that repeat (--gap, --goal, --repo). */
export function optionValues(argv: readonly string[], name: string): string[] {
  const values: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const next = argv[index + 1];
    if (argv[index] === name && next !== undefined) {
      values.push(next);
      index += 1;
    }
  }
  return values;
}

function optionValue(
  argv: readonly string[],
  name: string,
): string | undefined {
  return optionValues(argv, name)[0];
}

function focusStatePath(): string {
  return cwdPath(".buffalo", "focus-state.json");
}

async function readJsonFile<T>(path: string, fallback: T): Promise<T> {
  try {
    const parsed: T = JSON.parse(await readFile(path, "utf8"));
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

async function writeJsonFile<T>(path: string, value: T): Promise<void> {
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  } catch {
    // Local coordination state is a cache; losing it only repeats a notice.
  }
}

/** Hook stdin, if a host piped any. Never waits long on an interactive shell. */
async function readHookStdin(): Promise<HookInput> {
  if (process.stdin.isTTY) {
    return {};
  }
  const raw = await new Promise<string>((resolve) => {
    let data = "";
    const finish = () => {
      clearTimeout(timer);
      process.stdin.off("data", onData);
      process.stdin.off("end", finish);
      process.stdin.off("error", finish);
      process.stdin.pause();
      resolve(data);
    };
    const onData = (chunk: Buffer | string) => {
      data += chunk.toString();
    };
    const timer = setTimeout(finish, STDIN_WAIT_MS);
    process.stdin.on("data", onData);
    process.stdin.once("end", finish);
    process.stdin.once("error", finish);
  });
  return parseHookInput(raw);
}

async function sessionIdFor(hook: HookInput): Promise<string> {
  const file = await readCliSession();
  const resolved = resolveSessionId({
    hookSessionId: hook.sessionId,
    envSessionId: process.env["CLAUDE_SESSION_ID"],
    storedSessionId: isString(file.sessionId) ? file.sessionId : undefined,
    generate: () => `cli-${randomUUID()}`,
  });
  if (resolved.persist) {
    try {
      await updateCliSession((current) => ({
        ...current,
        sessionId: resolved.sessionId,
      }));
    } catch {
      // Session persistence is optional for prompt hooks.
    }
  }
  return resolved.sessionId;
}

async function gitOutput(args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd: process.cwd(),
      timeout: 1_000,
      maxBuffer: 1024 * 1024,
    });
    return stdout;
  } catch {
    return null;
  }
}

async function originRepo(): Promise<string | null> {
  const url = await gitOutput(["remote", "get-url", "origin"]);
  return url ? parseGitRemote(url) : null;
}

// The Project's live model as a SessionStart block: goals, parts, open moves,
// who else is working, and tasks waiting on this person. Fails quiet and exits
// 0 like `buffalo context` — a brief may never block a session.

export async function briefCommand(
  argv: readonly string[],
  options: CliOptions,
): Promise<number> {
  const hook = await readHookStdin();
  const api = await connect(options);
  const projectId = await projectIdFor(options);
  if (!api || !projectId) {
    if (options.json) {
      printJson({ ok: false, error: api ? "no_project" : "not_connected" });
    }
    return 0;
  }
  const sessionId = await sessionIdFor(hook);
  const budget = Number(optionValue(argv, "--budget"));
  const extra: [string, string][] = [["sessionId", sessionId]];
  if (Number.isFinite(budget) && budget > 0) {
    extra.push([
      "budget",
      String(Math.min(20_000, Math.max(1_000, Math.round(budget)))),
    ]);
  }
  const result = await apiRequest(
    ownerBriefResponseSchema,
    api,
    "GET",
    `/api/project-model/brief?${query(projectId, extra)}`,
  );
  if (!result.ok) {
    if (options.json) {
      printJson({
        ok: false,
        error: result.detail ?? "brief_unavailable",
        status: result.status,
      });
    }
    return 0;
  }
  const brief = result.data;
  const previous = await readJsonFile<FocusState>(focusStatePath(), {});
  await writeJsonFile(
    focusStatePath(),
    baselineFromBrief(
      previous.projectId === projectId ? previous : {},
      brief,
      sessionId,
    ),
  );
  // The brief just showed everything current: it is `brief --since`'s baseline.
  await saveSessionBriefState({
    sessionId,
    projectId,
    checkedAt: Date.now(),
    snapshot: snapshotBrief(brief, sessionId),
  });
  if (options.json) {
    printJson({ ok: true, sessionId, ...brief });
    return 0;
  }
  if (brief.text.trim()) {
    console.log(brief.text);
  }
  return 0;
}

// The UserPromptSubmit hook: report what this session is touching, then print
// only what changed since the last prompt. Silent when nothing changed.

async function referenceFor(
  api: ApiSession,
  projectId: string,
  cached: FocusState,
  timeoutMs?: number,
): Promise<ProjectReference | null> {
  if (cached.projectId === projectId && cached.reference) {
    return cached.reference;
  }
  const result = await apiRequest(
    ownerModelResponseSchema,
    api,
    "GET",
    `/api/project-model?${query(projectId)}`,
    undefined,
    timeoutMs,
  );
  return result.ok ? result.data.context.reference : null;
}

export async function focusCommand(
  summaryArg: string,
  options: CliOptions,
): Promise<number> {
  try {
    const hook = await readHookStdin();
    const api = await connect(options);
    const projectId = await projectIdFor(options);
    if (!api || !projectId) {
      return 0;
    }
    const summary = focusSummary(summaryArg, hook.prompt);
    const sessionId = await sessionIdFor(hook);
    const stored = await readJsonFile<FocusState>(focusStatePath(), {});
    const previous = stored.projectId === projectId ? stored : {};
    const reference = await referenceFor(
      api,
      projectId,
      previous,
      HOOK_TIMEOUT_MS,
    );
    if (!reference) {
      return 0;
    }
    const status = await gitOutput([
      "status",
      "--porcelain",
      "--untracked-files=all",
    ]);
    const paths = status ? parsePorcelainPaths(status) : [];
    const [presence, tasks] = await Promise.all([
      summary
        ? apiRequest(
            ownerPresenceSchema,
            api,
            "POST",
            "/api/project-model/focus",
            JSON.stringify({
              project: reference,
              focus: {
                sessionId,
                agent: detectAgent(Object.keys(process.env)),
                summary,
                paths,
              },
            }),
            HOOK_TIMEOUT_MS,
          )
        : apiRequest(
            ownerPresenceSchema,
            api,
            "GET",
            `/api/project-model/focus?${query(projectId, [["ownerId", reference.ownerId]])}`,
            undefined,
            HOOK_TIMEOUT_MS,
          ),
      apiRequest(
        ownerTasksResponseSchema,
        api,
        "GET",
        `/api/agent-tasks?${query(projectId, [["ownerId", reference.ownerId]])}`,
        undefined,
        HOOK_TIMEOUT_MS,
      ),
    ]);
    if (!presence.ok) {
      return 0;
    }
    const diff = diffFocus(
      { ...previous, reference, projectId },
      {
        sessionId,
        presence: presence.data,
        tasks: tasks.ok ? tasks.data.tasks : [],
      },
    );
    // Without a task read, keep the old statuses so nothing is skipped later.
    const next = tasks.ok
      ? diff.next
      : { ...diff.next, taskStatuses: previous.taskStatuses };
    await writeJsonFile(focusStatePath(), next);
    if (options.json) {
      printJson({ ok: true, sessionId, changes: diff.lines });
      return 0;
    }
    if (diff.lines.length) {
      console.log(
        [
          "# Buffalo Projects — since your last prompt",
          ...diff.lines.map((line) => `- ${line}`),
        ].join("\n"),
      );
    }
  } catch {
    // A coordination notice is optional; the prompt must always go through.
  }
  return 0;
}

// Each edit reads the model's revision, posts the change, and on a 409
// (someone else wrote first) rebuilds the change on the fresh model once.

async function changeModel(
  api: ApiSession,
  projectId: string,
  action: string,
  build: (model: ProjectModel) => ModelChange[],
): Promise<ModelResponse> {
  const { result } = await retryProjectModelChange(
    () =>
      mustRequest(
        ownerModelResponseSchema,
        api,
        "read the Project model",
        "GET",
        `/api/project-model?${query(projectId)}`,
      ),
    (current) =>
      apiRequest(
        ownerModelResponseSchema,
        api,
        "POST",
        "/api/project-model",
        JSON.stringify({
          project: current.context.reference,
          expectedRevision: current.model.revision,
          changes: build(current.model),
        }),
      ),
    (response) => !response.ok && response.status === 409,
  );
  if (!result.ok) throw failureError(result, action, api.baseUrl);
  return result.data;
}

function modelSummary(model: ProjectModel): string[] {
  const open = model.moves.filter((move) => move.status === "open").length;
  return [
    `${model.goals.length} goal${model.goals.length === 1 ? "" : "s"}, ${model.parts.length} part${
      model.parts.length === 1 ? "" : "s"
    }, ${open} open move${open === 1 ? "" : "s"} · revision ${model.revision}`,
  ];
}

async function runModelEdit(
  options: CliOptions,
  action: string,
  build: (model: ProjectModel) => ModelChange[],
  confirmation: (model: ProjectModel) => string,
): Promise<number> {
  const api = await requireConnection(options);
  const projectId = await requireProjectId(options);
  let result: ModelResponse;
  try {
    result = await changeModel(api, projectId, action, build);
  } catch (error) {
    if (error instanceof ChangeInputError) {
      throw new CliActionError({ error: error.message });
    }
    throw error;
  }
  if (options.json) {
    printJson({ ok: true, ...result });
    return 0;
  }
  ok(confirmation(result.model), modelSummary(result.model));
  return 0;
}

export async function goalCommand(
  subcommand: string | undefined,
  rest: string[],
  argv: readonly string[],
  options: CliOptions,
): Promise<number> {
  const [id, second] = rest;
  if (subcommand === "set") {
    return await runModelEdit(
      options,
      "set the goal",
      (model) => [
        buildGoalSet(model, {
          id,
          title: rest.slice(1).join(" ") || undefined,
          target: optionValue(argv, "--target"),
          unit: optionValue(argv, "--unit"),
          by: optionValue(argv, "--by"),
          current: optionValue(argv, "--current"),
        }),
      ],
      () => `Goal ${id ?? ""} set`,
    );
  }
  if (subcommand === "observe") {
    return await runModelEdit(
      options,
      "record the goal reading",
      () => [buildGoalObserve(id, second)],
      (model) => {
        const goal = model.goals.find((candidate) => candidate.id === id);
        return goal
          ? `${goal.title}: ${goal.current ?? "?"} / ${goal.target} ${goal.unit}`
          : `Goal ${id ?? ""} observed`;
      },
    );
  }
  printUsageError(
    options,
    'Usage: buffalo goal set <id> "<title>" --target N --unit U [--by YYYY-MM-DD] [--current N] | buffalo goal observe <id> <value>',
  );
  return 1;
}

export async function partCommand(
  subcommand: string | undefined,
  rest: string[],
  argv: readonly string[],
  options: CliOptions,
): Promise<number> {
  if (subcommand !== "set") {
    printUsageError(
      options,
      'Usage: buffalo part set <id> "<name>" [--progress N] [--state "..."] [--gap "..."]... [--goal id]...',
    );
    return 1;
  }
  const [id] = rest;
  return await runModelEdit(
    options,
    "set the part",
    (model) => [
      buildPartSet(model, {
        id,
        name: rest.slice(1).join(" ") || undefined,
        progress: optionValue(argv, "--progress"),
        state: optionValue(argv, "--state"),
        gaps: optionValues(argv, "--gap"),
        goalIds: optionValues(argv, "--goal"),
      }),
    ],
    () => `Part ${id ?? ""} set`,
  );
}

export async function modelCommand(
  subcommand: string | undefined,
  rest: string[],
  options: CliOptions,
): Promise<number> {
  if (subcommand !== "import-ledger") {
    printUsageError(
      options,
      "Usage: buffalo model import-ledger [PRODUCT_MODEL.md]",
    );
    return 1;
  }
  const path = rest[0] ?? "PRODUCT_MODEL.md";
  const markdown = await readFile(path, "utf8").catch(() => null);
  if (markdown === null) {
    throw new CliActionError({ error: `Could not read ${path}.` });
  }
  return await runModelEdit(
    options,
    "import the ledger",
    (model) =>
      ledgerPartChanges(
        markdown,
        model.parts.map((part) => part.id),
      ),
    (model) =>
      `Imported ${model.parts.filter((part) => part.id.startsWith("ledger-")).length} parts from ${path}`,
  );
}

export async function moveCommand(
  subcommand: string | undefined,
  rest: string[],
  argv: readonly string[],
  options: CliOptions,
): Promise<number> {
  if (subcommand === "add") {
    const moveId = newMoveId();
    return await runModelEdit(
      options,
      "add the move",
      () => [
        buildMoveAdd({
          id: moveId,
          text: rest.join(" "),
          why: optionValue(argv, "--why"),
          goalIds: optionValues(argv, "--goal"),
          via: "cli",
        }),
      ],
      () => `Move ${moveId} added`,
    );
  }
  if (subcommand === "done" || subcommand === "drop") {
    const outcome = subcommand === "done" ? "done" : "dropped";
    return await runModelEdit(
      options,
      `close the move`,
      () => [buildMoveClose(rest[0], outcome)],
      () => `Move ${rest[0] ?? ""} ${outcome}`,
    );
  }
  printUsageError(
    options,
    'Usage: buffalo move add "<text>" --goal <id> [--why "..."] | buffalo move done|drop <id>',
  );
  return 1;
}

export async function agentCommand(
  subcommand: string | undefined,
  rest: string[],
  argv: readonly string[],
  options: CliOptions,
): Promise<number> {
  const usageText =
    "Usage: buffalo agent connect claude-routine --routine <id> --token <t> --repo owner/name [--label <name>] | buffalo agent connect cursor --key <k> --repo owner/name | buffalo agent list";
  if (subcommand === "list") {
    const api = await requireConnection(options);
    const data = await mustRequest(
      ownerConnectionsResponseSchema,
      api,
      "list your agent connections",
      "GET",
      "/api/agent-connections",
    );
    if (options.json) {
      printJson({ ok: true, connections: data.connections });
      return 0;
    }
    if (!data.connections.length) {
      console.log(
        "No agents connected. Try `buffalo agent connect claude-routine --routine <id> --token <t> --repo owner/name`.",
      );
      return 0;
    }
    for (const connection of data.connections) {
      console.log(
        `  ${connection.id}  ${connection.runner}  ${connection.label}  ${connection.repos.join(", ")}`,
      );
    }
    return 0;
  }
  if (subcommand !== "connect") {
    printUsageError(options, usageText);
    return 1;
  }

  const runner = rest[0];
  const repos = optionValues(argv, "--repo");
  if (!repos.length) {
    const origin = await originRepo();
    if (origin) {
      repos.push(origin);
    }
  }
  let credential: RunnerCredential;
  if (runner === "claude-routine") {
    const routineId = optionValue(argv, "--routine");
    const token = optionValue(argv, "--token");
    if (!routineId || !token) {
      printUsageError(options, usageText);
      return 1;
    }
    credential = { runner: "claude-routine", routineId, token };
  } else if (runner === "cursor" || runner === "cursor-cloud") {
    const apiKey = optionValue(argv, "--key");
    if (!apiKey) {
      printUsageError(options, usageText);
      return 1;
    }
    credential = { runner: "cursor-cloud", apiKey };
  } else {
    printUsageError(options, usageText);
    return 1;
  }
  if (!repos.length) {
    printUsageError(options, "Pass --repo owner/name (no git origin found).");
    return 1;
  }

  const api = await requireConnection(options);
  const label =
    optionValue(argv, "--label") ??
    `${runner === "claude-routine" ? "Claude routine" : "Cursor"} · ${repos[0]}`;
  const created = await mustRequest(
    ownerConnectionResponseSchema,
    api,
    "connect the agent",
    "POST",
    "/api/agent-connections",
    JSON.stringify({ label, repos, credential }),
  );
  let prompt: string | undefined;
  if (credential.runner === "claude-routine") {
    const listed = await apiRequest(
      ownerConnectionsResponseSchema,
      api,
      "GET",
      "/api/agent-connections",
    );
    prompt = listed.ok ? listed.data.claudeRoutinePrompt : undefined;
  }
  if (options.json) {
    printJson({
      ok: true,
      connection: created.connection,
      claudeRoutinePrompt: prompt,
    });
    return 0;
  }
  ok(`Agent connected: ${created.connection.label}`, [
    `id ${created.connection.id} · ${created.connection.repos.join(", ")}`,
  ]);
  if (prompt) {
    console.log(
      "\n  Paste this as the routine's prompt so it accepts Buffalo tasks:\n",
    );
    console.log(prompt);
  }
  return 0;
}

async function myBuilderId(api: ApiSession): Promise<string | undefined> {
  const mine = await apiRequest(
    ownerConnectionsResponseSchema,
    api,
    "GET",
    "/api/agent-connections",
  );
  if (mine.ok && mine.data.connections[0]) {
    return mine.data.connections[0].builderId;
  }
  const cached = await readJsonFile<FocusState>(focusStatePath(), {});
  return cached.me;
}

function taskLine(task: AgentTask): string {
  const link = task.artifactUrl ?? task.externalUrl;
  return `  ${task.id}  ${task.status.padEnd(9)}  ${task.moveText}  [${task.repo}]${link ? `  ${link}` : ""}`;
}

async function readTasks(
  api: ApiSession,
  projectId: string,
): Promise<AgentTask[]> {
  const data = await mustRequest(
    ownerTasksResponseSchema,
    api,
    "list agent tasks",
    "GET",
    `/api/agent-tasks?${query(projectId)}`,
  );
  return data.tasks;
}

async function projectReference(
  api: ApiSession,
  projectId: string,
): Promise<ProjectReference> {
  const data = await mustRequest(
    ownerModelResponseSchema,
    api,
    "read the Project",
    "GET",
    `/api/project-model?${query(projectId)}`,
  );
  return data.context.reference;
}

export async function taskCommand(
  subcommand: string | undefined,
  rest: string[],
  argv: readonly string[],
  options: CliOptions,
): Promise<number> {
  const usageText =
    "Usage: buffalo task request <moveId> [--agent <connectionId>] [--repo owner/name] [--note <text>] | buffalo task list | buffalo task start|cancel|accept|reject <taskId> | buffalo task returned <taskId> <prUrl>";

  if (subcommand === "list") {
    const api = await requireConnection(options);
    const projectId = await requireProjectId(options);
    let tasks = await readTasks(api, projectId);
    const me = await myBuilderId(api);
    const mineStarted = tasks.filter(
      (task) => task.status === "started" && task.connectionOwnerId === me,
    );
    if (mineStarted.length) {
      const reference = await projectReference(api, projectId);
      await Promise.all(
        mineStarted.map((task) =>
          apiRequest(
            ownerTaskResponseSchema,
            api,
            "POST",
            "/api/agent-tasks/sync",
            JSON.stringify({ project: reference, taskId: task.id }),
          ),
        ),
      );
      tasks = await readTasks(api, projectId);
    }
    if (options.json) {
      printJson({ ok: true, tasks });
      return 0;
    }
    if (!tasks.length) {
      console.log(
        "No agent tasks on this Project. Send one with `buffalo task request <moveId>`.",
      );
      return 0;
    }
    for (const task of tasks) {
      console.log(taskLine(task));
    }
    return 0;
  }

  if (subcommand === "request") {
    const moveId = rest[0];
    if (!moveId) {
      printUsageError(options, usageText);
      return 1;
    }
    const repo = optionValue(argv, "--repo") ?? (await originRepo());
    if (!repo) {
      printUsageError(options, "Pass --repo owner/name (no git origin found).");
      return 1;
    }
    const api = await requireConnection(options);
    const projectId = await requireProjectId(options);
    const [reference, projectConnections, me] = await Promise.all([
      projectReference(api, projectId),
      mustRequest(
        ownerConnectionsResponseSchema,
        api,
        "list this Project's agents",
        "GET",
        `/api/agent-connections/project?${query(projectId)}`,
      ),
      myBuilderId(api),
    ]);
    const connection = pickConnection(
      projectConnections.connections,
      repo,
      me,
      optionValue(argv, "--agent"),
    );
    if (!connection) {
      throw new CliActionError({
        error: `No connected agent on this Project covers ${repo}.`,
        next: "Connect one with `buffalo agent connect claude-routine --routine <id> --token <t> --repo owner/name`.",
      });
    }
    const note = options.note;
    const created = await mustRequest(
      ownerTaskResponseSchema,
      api,
      "request the agent task",
      "POST",
      "/api/agent-tasks",
      JSON.stringify({
        project: reference,
        moveId,
        connectionOwnerId: connection.builderId,
        connectionId: connection.id,
        repo,
        note: note || undefined,
      }),
    );
    if (options.json) {
      printJson({ ok: true, task: created.task });
      return 0;
    }
    ok(
      `Task ${created.task.id} ${created.task.status}`,
      [
        `"${created.task.moveText}" → ${connection.label} on ${repo}`,
        created.task.status === "proposed"
          ? connection.builderId === me
            ? `Start it with \`buffalo task start ${created.task.id}\`.`
            : "Waiting for the agent's owner to start it."
          : "",
      ].filter(Boolean),
    );
    return 0;
  }

  const decisions = ["start", "cancel", "accept", "reject", "returned"];
  if (subcommand && decisions.includes(subcommand)) {
    const taskId = rest[0];
    const artifactUrl = rest[1];
    if (!taskId || (subcommand === "returned" && !artifactUrl)) {
      printUsageError(options, usageText);
      return 1;
    }
    const api = await requireConnection(options);
    const projectId = await requireProjectId(options);
    const [tasks, reference] = await Promise.all([
      readTasks(api, projectId),
      projectReference(api, projectId),
    ]);
    const task = tasks.find((candidate) => candidate.id === taskId);
    const returned = subcommand === "returned";
    if (!task) {
      throw new CliActionError({
        error: `No task ${taskId} on this Project.`,
        next: "List tasks with `buffalo task list`.",
      });
    }
    const body = {
      project: reference,
      taskId,
      expectedRevision: task.revision,
      decision: subcommand,
      // JSON drops the undefined keys, so each decision sends only its fields.
      artifactUrl: returned ? artifactUrl : undefined,
      summary: returned ? options.note || undefined : undefined,
      note: returned ? undefined : options.note || undefined,
    };
    const decided = await mustRequest(
      ownerTaskResponseSchema,
      api,
      `${subcommand} the task`,
      "POST",
      "/api/agent-tasks/decide",
      JSON.stringify(body),
    );
    if (options.json) {
      printJson({ ok: true, task: decided.task });
      return 0;
    }
    ok(`Task ${decided.task.id} ${decided.task.status}`, [
      taskLine(decided.task).trim(),
    ]);
    return 0;
  }

  printUsageError(options, usageText);
  return 1;
}

/** The Project plumbing `buffalo context --write` and `brief --since` share. */
export {
  apiRequest,
  connect,
  HOOK_TIMEOUT_MS,
  projectIdFor,
  query,
  readHookStdin,
  sessionIdFor,
};
