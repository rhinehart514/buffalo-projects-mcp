import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ASK_TOOL_NAMES } from "./askTools.js";
import { createBuffaloMcpServer } from "./server.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function withClient<T>(run: (client: Client) => Promise<T>): Promise<T> {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const server = createBuffaloMcpServer({ localTools: false });
  const client = new Client({ name: "proof-test", version: "0.0.0" });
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

function turnOn() {
  vi.stubEnv("BUFFALO_PROJECT_RECORD", "1");
  vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
  vi.stubEnv("BUFFALO_API_URL", "https://buffaloprojects.com");
}

describe("proof tool", () => {
  it("is listed with the record as read-only", async () => {
    turnOn();
    const tools = await withClient(
      async (client) => (await client.listTools()).tools,
    );
    const names: readonly string[] = ASK_TOOL_NAMES;
    const mine = tools.filter((tool) => names.includes(tool.name));
    expect(mine.map((t) => t.name)).toEqual([...ASK_TOOL_NAMES]);
    expect(mine[0]?.annotations).toMatchObject({ readOnlyHint: true });
    expect(tools.map((t) => t.name)).not.toContain("buffalo.draft_ask");
  });

  it("reads the proof preview", async () => {
    turnOn();
    const seen: { path: string; method: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        seen.push({
          path: new URL(request.url).pathname,
          method: request.method,
        });
        return Response.json({
          shown: false,
          hiddenBecause: "This project is private.",
        });
      }),
    );
    const proof = await withClient((client) =>
      client.callTool({ name: "buffalo.proof", arguments: { projectId: "p1" } }),
    );
    expect(seen).toEqual([
      { path: "/api/projects/p1/proof/preview", method: "GET" },
    ]);
    expect(JSON.stringify(proof.content)).toContain("private");
  });
});
