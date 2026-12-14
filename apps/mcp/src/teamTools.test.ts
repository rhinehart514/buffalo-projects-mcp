import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createProjectRecordMcpServer } from "./servers.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function withClient<T>(run: (client: Client) => Promise<T>): Promise<T> {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const server = createProjectRecordMcpServer();
  const client = new Client({ name: "team-protocol-test", version: "0.0.0" });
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

const KEY = "bpk_koda01.secretsecretsecretsecret";

function stubSite(
  answer: (request: Request) => Response | Promise<Response>,
): Request[] {
  vi.stubEnv("BUFFALO_TOKEN", KEY);
  vi.stubEnv("BUFFALO_BASE_URL", "https://buffaloprojects.com");
  const seen: Request[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      seen.push(request.clone());
      return answer(request);
    }),
  );
  return seen;
}

const readings = {
  focus: "5 of the last 28 days had progress.",
  quiet: false,
  connected: ["repo"],
  lastEvidenceAt: "2026-12-14T16:00:00.000Z",
  weekEvents: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 5],
  lanes: { made: Array.from({ length: 84 }, () => 0) },
  measures: {
    weekDays: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 4],
    when: Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0)),
  },
};

describe("team tools", () => {
  it("are listed with honest annotations, and say an agent never changes who is on a team", async () => {
    const tools = await withClient(
      async (client) => (await client.listTools()).tools,
    );
    const team = tools.find((tool) => tool.name === "buffalo.team");
    const column = tools.find((tool) => tool.name === "buffalo.column");
    expect(team?.annotations).toMatchObject({ readOnlyHint: true });
    expect(column?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    });
    expect(team?.description).toContain("Nothing here measures a person");
    expect(column?.description).toContain(
      "Only a signed-in person adds columns, starts a team or changes who is on it",
    );
    expect(column?.description).toContain("never charted");
    // No tool creates a team, invites or changes membership.
    for (const tool of tools) {
      expect(tool.name).not.toMatch(/invite|member|join|create_team/iu);
    }
  });

  it("list your teams without a teamId, with this key", async () => {
    const seen = stubSite(() =>
      Response.json({ teams: [{ id: "t1", name: "Studio", role: "member" }] }),
    );
    const result = await withClient((client) =>
      client.callTool({ name: "buffalo.team", arguments: {} }),
    );
    expect(result.isError).toBeFalsy();
    expect(new URL(seen[0]!.url).pathname).toBe("/api/teams");
    expect(seen[0]!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(JSON.stringify(result.content)).toContain("Studio");
  });

  it("read a team's table trimmed to measures, cells and facts, not chart arrays", async () => {
    const seen = stubSite(() =>
      Response.json({
        team: { id: "t1", name: "Studio", role: "member" },
        columns: [{ id: "c1", name: "Demo", kind: "value", valueType: "text" }],
        rows: [
          {
            project: { id: "p1", name: "Kiln", line: "", status: "active" },
            measures: { daysWorked: 5, pace: null },
            cells: { c1: null },
            readings,
          },
        ],
        readings: { reallyWorkedOn: 1 },
        view: null,
      }),
    );
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.team",
        arguments: { teamId: "t1", grouping: "g1" },
      }),
    );
    const url = new URL(seen[0]!.url);
    expect(url.pathname).toBe("/api/teams/t1");
    expect(url.searchParams.get("grouping")).toBe("g1");
    const text = (result.content as { text: string }[])[0]!.text;
    // SAFETY: the tool returns, as JSON text, the table the stub above served.
    const body = JSON.parse(text) as {
      rows: Record<string, unknown>[];
      readings: unknown;
    };
    expect(body.rows[0]).toEqual({
      project: { id: "p1", name: "Kiln", line: "", status: "active" },
      focus: readings.focus,
      quiet: false,
      connected: ["repo"],
      lastEvidenceAt: readings.lastEvidenceAt,
      measures: { daysWorked: 5, pace: null },
      weekDays: readings.measures.weekDays,
      weekEvents: readings.weekEvents,
      cells: { c1: null },
    });
    expect(text).not.toContain("lanes");
    expect(body.readings).toEqual({ reallyWorkedOn: 1 });
  });

  it("write one value with PUT, and pass a refusal back", async () => {
    const seen = stubSite(async (request) =>
      (await request.clone().json()).value === 4
        ? Response.json({ error: "Demo takes a text" }, { status: 400 })
        : Response.json({ value: { value: "Friday" } }),
    );
    const ok = await withClient((client) =>
      client.callTool({
        name: "buffalo.column",
        arguments: {
          teamId: "t1",
          columnId: "c1",
          projectId: "p1",
          value: "Friday",
        },
      }),
    );
    expect(ok.isError).toBeFalsy();
    expect(seen[0]!.method).toBe("PUT");
    expect(new URL(seen[0]!.url).pathname).toBe("/api/teams/t1/values");
    expect(await seen[0]!.json()).toEqual({
      columnId: "c1",
      projectId: "p1",
      value: "Friday",
    });
    const refused = await withClient((client) =>
      client.callTool({
        name: "buffalo.column",
        arguments: { teamId: "t1", columnId: "c1", projectId: "p1", value: 4 },
      }),
    );
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.content)).toContain("takes a text");
  });

  it("refuse a malformed id or value before anything leaves the machine", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const args of [
      { teamId: "../etc", columnId: "c1", projectId: "p1", value: 1 },
      { teamId: "t1", columnId: "c1", projectId: "p1", value: { a: 1 } },
    ]) {
      const result = await withClient((client) =>
        client.callTool({ name: "buffalo.column", arguments: args }),
      );
      expect(result.isError).toBe(true);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
