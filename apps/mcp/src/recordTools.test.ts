import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { FUNDING_TOOL_NAMES } from "./fundingTools.js";
import { HANDOFF_TOOL_NAMES } from "./handoffTools.js";
import { RECORD_TOOL_NAMES } from "./recordTools.js";
import { createProjectRecordMcpServer } from "./servers.js";
import { TEAM_TOOL_NAMES } from "./teamTools.js";
import { WEEK_TOOL_NAMES } from "./weekTools.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function withClient<T>(run: (client: Client) => Promise<T>): Promise<T> {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const server = createProjectRecordMcpServer();
  const client = new Client({ name: "record-protocol-test", version: "0.0.0" });
  try {
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);
    return await run(client);
  } finally {
    await Promise.all([client.close(), server.close()]);
  }
}

describe("project record tools", () => {
  it("list six record tools plus funding, the two team tools, handoffs and the week, with honest annotations", async () => {
    const tools = await withClient(
      async (client) => (await client.listTools()).tools,
    );
    const names: readonly string[] = RECORD_TOOL_NAMES;
    // The record, funding and teams, nothing else: no scanner or legacy project tools.
    expect(tools.map((tool) => tool.name).sort()).toEqual(
      [
        ...names,
        ...FUNDING_TOOL_NAMES,
        ...TEAM_TOOL_NAMES,
        ...HANDOFF_TOOL_NAMES,
        ...WEEK_TOOL_NAMES,
      ].sort(),
    );
    const record = tools.filter((tool) => names.includes(tool.name));
    expect(record).toHaveLength(6);
    expect(tools).toHaveLength(13);
    expect(
      tools.find((t) => t.name === "buffalo.week")?.annotations,
    ).toMatchObject({ readOnlyHint: true });
    expect(
      record.find((t) => t.name === "buffalo.project")?.annotations,
    ).toMatchObject({ readOnlyHint: true });
    // An agent learns where the health score is and what moves it.
    expect(
      record.find((t) => t.name === "buffalo.project")?.description,
    ).toMatch(/record\.measures\.health .*Only what a source read moves it/u);
    expect(
      record.find((t) => t.name === "buffalo.record")?.annotations,
    ).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    });
    for (const tool of record) {
      expect(tool.description).toContain("cannot publish");
      expect(tool.description).not.toMatch(
        /Ask first|briefVersion|boundar|board|loop|inbox|buffalo\.(portfolio|loop|inbox|hand|propose|ask)\b/iu,
      );
    }
    for (const tool of tools) {
      expect(Object.keys(tool.inputSchema.properties ?? {})).not.toContain(
        "briefVersion",
      );
    }
  });

  it("offer only the kinds an agent writes, in the schema and the description", async () => {
    const tools = await withClient(
      async (client) => (await client.listTools()).tools,
    );
    const tool = tools.find((candidate) => candidate.name === "buffalo.record");
    const writable = [
      "note",
      "check",
      "measure",
      "commit",
      "release",
      "deploy",
      "focus",
      "submission",
    ];
    expect(tool?.description).toContain(
      `Kinds you can write: ${writable.join(", ")}.`,
    );
    const schema = JSON.stringify(tool?.inputSchema);
    for (const kind of writable) {
      expect(schema).toContain(`"${kind}"`);
    }
    for (const gone of [
      "task",
      "question",
      "finding",
      "request",
      "next",
      "loop",
      "decision",
    ]) {
      expect(schema).not.toContain(`"${gone}"`);
    }
  });

  it("send a write to the record with the agent's key and return the per-event outcome", async () => {
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    vi.stubEnv("BUFFALO_API_URL", "https://buffaloprojects.com");
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        expect(new URL(request.url).pathname).toBe("/api/projects/p1/events");
        expect(request.headers.get("x-buffalo-brief")).toBeNull();
        expect(request.headers.get("authorization")).toBe(
          "Bearer bpk_koda01.secretsecretsecretsecret",
        );
        expect(await request.json()).toEqual({
          events: [
            { clientId: "run-7", kind: "note", title: "Checkout returns 500" },
          ],
        });
        return Response.json({
          results: [{ id: "e1", clientId: "run-7", outcome: "recorded" }],
        });
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.record",
        arguments: {
          projectId: "p1",
          events: [
            { clientId: "run-7", kind: "note", title: "Checkout returns 500" },
          ],
        },
      }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.isError).toBeFalsy();
    expect(JSON.stringify(result.content)).toContain("recorded");
  });

  it("read the person's week with their key, and never write it", async () => {
    vi.stubEnv("BUFFALO_TOKEN", "bpk_week.secret");
    vi.stubEnv("BUFFALO_API_URL", "https://buffaloprojects.com");
    const week = {
      since: "2026-12-09T15:00:00.000Z",
      checkedAt: "2026-12-14T11:00:00.000Z",
      days: [],
      searches: [],
      savedChanges: [],
      applications: [],
    };
    const fetcher = vi.fn().mockResolvedValue(Response.json(week));
    vi.stubGlobal("fetch", fetcher);

    const result = await withClient((client) =>
      client.callTool({ name: "buffalo.week", arguments: {} }),
    );

    const [input, init] = fetcher.mock.calls[0] as [
      string | URL | Request,
      RequestInit | undefined,
    ];
    const request = new Request(input, init);
    expect(request.url).toBe("https://buffaloprojects.com/api/week");
    expect(request.method).toBe("GET");
    expect(request.headers.get("authorization")).toBe("Bearer bpk_week.secret");
    const text = z
      .array(z.object({ type: z.literal("text"), text: z.string() }))
      .parse(result.content)
      .map((block) => block.text)
      .join("");
    expect(text).toContain("2026-12-09T15:00:00.000Z");
  });

  it("pass the record's refusal of a retired kind back to the agent", async () => {
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    vi.stubEnv("BUFFALO_API_URL", "https://buffaloprojects.com");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          {
            error:
              "task is retired since 12/12: record a note, or keep the work in your own tracker",
          },
          { status: 400 },
        ),
      ),
    );
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.record",
        arguments: {
          projectId: "p1",
          events: [{ clientId: "n1", kind: "note", title: "Shipped" }],
        },
      }),
    );
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("record a note");
  });

  it("reject a malformed event before anything leaves the machine", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.record",
        arguments: {
          projectId: "p1",
          events: [{ kind: "note", title: "no client id" }],
        },
      }),
    );
    expect(result.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("read the owners' notes and the record in buffalo.project, with no brief version or board", async () => {
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    vi.stubEnv("BUFFALO_API_URL", "https://buffaloprojects.com");
    const paths: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const path = new URL(new Request(input, init).url).pathname;
        paths.push(path);
        if (path === "/api/projects/p1/brief") {
          return Response.json({ markdown: "# P1\n\n## Who it's for" });
        }
        if (path === "/api/projects/p1/changes") {
          return Response.json({ changes: [], cursor: "c1", more: false });
        }
        return Response.json({ project: { id: "p1" } });
      }),
    );
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.project",
        arguments: { projectId: "p1" },
      }),
    );
    expect(result.isError).toBeFalsy();
    const text = JSON.stringify(result.content);
    expect(text).toContain("Who it's for");
    expect(text).toContain('\\"changesCursor\\": \\"c1\\"');
    expect(text).not.toMatch(/briefVersion|board/u);
    expect(paths.sort()).toEqual([
      "/api/projects/p1",
      "/api/projects/p1/agent-help",
      "/api/projects/p1/brief",
      "/api/projects/p1/changes",
    ]);
  });

  it("return agent help with a project, and null when it can't be read", async () => {
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    vi.stubEnv("BUFFALO_API_URL", "https://buffaloprojects.com");
    const help = {
      commits: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 4],
      agentCommits: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 4],
      share: [
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        0.5,
        1,
      ],
      overall: 5 / 6,
      agents: [{ agent: "Claude", commits: 5 }],
    };
    let helpAnswers = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const path = new URL(new Request(input, init).url).pathname;
        if (path === "/api/projects/p1/brief") {
          return Response.json({ markdown: "# P1" });
        }
        if (path === "/api/projects/p1/changes") {
          return Response.json({ changes: [], cursor: "c1", more: false });
        }
        if (path === "/api/projects/p1/agent-help") {
          return helpAnswers
            ? Response.json({ agentHelp: help })
            : Response.json({ error: "Try again" }, { status: 503 });
        }
        return Response.json({ project: { id: "p1" } });
      }),
    );
    const read = async () => {
      const result = await withClient((client) =>
        client.callTool({
          name: "buffalo.project",
          arguments: { projectId: "p1" },
        }),
      );
      expect(result.isError ?? false).toBe(false);
      const [first] = z
        .array(z.object({ text: z.string() }))
        .parse(result.content);
      return JSON.parse(first?.text ?? "{}");
    };
    expect((await read()).agentHelp).toEqual(help);
    helpAnswers = false;
    const missed = await read();
    expect(missed.agentHelp).toBeNull();
    expect(missed.record).toEqual({ project: { id: "p1" } });

    const tools = await withClient(
      async (client) => (await client.listTools()).tools,
    );
    expect(
      tools.find((tool) => tool.name === "buffalo.project")?.description,
    ).toContain("agentHelp");
  });
});

describe("buffalo.project measures", () => {
  it("carry the project's measures through, and say they are read from sources", async () => {
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    vi.stubEnv("BUFFALO_API_URL", "https://buffaloprojects.com");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const path = new URL(new Request(input, init).url).pathname;
        if (path === "/api/projects/p1/brief") {
          return Response.json({ markdown: "# P1" });
        }
        if (path === "/api/projects/p1/changes") {
          return Response.json({ changes: [], cursor: "c1", more: false });
        }
        return Response.json({
          project: { id: "p1" },
          measures: {
            connected: ["repo"],
            focus: "12 of the last 28 days had progress.",
            measures: { daysWorked: 12, pace: [null, 1.2] },
            backBurner: false,
            skeleton: [
              {
                track: "software",
                slots: [
                  {
                    id: "sold",
                    label: "A first sale",
                    filled: false,
                    evidence: null,
                    fills: ["store", "business"],
                  },
                ],
              },
            ],
          },
          lineage: { from: { id: "p0", name: "Older" }, forks: [] },
        });
      }),
    );
    const listed = await withClient((client) => client.listTools());
    const project = listed.tools.find((t) => t.name === "buffalo.project");
    expect(project?.description).toContain("record.measures");
    expect(project?.description).toContain("never typed numbers");
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.project",
        arguments: { projectId: "p1" },
      }),
    );
    const text = JSON.stringify(result.content);
    expect(text).toContain("12 of the last 28 days had progress.");
    expect(text).toContain('\\"daysWorked\\": 12');
    // Skeleton slots, the back burner and lineage reach agents as people see them.
    expect(project?.description).toContain("record.measures.skeleton");
    expect(project?.description).toContain("back burner");
    expect(text).toContain('\\"label\\": \\"A first sale\\"');
    expect(text).toContain('\\"backBurner\\": false');
    expect(text).toContain('\\"name\\": \\"Older\\"');
  });
});

describe("a new agent's first calls", () => {
  function connectedWith(fetchMock: ReturnType<typeof vi.fn>) {
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    vi.stubEnv("BUFFALO_BASE_URL", "https://buffaloprojects.com");
    vi.stubGlobal("fetch", fetchMock);
  }

  function text(result: Awaited<ReturnType<Client["callTool"]>>): string {
    return JSON.stringify(result.content);
  }

  it("never get a bare empty portfolio: it says where projects come from", async () => {
    connectedWith(
      vi.fn(async () => Response.json({ projects: [], people: {} })),
    );
    const result = await withClient((client) =>
      client.callTool({ name: "buffalo.project", arguments: {} }),
    );
    expect(result.isError ?? false).toBe(false);
    expect(text(result)).toContain("No projects reach this key yet");
    expect(text(result)).toContain("buffalo.start");
    expect(text(result)).toContain("https://buffaloprojects.com/projects");
  });

  it("name the next call with the first project's id", async () => {
    connectedWith(
      vi.fn(async () =>
        Response.json({
          projects: [{ project: { id: "p1", name: "Koda" }, state: {} }],
          people: {},
        }),
      ),
    );
    const result = await withClient((client) =>
      client.callTool({ name: "buffalo.project", arguments: {} }),
    );
    const [first] = z
      .array(z.object({ text: z.string() }))
      .parse(result.content);
    expect(JSON.parse(first?.text ?? "{}").next).toContain(
      'buffalo.project { projectId: "p1" } (Koda)',
    );
  });

  it("read who else works here with the portfolio, and never miss the portfolio for it", async () => {
    const agents = {
      agents: [{ id: "koda01", name: "Koda", you: true, weeks: [] }],
      recent: [],
    };
    const paths: string[] = [];
    connectedWith(
      vi.fn(async (input: string | URL | Request) => {
        const path = new URL(new Request(input).url).pathname;
        paths.push(path);
        return path === "/api/agents"
          ? Response.json(agents)
          : Response.json({
              projects: [{ project: { id: "p1", name: "Koda" }, state: {} }],
            });
      }),
    );
    const read = async () => {
      const result = await withClient((client) =>
        client.callTool({ name: "buffalo.project", arguments: {} }),
      );
      const [first] = z
        .array(z.object({ text: z.string() }))
        .parse(result.content);
      return z
        .record(z.string(), z.json())
        .parse(JSON.parse(first?.text ?? "{}"));
    };
    expect((await read())["agents"]).toEqual(agents);
    expect(paths.sort()).toEqual(["/api/agents", "/api/projects"]);

    connectedWith(
      vi.fn(async (input: string | URL | Request) =>
        new URL(new Request(input).url).pathname === "/api/agents"
          ? Response.json({ error: "This key cannot read" }, { status: 403 })
          : Response.json({ projects: [] }),
      ),
    );
    const fallback = await read();
    expect(fallback["agents"]).toBeUndefined();
    expect(fallback["next"]).toContain("No projects reach this key yet");
  });

  it("turn a wrong project id into a pointer at listing projects", async () => {
    connectedWith(
      vi.fn(async () =>
        Response.json({ error: "Project is unavailable" }, { status: 404 }),
      ),
    );
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.project",
        arguments: { projectId: "nope" },
      }),
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("buffalo.project with no projectId");
    expect(text(result)).toContain("Project is unavailable");
  });

  it("describe where every id comes from", async () => {
    const tools = await withClient(
      async (client) => (await client.listTools()).tools,
    );
    for (const tool of tools) {
      const properties: Record<string, { description?: string }> =
        tool.inputSchema.properties ?? {};
      for (const key of ["projectId"]) {
        if (properties[key]) {
          expect(
            properties[key]?.description,
            `${tool.name}.${key}`,
          ).toBeTruthy();
        }
      }
    }
  });
});

describe("buffalo.connect", () => {
  // Built at run time so no committed line looks like a real key to a scanner.
  const KEY = ["rk", "test", "abcdefghijklmnopWXYZ"].join("_");
  function connected(fetchMock: ReturnType<typeof vi.fn>) {
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    vi.stubEnv("BUFFALO_BASE_URL", "https://buffaloprojects.com");
    vi.stubGlobal("fetch", fetchMock);
  }

  it("sends a key it holds to the project's connections, and the answer never echoes it", async () => {
    const sent: { path: string; method: string; body: unknown }[] = [];
    connected(
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        sent.push({
          path: new URL(request.url).pathname,
          method: request.method,
          body: await request.json(),
        });
        return Response.json(
          {
            source: { id: "s1", kind: "payments", label: "Stripe" },
            connection: { sourceId: "s1", last4: "WXYZ", state: "reading" },
          },
          { status: 201 },
        );
      }),
    );
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.connect",
        arguments: {
          projectId: "p1",
          connector: "stripe",
          key: KEY,
        },
      }),
    );
    expect(result.isError).toBeFalsy();
    expect(sent).toEqual([
      {
        path: "/api/projects/p1/connections",
        method: "POST",
        body: { connector: "stripe", key: KEY },
      },
    ]);
    expect(JSON.stringify(result.content)).not.toContain("abcdefghijklmnop");
    expect(JSON.stringify(result.content)).toContain("WXYZ");
  });

  it("without a key, returns the link the person opens to finish", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({
        connections: [],
        connectLinks: {
          plausible:
            "https://buffaloprojects.com/sources?connect=plausible&project=p1",
        },
      }),
    );
    connected(fetchMock);
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.connect",
        arguments: { projectId: "p1", connector: "plausible" },
      }),
    );
    expect(result.isError).toBeFalsy();
    expect(JSON.stringify(result.content)).toContain(
      "sources?connect=plausible&project=p1",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses a connector it doesn't read before anything leaves the machine", async () => {
    const fetchMock = vi.fn();
    connected(fetchMock);
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.connect",
        arguments: { projectId: "p1", connector: "ga4", key: "x".repeat(20) },
      }),
    );
    expect(result.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says agent-reported numbers are never charted", async () => {
    const tools = await withClient(
      async (client) => (await client.listTools()).tools,
    );
    const tool = tools.find((t) => t.name === "buffalo.connect");
    expect(tool?.description).toContain("never charted");
    expect(tool?.description).toMatch(/never an sk_ secret key/u);
  });
});

describe("buffalo.start", () => {
  function connectedWith(fetchMock: ReturnType<typeof vi.fn>) {
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    vi.stubEnv("BUFFALO_BASE_URL", "https://buffaloprojects.com");
    vi.stubGlobal("fetch", fetchMock);
  }

  const answer = z.object({
    results: z.array(z.looseObject({ clientId: z.string() })),
    remaining: z.array(z.string()),
    next: z.string(),
  });

  function read(result: Awaited<ReturnType<Client["callTool"]>>) {
    const [first] = z
      .array(z.object({ text: z.string() }))
      .parse(result.content);
    return answer.parse(JSON.parse(first?.text ?? "{}"));
  }

  it("starts several projects in one call, each its own request, and keeps going past a refusal", async () => {
    const sent: unknown[] = [];
    connectedWith(
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        expect(new URL(request.url).pathname).toBe("/api/projects");
        expect(request.method).toBe("POST");
        expect(request.headers.get("authorization")).toBe(
          "Bearer bpk_koda01.secretsecretsecretsecret",
        );
        const body = z
          .object({ clientId: z.string(), name: z.string() })
          .passthrough()
          .parse(await request.json());
        sent.push(body);
        if (body.clientId === "github:ana/taken") {
          return Response.json(
            {
              error: "ana/taken already belongs to another project",
              code: "taken",
            },
            { status: 409 },
          );
        }
        return Response.json(
          {
            project: { id: `p-${body.name}`, name: body.name, line: "" },
            started: true,
            sources: [
              { kind: "repo", label: "ana/live", history: "read" },
              { kind: "site", label: "live.example.com", history: "nightly" },
            ],
          },
          { status: 201 },
        );
      }),
    );
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.start",
        arguments: {
          projects: [
            {
              clientId: "github:ana/live",
              name: "Live",
              line: "A live thing",
              repo: "ana/live",
              site: "https://live.example.com",
            },
            { clientId: "github:ana/taken", name: "Taken", repo: "ana/taken" },
            { clientId: "idea:van", name: "Van" },
          ],
        },
      }),
    );
    expect(result.isError ?? false).toBe(false);
    expect(sent).toEqual([
      {
        clientId: "github:ana/live",
        name: "Live",
        line: "A live thing",
        repo: "ana/live",
        site: "https://live.example.com",
      },
      { clientId: "github:ana/taken", name: "Taken", repo: "ana/taken" },
      { clientId: "idea:van", name: "Van" },
    ]);
    const { results, remaining, next } = read(result);
    expect(remaining).toEqual([]);
    expect(results[0]).toMatchObject({
      projectId: "p-Live",
      started: true,
      sources: [
        { label: "ana/live", history: "read" },
        { label: "live.example.com", history: "nightly" },
      ],
    });
    expect(results[1]).toEqual({
      clientId: "github:ana/taken",
      error:
        "ana/taken already belongs to another project. It is not on any project of your person's, so retrying or reading their projects won't help, and whose it is stays private. Tell your person.",
    });
    expect(results[2]).toMatchObject({ projectId: "p-Van" });
    expect(next).toContain("Some weren't started");
    expect(next).toContain('buffalo.project { projectId: "p-Live" }');
  });

  it("refuses more than ten in a call and anything but its own fields", async () => {
    const fetchMock = vi.fn();
    connectedWith(fetchMock);
    const many = Array.from({ length: 11 }, (_, index) => ({
      clientId: `c${index}`,
      name: `P${index}`,
    }));
    const tooMany = await withClient((client) =>
      client.callTool({ name: "buffalo.start", arguments: { projects: many } }),
    );
    expect(tooMany.isError).toBe(true);
    const owner = await withClient((client) =>
      client.callTool({
        name: "buffalo.start",
        arguments: {
          projects: [{ clientId: "c", name: "P", ownerId: "someone-else" }],
        },
      }),
    );
    expect(owner.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is listed as an idempotent write that says it is private", async () => {
    const tools = await withClient(
      async (client) => (await client.listTools()).tools,
    );
    const start = tools.find((tool) => tool.name === "buffalo.start");
    expect(start?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    });
    expect(start?.description).toContain("private");
    expect(start?.description).toContain("nothing becomes public");
  });
});
