import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { FUNDING_TOOL_NAMES } from "./fundingTools.js";
import { RECORD_TOOL_NAMES } from "./recordTools.js";
import { createProjectRecordMcpServer } from "./servers.js";
import { TEAM_TOOL_NAMES } from "./teamTools.js";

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
  it("list four record tools plus funding and the two team tools, with honest annotations", async () => {
    const tools = await withClient(
      async (client) => (await client.listTools()).tools,
    );
    const names: readonly string[] = RECORD_TOOL_NAMES;
    // The record, funding and teams, nothing else: no scanner or legacy project tools.
    expect(tools.map((tool) => tool.name).sort()).toEqual(
      [...names, ...FUNDING_TOOL_NAMES, ...TEAM_TOOL_NAMES].sort(),
    );
    const record = tools.filter((tool) => names.includes(tool.name));
    expect(record).toHaveLength(4);
    expect(tools).toHaveLength(7);
    expect(
      record.find((t) => t.name === "buffalo.project")?.annotations,
    ).toMatchObject({ readOnlyHint: true });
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
    expect(text(result)).toContain("https://buffaloprojects.com/check");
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
