import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RECIPE_TOOL_NAMES } from "./recipeTools.js";
import { createBuffaloMcpServer } from "./server.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function withClient<T>(run: (client: Client) => Promise<T>): Promise<T> {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const server = createBuffaloMcpServer({ localTools: false });
  const client = new Client({ name: "recipe-protocol-test", version: "0.0.0" });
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

function asAgent() {
  vi.stubEnv("BUFFALO_PROJECT_RECORD", "1");
  vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
  vi.stubEnv("BUFFALO_API_URL", "https://buffaloprojects.com");
}

describe("recipe and watch tools", () => {
  it("list four tools, reading recipes as read-only and the rest as idempotent writes", async () => {
    vi.stubEnv("BUFFALO_PROJECT_RECORD", "1");
    const tools = await withClient(
      async (client) => (await client.listTools()).tools,
    );
    const names: readonly string[] = RECIPE_TOOL_NAMES;
    const ours = tools.filter((tool) => names.includes(tool.name));
    expect(ours.map((tool) => tool.name).sort()).toEqual([...names].sort());
    expect(
      ours.find((t) => t.name === "buffalo.recipes")?.annotations,
    ).toMatchObject({
      readOnlyHint: true,
    });
    expect(
      ours.find((t) => t.name === "buffalo.apply_recipe")?.annotations,
    ).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    });
  });

  it("read offers, apply one, watch the site and stop watching, with the agent's key", async () => {
    asAgent();
    const calls: { method: string; path: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        expect(request.headers.get("authorization")).toBe(
          "Bearer bpk_koda01.secretsecretsecretsecret",
        );
        const url = new URL(request.url);
        calls.push({
          method: request.method,
          path: `${url.pathname}${url.search}`,
          body:
            request.method === "GET" || request.method === "DELETE"
              ? null
              : await request.json(),
        });
        return Response.json({ ok: true });
      }),
    );
    await withClient(async (client) => {
      await client.callTool({
        name: "buffalo.recipes",
        arguments: { projectId: "p1" },
      });
      await client.callTool({
        name: "buffalo.apply_recipe",
        arguments: { recipeId: "p2_l9", projectId: "p1", loopId: "l1" },
      });
      await client.callTool({
        name: "buffalo.watch",
        arguments: { projectId: "p1", site: true },
      });
      await client.callTool({
        name: "buffalo.unwatch",
        arguments: { projectId: "p1", name: "seo-audit" },
      });
    });
    expect(calls).toEqual([
      { method: "GET", path: "/api/projects/recipes?projectId=p1", body: null },
      {
        method: "POST",
        path: "/api/projects/recipes",
        body: { recipeId: "p2_l9", projectId: "p1", loopId: "l1" },
      },
      {
        method: "POST",
        path: "/api/projects/p1/watches",
        body: { site: true },
      },
      {
        method: "DELETE",
        path: "/api/projects/p1/watches?name=seo-audit",
        body: null,
      },
    ]);
  });
});
