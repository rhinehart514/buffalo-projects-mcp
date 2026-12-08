import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createProjectRecordMcpServer } from "./servers.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** One request's server, as the hosted route builds it: nothing carries over. */
async function oneRequest<T>(run: (client: Client) => Promise<T>): Promise<T> {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const server = createProjectRecordMcpServer();
  const client = new Client({ name: "stateless-test", version: "0.0.0" });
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

const event = { clientId: "run-1", kind: "note", title: "Shipped" };

describe("the hosted, stateless record server", () => {
  it("refuses a write that doesn't say which brief it was made under", async () => {
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await oneRequest((client) =>
      client.callTool({
        name: "buffalo.record",
        arguments: { projectId: "p1", events: [event] },
      }),
    );
    expect(JSON.stringify(result.content)).toContain("Nothing was written");
    // It never fetches the latest brief to write under instead.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the version the agent read, so a changed brief is a conflict", async () => {
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    const sent: (string | null)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        if (new URL(request.url).pathname === "/api/projects/p1/brief") {
          return Response.json({ version: 5, markdown: "# P1 v5" });
        }
        sent.push(request.headers.get("x-buffalo-brief"));
        return new Response("brief changed", { status: 409 });
      }),
    );
    const result = await oneRequest((client) =>
      client.callTool({
        name: "buffalo.record",
        arguments: { projectId: "p1", briefVersion: 4, events: [event] },
      }),
    );
    expect(sent).toEqual(["4"]);
    expect(JSON.stringify(result.content)).toContain("v4 to v5");
  });

  it("asks writes for their brief version and waits for their cursor", async () => {
    const tools = await oneRequest(
      async (client) => (await client.listTools()).tools,
    );
    const record = tools.find((tool) => tool.name === "buffalo.record");
    expect(Object.keys(record?.inputSchema.properties ?? {})).toContain(
      "briefVersion",
    );
    const portfolio = tools.find((tool) => tool.name === "buffalo.portfolio");
    expect(Object.keys(portfolio?.inputSchema.properties ?? {})).not.toContain(
      "briefVersion",
    );
    const wait = tools.find((tool) => tool.name === "buffalo.wait");
    expect(wait?.description).toMatch(/pass the cursor from your last call/u);
  });

  it("hands back the cursor to continue from", async () => {
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ cursor: "1765000009.000000001", signals: [] }),
      ),
    );
    const result = await oneRequest((client) =>
      client.callTool({
        name: "buffalo.wait",
        arguments: { seconds: 0, since: "1765000008.000000001" },
      }),
    );
    expect(JSON.stringify(result.content)).toContain('\\"continueWith\\"');
    expect(JSON.stringify(result.content)).toContain("1765000009.000000001");
  });

  it("catches a teammate's agent up on what changed since its cursor", async () => {
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    const paths: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(new Request(input, init).url);
        paths.push(`${url.pathname}${url.search}`);
        if (url.pathname === "/api/projects/p1/brief") {
          return Response.json({ version: 2, markdown: "# P1 v2" });
        }
        if (url.pathname === "/api/projects/p1/changes") {
          return Response.json({
            changes: [{ id: "e2", kind: "deploy", summary: "v2 live" }],
            cursor: "2026-12-08T14:01:00.000Z~e2",
            more: false,
          });
        }
        return Response.json({ project: { id: "p1" } });
      }),
    );
    const result = await oneRequest((client) =>
      client.callTool({
        name: "buffalo.project",
        arguments: { projectId: "p1", since: "2026-12-08T14:00:00.000Z~e1" },
      }),
    );
    expect(paths).toContain(
      `/api/projects/p1/changes?since=${encodeURIComponent("2026-12-08T14:00:00.000Z~e1")}`,
    );
    const text = JSON.stringify(result.content);
    expect(text).toContain("v2 live");
    expect(text).toContain("2026-12-08T14:01:00.000Z~e2");
  });

  it("reads a project's funding packet with the agent's own key", async () => {
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    const seen: { path: string; auth: string | null }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        seen.push({
          path: `${url.pathname}${url.search}`,
          auth: request.headers.get("authorization"),
        });
        return Response.json({ fit: "open", requirements: [], missing: [] });
      }),
    );
    const tools = await oneRequest(
      async (client) => (await client.listTools()).tools,
    );
    const funding = tools.find((tool) => tool.name === "buffalo.funding");
    expect(funding?.annotations).toMatchObject({ readOnlyHint: true });
    expect(funding?.description).toMatch(/you never submit/u);
    const result = await oneRequest((client) =>
      client.callTool({
        name: "buffalo.funding",
        arguments: { projectId: "p1", programId: "buffalo-angels" },
      }),
    );
    expect(seen).toEqual([
      {
        path: "/api/projects/p1/funding?program=buffalo-angels",
        auth: "Bearer bpk_koda01.secretsecretsecretsecret",
      },
    ]);
    expect(JSON.stringify(result.content)).toMatch(/fit.{0,6}open/u);
  });
});
