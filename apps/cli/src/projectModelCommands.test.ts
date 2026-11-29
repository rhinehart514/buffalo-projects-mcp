import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseOptions } from "./cliOptions";
import {
  briefCommand,
  focusCommand,
  goalCommand,
  optionValues,
} from "./projectModelCommands";
import { hooksCommand } from "./recordCommands";

interface SentRequest {
  method: string;
  path: string;
  body: string | null;
}

interface HookFile {
  hooks: Record<string, { hooks: { command: string }[] }[]>;
}

const reference = { ownerId: "uid-me", projectId: "p-1" };
const context = {
  reference,
  title: "App",
  access: "edit",
  ownerIds: ["uid-me"],
};

function model(revision: number) {
  return { revision, ambition: null, goals: [], parts: [], moves: [] };
}

function json<T>(status: number, body: T): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe.sequential("project model commands", () => {
  const originalCwd = process.cwd();
  const originalFetch = globalThis.fetch;
  const originalToken = process.env["BUFFALO_TOKEN"];
  const originalConfigHome = process.env["BUFFALO_CONFIG_HOME"];
  const originalSession = process.env["CLAUDE_SESSION_ID"];
  let root = "";
  let sent: SentRequest[] = [];

  function stubFetch(handler: (request: SentRequest) => Response) {
    globalThis.fetch = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        const request: SentRequest = {
          method: init?.method ?? "GET",
          path: `${url.pathname}${url.search}`,
          body: init?.body ? String(init.body) : null,
        };
        sent.push(request);
        return handler(request);
      },
    );
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "buffalo-cli-model-"));
    process.chdir(root);
    process.env["BUFFALO_TOKEN"] = "bp_test";
    process.env["BUFFALO_CONFIG_HOME"] = root;
    process.env["CLAUDE_SESSION_ID"] = "sess.one";
    sent = [];
    await mkdir(join(root, ".buffalo"), { recursive: true });
    await writeFile(
      join(root, ".buffalo", "state.json"),
      JSON.stringify({ projectId: "p-1" }),
    );
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(async () => {
    process.chdir(originalCwd);
    globalThis.fetch = originalFetch;
    const restore: [string, string | undefined][] = [
      ["BUFFALO_TOKEN", originalToken],
      ["BUFFALO_CONFIG_HOME", originalConfigHome],
      ["CLAUDE_SESSION_ID", originalSession],
    ];
    for (const [key, value] of restore) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  it("collects repeated flags", () => {
    expect(
      optionValues(["--gap", "a", "--goal", "g", "--gap", "b"], "--gap"),
    ).toEqual(["a", "b"]);
  });

  it("brief prints the server text with a sanitized session id and seeds focus state", async () => {
    stubFetch(() =>
      json(200, {
        text: "# App — brief",
        context,
        model: model(1),
        presence: { sessions: [], overlaps: [] },
        tasks: [],
        names: { "uid-me": "Jacob" },
      }),
    );
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await expect(
      briefCommand(["--budget", "4000"], parseOptions([])),
    ).resolves.toBe(0);

    expect(sent[0]?.path).toBe(
      "/api/project-model/brief?projectId=p-1&sessionId=sess-one&budget=4000",
    );
    expect(log).toHaveBeenCalledWith("# App — brief");
    const state: { reference: typeof reference } = JSON.parse(
      await readFile(join(root, ".buffalo", "focus-state.json"), "utf8"),
    );
    expect(state.reference).toEqual(reference);
  });

  it("brief exits 0 silently when the server fails", async () => {
    stubFetch(() => json(500, { error: "down" }));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await expect(briefCommand([], parseOptions([]))).resolves.toBe(0);
    expect(log).not.toHaveBeenCalled();
  });

  it("focus reports this session, then prints only new changes", async () => {
    const presence = {
      sessions: [
        {
          sessionId: "sess-one",
          builderId: "uid-me",
          agent: "claude-code",
          summary: "x",
          paths: [],
        },
        {
          sessionId: "s-ana",
          builderId: "uid-ana",
          agent: "codex",
          summary: "hooks",
          paths: [],
        },
      ],
      overlaps: [],
    };
    stubFetch((request) => {
      if (request.path.startsWith("/api/project-model?")) {
        return json(200, { context, model: model(1) });
      }
      if (request.path === "/api/project-model/focus") {
        return json(200, presence);
      }
      return json(200, { tasks: [] });
    });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await expect(
      focusCommand("wire the brief", parseOptions([])),
    ).resolves.toBe(0);
    const post = sent.find(
      (request) => request.path === "/api/project-model/focus",
    );
    expect(JSON.parse(post?.body ?? "{}")).toMatchObject({
      project: reference,
      focus: { sessionId: "sess-one", summary: "wire the brief" },
    });
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0]?.[0])).toContain(
      'codex session started: "hooks"',
    );

    log.mockClear();
    sent = [];
    await expect(
      focusCommand("wire the brief", parseOptions([])),
    ).resolves.toBe(0);
    // The cached Project reference skips the model read on later prompts.
    expect(
      sent.some((request) => request.path.startsWith("/api/project-model?")),
    ).toBe(false);
    expect(log).not.toHaveBeenCalled();
  });

  it("focus never fails the prompt when the network throws", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("offline");
    });
    await expect(focusCommand("anything", parseOptions([]))).resolves.toBe(0);
  });

  it("goal set retries once on a revision conflict", async () => {
    let reads = 0;
    let writes = 0;
    stubFetch((request) => {
      if (request.method === "GET") {
        reads += 1;
        return json(200, { context, model: model(reads) });
      }
      writes += 1;
      return writes === 1
        ? json(409, { error: "Project model changed" })
        : json(200, { context, model: model(9) });
    });
    const argv = [
      "goal",
      "set",
      "g-users",
      "Weekly users",
      "--target",
      "500",
      "--unit",
      "users",
    ];

    await expect(
      goalCommand("set", ["g-users", "Weekly users"], argv, parseOptions(argv)),
    ).resolves.toBe(0);

    const posts = sent.filter((request) => request.method === "POST");
    expect(
      posts.map((request) => JSON.parse(request.body ?? "{}").expectedRevision),
    ).toEqual([1, 2]);
    expect(JSON.parse(posts[1]?.body ?? "{}").changes).toEqual([
      {
        kind: "setGoal",
        goal: {
          id: "g-users",
          title: "Weekly users",
          unit: "users",
          target: 500,
          targetDate: null,
        },
      },
    ]);
  });

  it("hooks install adds brief and focus when a Project is linked, and uninstall removes them", async () => {
    const options = parseOptions([]);
    await expect(hooksCommand("install", options)).resolves.toBe(0);
    const settingsPath = join(root, ".claude", "settings.json");
    const installed: HookFile = JSON.parse(
      await readFile(settingsPath, "utf8"),
    );
    const commands = (event: string) =>
      (installed.hooks[event] ?? []).flatMap((group) =>
        group.hooks.map((hook) => hook.command),
      );
    expect(commands("SessionStart")).toEqual([
      "buffalo context",
      "buffalo brief",
    ]);
    expect(commands("UserPromptSubmit")).toEqual([
      "buffalo focus",
      "buffalo brief --since auto --model-only",
    ]);
    expect(commands("PreCompact")).toEqual(["buffalo context --write --quiet"]);
    expect(commands("PostCompact")).toEqual(["buffalo brief"]);

    // Installing again adds nothing.
    await expect(hooksCommand("install", options)).resolves.toBe(0);
    const again: HookFile = JSON.parse(await readFile(settingsPath, "utf8"));
    expect(again).toEqual(installed);

    await expect(hooksCommand("uninstall", options)).resolves.toBe(0);
    const removed: HookFile = JSON.parse(await readFile(settingsPath, "utf8"));
    expect(removed.hooks).toEqual({});
  });
});
