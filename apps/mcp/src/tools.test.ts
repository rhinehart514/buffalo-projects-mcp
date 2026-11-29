import { afterEach, describe, expect, it, vi } from "vitest";
import { withHostedRequestContext } from "./context";
import { projectModelChangeInputSchema } from "./schemas";
import { buffaloTools } from "./tools";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("buffalo.scan_repo root boundary", () => {
  it("rejects an implicit process working directory", async () => {
    vi.stubEnv("BUFFALO_SCAN_CWD", "");

    await expect(buffaloTools["buffalo.scan_repo"].handler({})).rejects.toThrow(
      "requires an explicit cwd",
    );
  });

  it("rejects an unsafe explicit root before scanning", async () => {
    await expect(
      buffaloTools["buffalo.scan_repo"].handler({ cwd: "/" }),
    ).rejects.toThrow("filesystem root");
  });
});

describe("MCP capability surface", () => {
  it("sends source filtering to the API before applying the requested limit", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      expect(url.searchParams.get("own")).toBe("1");
      expect(url.searchParams.get("source")).toBe("github");
      expect(url.searchParams.get("limit")).toBe("10");
      return Response.json({
        entries: [{ id: "github-entry", source: "github_commit" }],
        nextCursor: null,
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const listed = await withHostedRequestContext(
      { baseUrl: "https://buffalo.test", token: "builder-token" },
      () =>
        buffaloTools["buffalo.list_work"].handler({
          source: "github",
          limit: 10,
        }),
    );
    expect(listed.count).toBe(1);
  });

  it("reads all cursor pages for a work summary", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/builder/work-entries") {
        const cursor = url.searchParams.get("cursor");
        return Response.json(
          cursor
            ? {
                entries: [{ id: "second", source: "manual" }],
                nextCursor: null,
              }
            : {
                entries: [{ id: "first", source: "manual" }],
                nextCursor: "first",
              },
        );
      }
      return Response.json({});
    });
    vi.stubGlobal("fetch", fetchMock);
    const summary = await withHostedRequestContext(
      { baseUrl: "https://buffalo.test", token: "builder-token" },
      () => buffaloTools["buffalo.get_work_summary"].handler({ days: 30 }),
    );
    expect(summary.totalEntries).toBe(2);
    expect(
      fetchMock.mock.calls.filter(([input]) =>
        String(input).includes("/api/builder/work-entries"),
      ),
    ).toHaveLength(2);
  });

  it("reports partial Project creation and sends stable idempotency keys", async () => {
    const operations: string[] = [];
    const fetchMock = vi.fn(
      async (_input: string | URL | Request, init?: RequestInit) => {
        operations.push(
          new Headers(init?.headers).get("Idempotency-Key") ?? "",
        );
        return operations.length === 1
          ? Response.json({ project: { id: "created-1" } }, { status: 201 })
          : Response.json({ error: "Unavailable" }, { status: 503 });
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    const projects = [{ title: "First" }, { title: "Second" }];
    const result = await withHostedRequestContext(
      { baseUrl: "https://buffalo.test", token: "builder-token" },
      () => buffaloTools["buffalo.add_projects"].handler({ projects }),
    );
    expect(result.created).toHaveLength(1);
    expect(result.failed).toHaveLength(1);
    expect(operations).toEqual([
      expect.stringMatching(/^mcp:[a-f0-9]{64}$/),
      expect.stringMatching(/^mcp:[a-f0-9]{64}$/),
    ]);
  });

  it("does not publish the retired generic Opportunity matcher", () => {
    expect(Object.keys(buffaloTools)).not.toEqual(
      expect.arrayContaining([
        "buffalo.match_opportunities",
        "buffalo.match_targets",
        "buffalo.get_match_packet",
        "buffalo.submit_matches",
      ]),
    );
  });

  it("keeps a logged WorkEntry attached to its Project and returns an absolute record URL", async () => {
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        expect(String(input)).toBe(
          "https://buffalo.test/api/builder/work-entries",
        );
        expect(JSON.parse(String(init?.body))).toMatchObject({
          title: "Shipped the adapter",
          projectId: "project-1",
          source: "mcp",
        });
        return Response.json(
          {
            entry: { id: "entry-1", projectId: "project-1" },
            handle: "builder",
          },
          { status: 201 },
        );
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await withHostedRequestContext(
      { baseUrl: "https://buffalo.test", token: "builder-token" },
      () =>
        buffaloTools["buffalo.log_work"].handler({
          title: "Shipped the adapter",
          projectId: "project-1",
        }),
    );

    expect(result).toMatchObject({
      entry: { id: "entry-1", projectId: "project-1" },
      handle: "builder",
      url: "https://buffalo.test/b/builder",
    });
  });
});

const hosted = { baseUrl: "https://buffalo.test", token: "builder-token" };

interface RecordedCall {
  method: string;
  path: string;
  search: URLSearchParams;
  body: string;
}

/** Routes fetch by "METHOD /path" and records every call in order. */
function stubHosted(
  routes: Record<string, (call: RecordedCall) => Response>,
): RecordedCall[] {
  const calls: RecordedCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const call = {
        method: init?.method ?? "GET",
        path: url.pathname,
        search: url.searchParams,
        body: String(init?.body ?? ""),
      };
      calls.push(call);
      const route = routes[`${call.method} ${call.path}`];
      return route
        ? route(call)
        : Response.json({ error: "unexpected" }, { status: 500 });
    }),
  );
  return calls;
}

const reference = { ownerId: "owner-1", projectId: "project-1" };

function modelResponse(revision: number) {
  return Response.json({
    context: { reference, title: "Buffalo", access: "edit", ownerIds: ["owner-1"] },
    model: { ...reference, revision, ambition: null, goals: [], parts: [], moves: [] },
  });
}

describe("buffalo.update_project", () => {
  it("sends PUT with the fields the project route accepts", async () => {
    const calls = stubHosted({
      "PUT /api/builder/projects/project-1": () =>
        Response.json({ project: { id: "project-1" } }),
    });
    const result = await withHostedRequestContext(hosted, () =>
      buffaloTools["buffalo.update_project"].handler({
        projectId: "project-1",
        description: "A mural on the rec center wall.",
        evidenceUrls: ["https://example.com/demo"],
      }),
    );
    expect(result).toEqual({ project: { id: "project-1" } });
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0]?.body ?? "")).toEqual({
      description: "A mural on the rec center wall.",
      evidenceBindings: { customUrls: ["https://example.com/demo"] },
    });
  });
});

const storedAsk = {
  id: "ask-1",
  ownerId: "owner-1",
  revision: 2,
  createdAt: "2026-11-24T12:00:00.000Z",
  updatedAt: "2026-11-24T12:00:00.000Z",
  project: reference,
  kind: "need",
  title: "A second pair of hands",
  text: "Two people on Saturdays.",
  reach: null,
  expiresOn: "2026-12-20",
  publication: "draft",
  lifecycle: "open",
  resolution: null,
  sourceFingerprint: "x",
  approvedAt: null,
};

describe("ask tools", () => {
  it("lists a Project's asks and saves only a private draft", async () => {
    const calls = stubHosted({
      "GET /api/building/asks": () => Response.json({ asks: [storedAsk] }),
      "POST /api/building/asks": () => Response.json({ ask: storedAsk }),
    });
    await withHostedRequestContext(hosted, async () => {
      const listed = await buffaloTools["buffalo.list_asks"].handler({
        projectId: "project-1",
      });
      expect(listed.asks.map((ask) => ask.id)).toEqual(["ask-1"]);
      await buffaloTools["buffalo.save_ask"].handler({
        projectId: "project-1",
        kind: "need",
        title: "A second pair of hands",
        text: "Two people on Saturdays.",
        expiresOn: "2026-12-20",
      });
    });
    expect(calls[0]?.search.get("projectId")).toBe("project-1");
    const sent = JSON.parse(calls[1]?.body ?? "");
    expect(sent).toMatchObject({
      action: "save",
      expectedRevision: 0,
      projectId: "project-1",
      reach: null,
    });
    expect(sent.id).toEqual(expect.any(String));
    // No tool publishes: the owner approves the exact words themselves.
    expect(Object.keys(buffaloTools).filter((name) => /_asks?$/u.test(name))).toEqual([
      "buffalo.list_asks",
      "buffalo.save_ask",
      "buffalo.resolve_ask",
      "buffalo.withdraw_ask",
    ]);
  });

  it("reads what came in on a Project and never responds or replies", async () => {
    const calls = stubHosted({
      "GET /api/building/responses": () =>
        Response.json({
          responses: [
            {
              id: "response-1",
              askId: "ask-1",
              subject: "A second pair of hands",
              senderName: "Dan",
              message: "I can prime on Saturdays.",
              reply: null,
              status: "sent",
              createdAt: "2026-11-24T15:00:00.000Z",
            },
          ],
          invites: [],
        }),
    });
    await withHostedRequestContext(hosted, async () => {
      const read = await buffaloTools["buffalo.list_project_responses"].handler(
        { projectId: "project-1" },
      );
      expect(read.responses.map((item) => item.senderName)).toEqual(["Dan"]);
    });
    expect(calls[0]?.search.get("projectId")).toBe("project-1");
    expect(
      Object.keys(buffaloTools).filter((name) => /respon|reply/u.test(name)),
    ).toEqual(["buffalo.list_project_responses"]);
  });

  it("changes an ask against the revision it just read", async () => {
    const calls = stubHosted({
      "GET /api/building/asks": () => Response.json({ asks: [storedAsk] }),
      "POST /api/building/asks": () => Response.json({ ask: storedAsk }),
    });
    await withHostedRequestContext(hosted, async () => {
      await buffaloTools["buffalo.save_ask"].handler({
        projectId: "project-1",
        askId: "ask-1",
        kind: "need",
        title: "A second pair of hands",
        text: "Three people on Saturdays.",
        expiresOn: "2026-12-20",
      });
      await buffaloTools["buffalo.resolve_ask"].handler({
        askId: "ask-1",
        resolution: "Found two",
      });
      await buffaloTools["buffalo.withdraw_ask"].handler({ askId: "ask-1" });
      await expect(
        buffaloTools["buffalo.withdraw_ask"].handler({ askId: "someone-elses" }),
      ).rejects.toThrow("No ask of yours");
    });
    const posts = calls.filter((call) => call.method === "POST");
    expect(posts.map((call) => JSON.parse(call.body))).toMatchObject([
      { action: "save", id: "ask-1", expectedRevision: 2 },
      { action: "resolve", id: "ask-1", expectedRevision: 2, resolution: "Found two" },
      { action: "withdraw", id: "ask-1", expectedRevision: 2 },
    ]);
  });
});

describe("Project model tools", () => {
  it("reads the brief by projectId and passes the session through", async () => {
    const calls = stubHosted({
      "GET /api/project-model/brief": () =>
        Response.json({
          text: "Buffalo — goal: 10 paying orgs",
          context: { reference, title: "Buffalo", access: "edit", ownerIds: ["owner-1"] },
          model: { revision: 3 },
          presence: { sessions: [], overlaps: [] },
          tasks: [],
          names: {},
        }),
    });
    const brief = await withHostedRequestContext(hosted, () =>
      buffaloTools["buffalo.project_brief"].handler({
        projectId: "project-1",
        sessionId: "session-1",
      }),
    );
    expect(brief.text).toBe("Buffalo — goal: 10 paying orgs");
    expect(brief.context.reference).toEqual(reference);
    expect(calls[0]?.search.get("projectId")).toBe("project-1");
    expect(calls[0]?.search.get("sessionId")).toBe("session-1");
  });

  it("changes the model at the current revision under the resolved owner", async () => {
    const calls = stubHosted({
      "GET /api/project-model": () => modelResponse(4),
      "POST /api/project-model": () => modelResponse(5),
    });
    const move = { id: "move-1", text: "Ship the jobs report", goalIds: ["goal-1"] };
    const result = await withHostedRequestContext(hosted, () =>
      buffaloTools["buffalo.project_model_change"].handler({
        projectId: "project-1",
        changes: [{ kind: "proposeMove", move }],
      }),
    );
    expect(result.model.revision).toBe(5);
    expect(result.attempts).toBe(1);
    expect(JSON.parse(calls[1]?.body ?? "")).toEqual({
      project: reference,
      expectedRevision: 4,
      changes: [{ kind: "proposeMove", move }],
    });
  });

  it("re-reads the revision and retries once after a 409", async () => {
    let reads = 0;
    let writes = 0;
    const calls = stubHosted({
      "GET /api/project-model": () => {
        reads += 1;
        return modelResponse(reads === 1 ? 4 : 6);
      },
      "POST /api/project-model": () => {
        writes += 1;
        return writes === 1
          ? Response.json({ error: "This Project model changed." }, { status: 409 })
          : modelResponse(7);
      },
    });
    const result = await withHostedRequestContext(hosted, () =>
      buffaloTools["buffalo.project_model_change"].handler({
        projectId: "project-1",
        changes: [{ kind: "setAmbition", text: "Default way Buffalo gets things done" }],
      }),
    );
    expect(result.attempts).toBe(2);
    const posts = calls.filter((call) => call.method === "POST");
    expect(posts.map((call) => JSON.parse(call.body).expectedRevision)).toEqual([4, 6]);
  });

  it("stops after the second 409 and surfaces the server message", async () => {
    stubHosted({
      "GET /api/project-model": () => modelResponse(4),
      "POST /api/project-model": () =>
        Response.json({ error: "This Project model changed." }, { status: 409 }),
    });
    await expect(
      withHostedRequestContext(hosted, () =>
        buffaloTools["buffalo.project_model_change"].handler({
          projectId: "project-1",
          changes: [{ kind: "removeGoal", goalId: "goal-1" }],
        }),
      ),
    ).rejects.toThrow("This Project model changed.");
  });

  it("rejects malformed ids and moves without a goal before any request", () => {
    expect(
      projectModelChangeInputSchema.safeParse({
        projectId: "project 1",
        changes: [{ kind: "removePart", partId: "part-1" }],
      }).success,
    ).toBe(false);
    expect(
      projectModelChangeInputSchema.safeParse({
        projectId: "project-1",
        changes: [{ kind: "proposeMove", move: { id: "m", text: "Do it", goalIds: [] } }],
      }).success,
    ).toBe(false);
  });

  it("reports focus under the owner reference from the model", async () => {
    const calls = stubHosted({
      "GET /api/project-model": () => modelResponse(1),
      "POST /api/project-model/focus": () =>
        Response.json({
          sessions: [{ sessionId: "session-1" }, { sessionId: "session-2" }],
          overlaps: [{ sessionIds: ["session-1", "session-2"], path: "apps/mcp" }],
        }),
    });
    const presence = await withHostedRequestContext(hosted, () =>
      buffaloTools["buffalo.project_focus"].handler({
        projectId: "project-1",
        sessionId: "session-1",
        agent: "claude-code",
        summary: "Adding Project model tools",
        paths: ["apps/mcp"],
      }),
    );
    expect(presence.overlaps).toHaveLength(1);
    expect(JSON.parse(calls[1]?.body ?? "")).toEqual({
      project: reference,
      focus: {
        sessionId: "session-1",
        agent: "claude-code",
        summary: "Adding Project model tools",
        paths: ["apps/mcp"],
        goalIds: [],
      },
    });
  });
});

describe("Agent task tools", () => {
  const connections = () =>
    Response.json({
      connections: [
        {
          id: "conn-1",
          builderId: "owner-2",
          runner: "claude-routine",
          label: "Jacob's routine",
          repos: ["rhinehart514/Buffalo-Projects"],
        },
      ],
    });
  const task = (status: string, revision: number) =>
    Response.json({ task: { id: "task-1", status, revision } });

  it("resolves the connection owner when proposing a task", async () => {
    const calls = stubHosted({
      "GET /api/project-model": () => modelResponse(2),
      "GET /api/agent-connections/project": connections,
      "POST /api/agent-tasks": () => task("proposed", 1),
    });
    const result = await withHostedRequestContext(hosted, () =>
      buffaloTools["buffalo.agent_task_request"].handler({
        projectId: "project-1",
        moveId: "move-1",
        connectionId: "conn-1",
        repo: "rhinehart514/Buffalo-Projects",
      }),
    );
    expect(result.task.status).toBe("proposed");
    expect(JSON.parse(calls[2]?.body ?? "")).toEqual({
      project: reference,
      moveId: "move-1",
      connectionOwnerId: "owner-2",
      connectionId: "conn-1",
      repo: "rhinehart514/Buffalo-Projects",
    });
  });

  it("names the available connections when the requested one is missing", async () => {
    stubHosted({
      "GET /api/project-model": () => modelResponse(2),
      "GET /api/agent-connections/project": connections,
    });
    await expect(
      withHostedRequestContext(hosted, () =>
        buffaloTools["buffalo.agent_task_request"].handler({
          projectId: "project-1",
          moveId: "move-1",
          connectionId: "conn-9",
          repo: "rhinehart514/Buffalo-Projects",
        }),
      ),
    ).rejects.toThrow("conn-1 (Jacob's routine)");
  });

  it("lists tasks by projectId", async () => {
    const calls = stubHosted({
      "GET /api/agent-tasks": () =>
        Response.json({ tasks: [{ id: "task-1", status: "proposed", revision: 1 }] }),
    });
    const result = await withHostedRequestContext(hosted, () =>
      buffaloTools["buffalo.agent_task_list"].handler({ projectId: "project-1" }),
    );
    expect(result.tasks).toHaveLength(1);
    expect(calls[0]?.search.get("projectId")).toBe("project-1");
  });

  it("reads the task revision when none is given and sends the decision", async () => {
    const calls = stubHosted({
      "GET /api/project-model": () => modelResponse(2),
      "GET /api/agent-tasks": () =>
        Response.json({ tasks: [{ id: "task-1", status: "proposed", revision: 3 }] }),
      "POST /api/agent-tasks/decide": () => task("started", 4),
    });
    const result = await withHostedRequestContext(hosted, () =>
      buffaloTools["buffalo.agent_task_decide"].handler({
        projectId: "project-1",
        taskId: "task-1",
        decision: "start",
      }),
    );
    expect(result.task.status).toBe("started");
    expect(JSON.parse(calls[2]?.body ?? "")).toEqual({
      project: reference,
      taskId: "task-1",
      expectedRevision: 3,
      decision: "start",
    });
  });

  it("sends a returned result with its artifact and refuses one without", async () => {
    const calls = stubHosted({
      "GET /api/project-model": () => modelResponse(2),
      "POST /api/agent-tasks/decide": () => task("returned", 5),
    });
    await withHostedRequestContext(hosted, () =>
      buffaloTools["buffalo.agent_task_decide"].handler({
        projectId: "project-1",
        taskId: "task-1",
        decision: "returned",
        expectedRevision: 4,
        artifactUrl: "https://github.com/rhinehart514/buffalo-projects-mcp/pull/1",
        summary: "Opened the PR",
      }),
    );
    expect(JSON.parse(calls[1]?.body ?? "")).toEqual({
      project: reference,
      taskId: "task-1",
      expectedRevision: 4,
      decision: "returned",
      artifactUrl: "https://github.com/rhinehart514/buffalo-projects-mcp/pull/1",
      summary: "Opened the PR",
    });
    await expect(
      withHostedRequestContext(hosted, () =>
        buffaloTools["buffalo.agent_task_decide"].handler({
          projectId: "project-1",
          taskId: "task-1",
          decision: "returned",
          expectedRevision: 4,
        }),
      ),
    ).rejects.toThrow("needs artifactUrl");
  });
});
