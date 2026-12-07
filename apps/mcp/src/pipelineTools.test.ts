import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PIPELINE_TOOL_NAMES } from "./pipelineTools.js";
import { createBuffaloMcpServer } from "./server.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function withClient<T>(run: (client: Client) => Promise<T>): Promise<T> {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const server = createBuffaloMcpServer({ localTools: false });
  const client = new Client({ name: "pipeline-test", version: "0.0.0" });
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

describe("pipeline tools", () => {
  it("are listed with the record, starting one as an idempotent write and reading as read-only", async () => {
    turnOn();
    const tools = await withClient(
      async (client) => (await client.listTools()).tools,
    );
    const names: readonly string[] = PIPELINE_TOOL_NAMES;
    const mine = tools.filter((tool) => names.includes(tool.name));
    expect(mine.map((t) => t.name).sort()).toEqual(
      [...PIPELINE_TOOL_NAMES].sort(),
    );
    expect(
      mine.find((t) => t.name === "buffalo.pipeline")?.annotations,
    ).toMatchObject({ readOnlyHint: true });
    expect(
      mine.find((t) => t.name === "buffalo.pipeline_start")?.annotations,
    ).toMatchObject({ readOnlyHint: false, idempotentHint: true });
  });

  it("start a pipeline under the brief it read, turning each hop into who does it and what it leaves", async () => {
    turnOn();
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        const path = new URL(request.url).pathname;
        if (path === "/api/projects/p1/brief") {
          return Response.json({ version: 3, markdown: "# P1" });
        }
        expect(path).toBe("/api/projects/p1/pipelines");
        expect(request.method).toBe("POST");
        expect(request.headers.get("x-buffalo-brief")).toBe("3");
        expect(await request.json()).toEqual({
          title: "Ship pricing",
          clientId: "pricing",
          hops: [
            {
              to: { holderId: "noah", label: "koda" },
              expects: { kind: "result" },
            },
            {
              to: { holderId: "jacob", label: "swarm" },
              expects: { kind: "check", name: "smoke" },
            },
          ],
        });
        return Response.json({ pipeline: { id: "pl1", state: "running" } });
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.pipeline_start",
        arguments: {
          projectId: "p1",
          title: "Ship pricing",
          clientId: "pricing",
          hops: [
            { holderId: "noah", label: "koda" },
            { holderId: "jacob", label: "swarm", check: "smoke" },
          ],
        },
      }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(result.content)).toContain("running");
  });

  it("read one pipeline or a project's list", async () => {
    turnOn();
    const paths: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        paths.push(new URL(new Request(input, init).url).pathname);
        return Response.json({ pipelines: [] });
      }),
    );
    await withClient(async (client) => {
      await client.callTool({
        name: "buffalo.pipeline",
        arguments: { projectId: "p1" },
      });
      await client.callTool({
        name: "buffalo.pipeline",
        arguments: { projectId: "p1", pipelineId: "pl1" },
      });
    });
    expect(paths).toEqual([
      "/api/projects/p1/pipelines",
      "/api/projects/p1/pipelines/pl1",
    ]);
  });
});
