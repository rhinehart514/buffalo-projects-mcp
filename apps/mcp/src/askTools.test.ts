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
  const client = new Client({ name: "ask-test", version: "0.0.0" });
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

describe("ask and proof tools", () => {
  it("are listed with the record: drafting is an idempotent write, proof is read-only", async () => {
    turnOn();
    const tools = await withClient(
      async (client) => (await client.listTools()).tools,
    );
    const names: readonly string[] = ASK_TOOL_NAMES;
    const mine = tools.filter((tool) => names.includes(tool.name));
    expect(mine.map((t) => t.name).sort()).toEqual([...ASK_TOOL_NAMES].sort());
    expect(
      mine.find((t) => t.name === "buffalo.draft_ask")?.annotations,
    ).toMatchObject({ readOnlyHint: false, idempotentHint: true });
    expect(
      mine.find((t) => t.name === "buffalo.proof")?.annotations,
    ).toMatchObject({ readOnlyHint: true });
    expect(
      mine.find((t) => t.name === "buffalo.draft_ask")?.description,
    ).toContain("you can never publish it");
  });

  it("drafts from one item with only what was said, and reads the proof preview", async () => {
    turnOn();
    const seen: { path: string; method: string; body: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        seen.push({
          path: new URL(request.url).pathname,
          method: request.method,
          body: request.method === "POST" ? await request.text() : "",
        });
        return Response.json(
          request.method === "POST"
            ? {
                askId: "ra1",
                publication: "draft",
                title: "Pilot",
                publishAt: "/app/p1",
              }
            : { shown: false, hiddenBecause: "This project is private." },
        );
      }),
    );
    const [drafted, proof] = await withClient(async (client) => [
      await client.callTool({
        name: "buffalo.draft_ask",
        arguments: { projectId: "p1", loopId: "l1", title: "Pilot" },
      }),
      await client.callTool({
        name: "buffalo.proof",
        arguments: { projectId: "p1" },
      }),
    ]);
    expect(seen).toEqual([
      {
        path: "/api/projects/p1/asks",
        method: "POST",
        body: JSON.stringify({ loopId: "l1", title: "Pilot" }),
      },
      { path: "/api/projects/p1/proof/preview", method: "GET", body: "" },
    ]);
    expect(JSON.stringify(drafted?.content)).toContain("draft");
    expect(JSON.stringify(proof?.content)).toContain("private");
  });

  it("says why a draft was refused instead of inventing one", async () => {
    turnOn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          { error: "Asks live on a project's page under your own account" },
          { status: 400 },
        ),
      ),
    );
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.draft_ask",
        arguments: { projectId: "p1", loopId: "l1" },
      }),
    );
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("own account");
  });
});
