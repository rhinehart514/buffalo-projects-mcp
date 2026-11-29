import { parseGitRemote } from "@buffalo/scanner";
import type {
  OwnerTask as AgentTask,
  OwnerPresence as PresenceView,
  OwnerModel as ProjectModel,
} from "@buffalo/schema";
import { describe, expect, it } from "vitest";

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
  newMoveId,
  parseHookInput,
  parsePorcelainPaths,
  pickConnection,
  resolveSessionId,
  sanitizeRecordId,
  type FocusState,
  ledgerPartChanges,
} from "./projectModelCore.js";

const emptyModel: ProjectModel = {
  revision: 3,
  ambition: null,
  goals: [],
  parts: [],
  moves: [],
};

function task(overrides: Partial<AgentTask>): AgentTask {
  return {
    id: "t-1",
    moveId: "m-1",
    moveText: "Ship the signup fix",
    status: "proposed",
    runner: "claude-routine",
    connectionOwnerId: "uid-me",
    requestedBy: "uid-ana",
    repo: "acme/app",
    externalUrl: null,
    artifactUrl: null,
    revision: 1,
    ...overrides,
  };
}

describe("session id resolution", () => {
  const generate = () => "cli-generated";

  it("prefers the hook's session_id and sanitizes it to the record-id alphabet", () => {
    expect(
      resolveSessionId({
        hookSessionId: "abc.123/def ghi",
        envSessionId: "env-id",
        storedSessionId: "stored",
        generate,
      }),
    ).toEqual({ sessionId: "abc-123-def-ghi", persist: false });
  });

  it("falls back to CLAUDE_SESSION_ID, then the stored id, then a generated one to persist", () => {
    expect(resolveSessionId({ envSessionId: "env_1", generate })).toEqual({
      sessionId: "env_1",
      persist: false,
    });
    expect(
      resolveSessionId({
        hookSessionId: "///",
        storedSessionId: "kept",
        generate,
      }),
    ).toEqual({ sessionId: "kept", persist: false });
    expect(resolveSessionId({ generate })).toEqual({
      sessionId: "cli-generated",
      persist: true,
    });
  });

  it("caps ids at 128 characters and rejects empty results", () => {
    expect(sanitizeRecordId("x".repeat(200))).toHaveLength(128);
    expect(sanitizeRecordId("  ")).toBeNull();
    expect(sanitizeRecordId(undefined)).toBeNull();
  });
});

describe("hook input", () => {
  it("reads session_id and prompt and ignores other fields", () => {
    expect(
      parseHookInput(
        JSON.stringify({
          session_id: "s-1",
          prompt: "fix login",
          hook_event_name: "UserPromptSubmit",
        }),
      ),
    ).toEqual({ sessionId: "s-1", prompt: "fix login" });
  });

  it("returns nothing for empty, non-JSON, or wrongly typed input", () => {
    expect(parseHookInput("")).toEqual({});
    expect(parseHookInput("not json")).toEqual({});
    expect(parseHookInput("{broken")).toEqual({});
    expect(parseHookInput('{"session_id": 42}')).toEqual({
      sessionId: undefined,
      prompt: undefined,
    });
  });

  it("detects Codex from CODEX_* variables", () => {
    expect(detectAgent(["PATH", "CODEX_HOME"])).toBe("codex");
    expect(detectAgent(["PATH", "CLAUDECODE"])).toBe("claude-code");
  });

  it("summarizes from the argument, else the prompt, capped at 160 chars", () => {
    expect(focusSummary("  wiring  brief ", "ignored")).toBe("wiring brief");
    expect(focusSummary("", `line one\n${"y".repeat(300)}`)).toHaveLength(160);
    expect(focusSummary(undefined, undefined)).toBeNull();
  });
});

describe("git parsing", () => {
  it.each([
    [
      "git@github.com:rhinehart514/Buffalo-Projects.git",
      "rhinehart514/Buffalo-Projects",
    ],
    ["https://github.com/acme/app", "acme/app"],
    ["https://github.com/acme/app.git/", "acme/app"],
    ["ssh://git@github.com/acme/my.app.git\n", "acme/my.app"],
  ])("parses %s", (url, expected) => {
    expect(parseGitRemote(url)).toBe(expected);
  });

  it("rejects remotes without an owner/name pair", () => {
    expect(parseGitRemote("acme")).toBeNull();
    expect(parseGitRemote("")).toBeNull();
  });

  it("reads porcelain paths, taking a rename's new path and capping the list", () => {
    const stdout = [
      " M apps/cli/src/index.ts",
      "R  old/name.ts -> new/name.ts",
      '?? "with space.md"',
      " M apps/cli/src/index.ts",
      "",
    ].join("\n");
    expect(parsePorcelainPaths(stdout)).toEqual([
      "apps/cli/src/index.ts",
      "new/name.ts",
      "with space.md",
    ]);
    const many = Array.from({ length: 30 }, (_, i) => `?? f${i}.ts`).join("\n");
    expect(parsePorcelainPaths(many)).toHaveLength(20);
  });
});

describe("focus diffing", () => {
  const presence: PresenceView = {
    sessions: [
      {
        sessionId: "s-me",
        builderId: "uid-me",
        agent: "claude-code",
        summary: "brief command",
        paths: ["apps/cli/src/index.ts"],
      },
      {
        sessionId: "s-ana",
        builderId: "uid-ana",
        agent: "codex",
        summary: "hooks cleanup",
        paths: ["apps/cli/src/index.ts"],
      },
    ],
    overlaps: [
      { sessionIds: ["s-ana", "s-me"], path: "apps/cli/src/index.ts" },
    ],
  };

  it("reports a new overlap, a newly seen agent, and a task waiting on me", () => {
    const { lines, next } = diffFocus(
      { names: { "uid-ana": "Ana" } },
      {
        sessionId: "s-me",
        presence,
        tasks: [
          task({
            id: "t-start",
            status: "proposed",
            connectionOwnerId: "uid-me",
          }),
          task({
            id: "t-other",
            status: "proposed",
            connectionOwnerId: "uid-ana",
          }),
        ],
      },
    );
    expect(lines).toEqual([
      'Overlap: Ana\'s codex session is also changing apps/cli/src/index.ts ("hooks cleanup"). Coordinate before editing it.',
      'Task t-start wants your agent: "Ship the signup fix" on acme/app. Start it with `buffalo task start t-start`.',
      'Ana\'s codex session started: "hooks cleanup".',
    ]);
    expect(next.me).toBe("uid-me");
    expect(next.sessionIds).toEqual(["s-me", "s-ana"]);
  });

  it("prints nothing when nothing changed since the last call", () => {
    const first = diffFocus(
      {},
      { sessionId: "s-me", presence, tasks: [task({})] },
    );
    const second = diffFocus(first.next, {
      sessionId: "s-me",
      presence,
      tasks: [task({})],
    });
    expect(second.lines).toEqual([]);
  });

  it("surfaces a task that returned to the person who requested it", () => {
    const previous: FocusState = {
      me: "uid-ana",
      taskStatuses: { "t-1": "started" },
      sessionIds: ["s-me", "s-ana"],
      overlapKeys: [],
    };
    const { lines } = diffFocus(previous, {
      sessionId: "s-ana",
      presence: { sessions: presence.sessions, overlaps: [] },
      tasks: [
        task({
          status: "returned",
          artifactUrl: "https://github.com/acme/app/pull/9",
        }),
      ],
    });
    expect(lines).toEqual([
      'Task t-1 came back: "Ship the signup fix" → https://github.com/acme/app/pull/9. Review with `buffalo task accept t-1` or `buffalo task reject t-1`.',
    ]);
  });

  it("ignores overlaps between two other sessions", () => {
    const { lines } = diffFocus(
      { sessionIds: ["s-me", "s-ana", "s-bo"] },
      {
        sessionId: "s-me",
        presence: {
          sessions: presence.sessions,
          overlaps: [{ sessionIds: ["s-ana", "s-bo"], path: "x.ts" }],
        },
        tasks: [],
      },
    );
    expect(lines).toEqual([]);
  });

  it("uses a brief as the baseline so the first focus repeats nothing", () => {
    const baseline = baselineFromBrief(
      {},
      {
        context: {
          reference: { ownerId: "uid-me", projectId: "p-1" },
          title: "App",
          access: "edit",
          ownerIds: ["uid-me"],
        },
        presence,
        tasks: [task({})],
        names: { "uid-ana": "Ana" },
      },
      "s-me",
    );
    expect(baseline.reference).toEqual({ ownerId: "uid-me", projectId: "p-1" });
    expect(
      diffFocus(baseline, { sessionId: "s-me", presence, tasks: [task({})] })
        .lines,
    ).toEqual([]);
  });
});

describe("model change building", () => {
  const model: ProjectModel = {
    ...emptyModel,
    goals: [
      {
        id: "g-people",
        title: "People hired",
        unit: "people",
        current: 2,
        target: 10,
        targetDate: "2026-12-31",
      },
    ],
    parts: [
      {
        id: "p-cli",
        name: "CLI",
        state: "beta",
        progress: 40,
        gaps: ["no tests"],
        goalIds: ["g-people"],
      },
    ],
  };

  it("builds a new goal and requires title, target, and unit", () => {
    expect(
      buildGoalSet(emptyModel, {
        id: "g-users",
        title: "Weekly users",
        target: "500",
        unit: "users",
        by: "2026-12-01",
        current: "40",
      }),
    ).toEqual({
      kind: "setGoal",
      goal: {
        id: "g-users",
        title: "Weekly users",
        unit: "users",
        target: 500,
        targetDate: "2026-12-01",
        current: 40,
      },
    });
    expect(() =>
      buildGoalSet(emptyModel, { id: "g-x", title: "X", unit: "u" }),
    ).toThrow(ChangeInputError);
    expect(() =>
      buildGoalSet(emptyModel, {
        id: "bad id",
        title: "X",
        target: "1",
        unit: "u",
      }),
    ).toThrow(ChangeInputError);
    expect(() =>
      buildGoalSet(emptyModel, {
        id: "g",
        title: "X",
        target: "1",
        unit: "u",
        by: "Dec 1",
      }),
    ).toThrow(ChangeInputError);
  });

  it("keeps an existing goal's values when flags are left off", () => {
    expect(buildGoalSet(model, { id: "g-people", target: "12" })).toEqual({
      kind: "setGoal",
      goal: {
        id: "g-people",
        title: "People hired",
        unit: "people",
        target: 12,
        targetDate: "2026-12-31",
      },
    });
  });

  it("observes a goal with a finite number", () => {
    expect(buildGoalObserve("g-people", "-3.5")).toEqual({
      kind: "observeGoal",
      goalId: "g-people",
      value: -3.5,
      observedBy: "owner",
    });
    expect(() => buildGoalObserve("g-people", "lots")).toThrow(
      ChangeInputError,
    );
    expect(() => buildGoalObserve("g-people", undefined)).toThrow(
      ChangeInputError,
    );
  });

  it("merges a part update with the stored part", () => {
    expect(
      buildPartSet(model, {
        id: "p-cli",
        progress: "60",
        gaps: [],
        goalIds: [],
      }),
    ).toEqual({
      kind: "setPart",
      part: {
        id: "p-cli",
        name: "CLI",
        state: "beta",
        progress: 60,
        gaps: ["no tests"],
        goalIds: ["g-people"],
      },
    });
    expect(
      buildPartSet(emptyModel, {
        id: "p-web",
        name: "Web",
        gaps: ["auth", " "],
        goalIds: ["g-1"],
      }),
    ).toEqual({
      kind: "setPart",
      part: {
        id: "p-web",
        name: "Web",
        state: null,
        progress: null,
        gaps: ["auth"],
        goalIds: ["g-1"],
      },
    });
    expect(() =>
      buildPartSet(emptyModel, {
        id: "p",
        name: "P",
        progress: "140",
        gaps: [],
        goalIds: [],
      }),
    ).toThrow(ChangeInputError);
    expect(() =>
      buildPartSet(emptyModel, { id: "p", gaps: [], goalIds: [] }),
    ).toThrow(ChangeInputError);
  });

  it("proposes and closes moves", () => {
    expect(
      buildMoveAdd({
        id: "m-abc",
        text: "Ship brief",
        why: " ",
        goalIds: ["g-people"],
        via: "cli",
      }),
    ).toEqual({
      kind: "proposeMove",
      move: {
        id: "m-abc",
        text: "Ship brief",
        goalIds: ["g-people"],
        proposedVia: "cli",
      },
    });
    expect(() =>
      buildMoveAdd({ id: "m-abc", text: "x", goalIds: [], via: "cli" }),
    ).toThrow(ChangeInputError);
    expect(buildMoveClose("m-abc", "dropped")).toEqual({
      kind: "closeMove",
      moveId: "m-abc",
      outcome: "dropped",
    });
  });

  it("mints move ids in the record-id alphabet", () => {
    expect(newMoveId(() => 0)).toBe("m-aaaaaa");
    expect(newMoveId()).toMatch(/^m-[a-z2-9]{6}$/u);
  });
});

describe("connection choice", () => {
  const connections = [
    {
      id: "c-ana",
      builderId: "uid-ana",
      runner: "cursor-cloud",
      label: "Ana",
      repos: ["acme/app"],
    },
    {
      id: "c-me",
      builderId: "uid-me",
      runner: "claude-routine",
      label: "Mine",
      repos: ["Acme/App"],
    },
    {
      id: "c-web",
      builderId: "uid-me",
      runner: "claude-routine",
      label: "Web",
      repos: ["acme/web"],
    },
  ];

  it("prefers the caller's connection for the repo, then any owner's", () => {
    expect(pickConnection(connections, "acme/app", "uid-me")?.id).toBe("c-me");
    expect(pickConnection(connections, "acme/app", "uid-bo")?.id).toBe("c-ana");
    expect(pickConnection(connections, "acme/none", "uid-me")).toBeNull();
    expect(pickConnection(connections, "acme/app", "uid-me", "c-web")?.id).toBe(
      "c-web",
    );
  });
});

describe("ledgerPartChanges", () => {
  const ledger = [
    "# Product model",
    "```json product-model",
    JSON.stringify({
      context: {
        coverage: [
          {
            area: "Product experience",
            state: "partial",
            note: "Homepage exposes discovery. Next check: Observe an unprompted visitor.",
          },
          {
            area: "Security and privacy",
            state: "partial",
            note: "Deny-all rules exist.",
          },
        ],
      },
    }),
    "```",
  ].join("\n");

  it("turns coverage into parts with the next check as the gap and no invented %", () => {
    const changes = ledgerPartChanges(ledger, ["ledger-old-area", "p-manual"]);
    expect(changes[0]).toEqual({
      kind: "removePart",
      partId: "ledger-old-area",
    });
    expect(changes).toHaveLength(3);
    expect(changes[1]).toEqual({
      kind: "setPart",
      part: {
        id: "ledger-product-experience",
        name: "Product experience",
        state: "partial: Homepage exposes discovery.",
        progress: null,
        gaps: ["Next check: Observe an unprompted visitor."],
        goalIds: [],
      },
    });
  });

  it("refuses a file without a ledger block", () => {
    expect(() => ledgerPartChanges("# nothing here", [])).toThrow(
      /product-model block/u,
    );
  });
});
