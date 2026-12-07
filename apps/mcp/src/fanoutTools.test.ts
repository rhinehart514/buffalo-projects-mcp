import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CreateMessageRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FANOUT_TOOL_NAMES } from "./fanoutTools.js";
import { createBuffaloMcpServer } from "./server.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function turnOn() {
  vi.stubEnv("BUFFALO_PROJECT_RECORD", "1");
  vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
  vi.stubEnv("BUFFALO_API_URL", "https://buffaloprojects.com");
}

/** A client, lending its model when `model` is given. */
async function withClient<T>(
  run: (client: Client) => Promise<T>,
  model?: (prompt: string) => string,
): Promise<T> {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const server = createBuffaloMcpServer({ localTools: false });
  const client = new Client(
    { name: "fanout-protocol-test", version: "0.0.0" },
    model ? { capabilities: { sampling: {} } } : {},
  );
  if (model) {
    client.setRequestHandler(CreateMessageRequestSchema, (request) => {
      const message = request.params.messages[0];
      const prompt =
        message && !Array.isArray(message.content) && message.content.type === "text"
          ? message.content.text
          : "";
      return {
        role: "assistant",
        model: "caller-model",
        content: { type: "text", text: model(prompt) },
      };
    });
  }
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

const table = {
  run: { id: "r1", skill: "answer", ask: "Is checkout working?" },
  rows: [
    {
      projectId: "p2",
      projectName: "WispyAlert",
      status: "done",
      result: "fail",
      line: "500 on submit",
      by: "koda",
      at: "2026-12-20T12:00:00.000Z",
    },
    {
      projectId: "p1",
      projectName: "RodentRadar",
      status: "done",
      result: "pass",
      line: "Paid in test mode",
      by: "koda",
      at: "2026-12-20T12:00:00.000Z",
    },
  ],
  summary: "ignored",
};

function text(result: Awaited<ReturnType<Client["callTool"]>>): string {
  return JSON.stringify(result.content);
}

describe("fan-out and outcome tools", () => {
  it("are listed with the record, read-only where they only read", async () => {
    turnOn();
    const tools = await withClient(
      async (client) => (await client.listTools()).tools,
    );
    const ours = tools.filter((tool) =>
      (FANOUT_TOOL_NAMES as readonly string[]).includes(tool.name),
    );
    expect(ours.map((t) => t.name).sort()).toEqual([...FANOUT_TOOL_NAMES].sort());
    expect(
      ours.find((t) => t.name === "buffalo.what_worked")?.annotations,
    ).toMatchObject({ readOnlyHint: true });
    expect(
      ours.find((t) => t.name === "buffalo.what_worked")?.description,
    ).toContain('never "because"');
  });

  it("start a fan-out with a question and a target, nothing else", async () => {
    turnOn();
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        expect(new URL(request.url).pathname).toBe("/api/projects/fanout");
        expect(await request.json()).toEqual({
          target: { group: "Web" },
          question: "Is checkout working?",
        });
        return Response.json({ run: { id: "r1" } }, { status: 201 });
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.fanout",
        arguments: {
          question: "Is checkout working?",
          target: { group: "Web" },
        },
      }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(text(result)).toContain("r1");
  });

  it("have the caller's own model summarize the table when it lends one", async () => {
    turnOn();
    vi.stubGlobal("fetch", async () => Response.json(table));
    const prompts: string[] = [];
    const result = await withClient(
      (client) =>
        client.callTool({
          name: "buffalo.fanout_result",
          arguments: { runId: "r1" },
        }),
      (prompt) => {
        prompts.push(prompt);
        return "WispyAlert fails on submit; RodentRadar passes.";
      },
    );
    expect(prompts[0]).toContain('Results of "Is checkout working?"');
    expect(prompts[0]).toContain("- WispyAlert: fail — 500 on submit");
    expect(text(result)).toContain("WispyAlert fails on submit");
    expect(text(result)).toContain("your model");
  });

  it("fall back to counts with the failures named when the client lends no model", async () => {
    turnOn();
    vi.stubGlobal("fetch", async () => Response.json(table));
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.fanout_result",
        arguments: { runId: "r1" },
      }),
    );
    expect(text(result)).toContain(
      "2 projects: 1 pass, 1 failing. Failing: WispyAlert (500 on submit).",
    );
    expect(text(result)).toContain("counts");
  });

  it("ask for what moved with only the filters given, and the pool on its own path", async () => {
    turnOn();
    const paths: string[] = [];
    vi.stubGlobal(
      "fetch",
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(new Request(input, init).url);
        paths.push(`${url.pathname}${url.search}`);
        return Response.json({ outcomes: [], open: false, lines: [] });
      },
    );
    await withClient(async (client) => {
      await client.callTool({
        name: "buffalo.what_worked",
        arguments: { stage: "live", measure: "users", limit: 5 },
      });
      await client.callTool({
        name: "buffalo.what_worked",
        arguments: { shared: true },
      });
    });
    expect(paths).toEqual([
      "/api/projects/outcomes?stage=live&measure=users&limit=5",
      "/api/projects/outcomes/shared",
    ]);
  });
});
