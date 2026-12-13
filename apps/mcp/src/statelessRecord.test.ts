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
  it("writes on a fresh connection without reading anything first", async () => {
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    const sent: { path: string; brief: string | null }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        sent.push({
          path: new URL(request.url).pathname,
          brief: request.headers.get("x-buffalo-brief"),
        });
        return Response.json({
          results: [{ id: "e1", clientId: "run-1", outcome: "recorded" }],
        });
      }),
    );
    const result = await oneRequest((client) =>
      client.callTool({
        name: "buffalo.record",
        arguments: { projectId: "p1", events: [event] },
      }),
    );
    expect(result.isError).toBeFalsy();
    expect(sent).toEqual([{ path: "/api/projects/p1/events", brief: null }]);
    expect(JSON.stringify(result.content)).toContain("recorded");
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
          return Response.json({ markdown: "# P1" });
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
