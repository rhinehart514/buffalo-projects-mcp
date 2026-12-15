import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HANDOFF_PROMPT_NAME, HANDOFF_TOOL_NAMES } from "./handoffTools.js";
import type { Json } from "./hosted.js";
import { createProjectRecordMcpServer } from "./servers.js";

const KEY = "bpk_koda01.secretsecretsecretsecret";

beforeEach(() => {
  vi.stubEnv("BUFFALO_TOKEN", KEY);
  vi.stubEnv("BUFFALO_API_URL", "https://buffaloprojects.com");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function withClient<T>(run: (client: Client) => Promise<T>): Promise<T> {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const server = createProjectRecordMcpServer();
  const client = new Client({
    name: "handoff-protocol-test",
    version: "0.0.0",
  });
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

interface Seen {
  method: string;
  path: string;
  auth: string | null;
  body: unknown;
}

function recordFetch(answer: Json = { handoff: { id: "h1" } }) {
  const seen: Seen[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      seen.push({
        method: request.method,
        path: `${url.pathname}${url.search}`,
        auth: request.headers.get("authorization"),
        body: request.body ? await request.json() : null,
      });
      return Response.json(answer);
    }),
  );
  return seen;
}

describe("handoff tools", () => {
  it("list three tools with honest annotations and the A2A states", async () => {
    const tools = await withClient(
      async (client) => (await client.listTools()).tools,
    );
    const handoff = tools.filter((tool) =>
      (HANDOFF_TOOL_NAMES as readonly string[]).includes(tool.name),
    );
    expect(handoff.map((tool) => tool.name).sort()).toEqual(
      [...HANDOFF_TOOL_NAMES].sort(),
    );
    const byName = new Map(handoff.map((tool) => [tool.name, tool]));
    expect(byName.get("buffalo.handoffs")?.annotations).toMatchObject({
      readOnlyHint: true,
    });
    expect(byName.get("buffalo.handoff")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    });
    expect(byName.get("buffalo.handoff_state")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
    });
    expect(byName.get("buffalo.handoffs")?.description).toContain(
      "input-required",
    );
    expect(byName.get("buffalo.handoff_state")?.description).toMatch(
      /Only a signed-in person approves consent/u,
    );
    expect(byName.get("buffalo.handoff")?.description).toContain("canHandTo");
    const states = JSON.stringify(
      byName.get("buffalo.handoff_state")?.inputSchema,
    );
    for (const state of [
      "working",
      "input-required",
      "completed",
      "failed",
      "canceled",
    ]) {
      expect(states).toContain(`"${state}"`);
    }
    expect(states).not.toContain('"submitted"');
  });

  it("read what waits on this key, changes since a cursor, one project's, or one handoff", async () => {
    const seen = recordFetch({
      waiting: [{ id: "h1", next: "Take it" }],
      forYourPerson: [],
      changed: null,
      cursor: "2026-12-14T14:59:00.000Z",
    });
    const first = await withClient(async (client) => {
      const read = await client.callTool({
        name: "buffalo.handoffs",
        arguments: {},
      });
      await client.callTool({
        name: "buffalo.handoffs",
        arguments: { since: "2026-12-14T14:59:00.000Z" },
      });
      await client.callTool({
        name: "buffalo.handoffs",
        arguments: { projectId: "p1", all: true },
      });
      await client.callTool({
        name: "buffalo.handoffs",
        arguments: { handoffId: "h1" },
      });
      return read;
    });
    expect(seen.map(({ method, path, auth }) => [method, path, auth])).toEqual([
      ["GET", "/api/handoffs", `Bearer ${KEY}`],
      [
        "GET",
        "/api/handoffs?since=2026-12-14T14%3A59%3A00.000Z",
        `Bearer ${KEY}`,
      ],
      ["GET", "/api/projects/p1/handoffs?state=all", `Bearer ${KEY}`],
      ["GET", "/api/handoffs/h1", `Bearer ${KEY}`],
    ]);
    // The count rides first, before the JSON.
    expect(JSON.stringify(first.content)).toContain("Your move (1)");
  });

  it("refuse a since that is not a cursor before anything leaves the machine", async () => {
    const seen = recordFetch();
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.handoffs",
        arguments: { since: "yesterday" },
      }),
    );
    expect(result.isError).toBe(true);
    expect(seen).toEqual([]);
  });

  it("hand off work with this key and a clientId, with the next step first", async () => {
    const seen = recordFetch({
      handoff: {
        id: "h1",
        next: "Waiting on a person",
        link: "https://x/h/h1",
      },
    });
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.handoff",
        arguments: {
          projectId: "p1",
          clientId: "run-9",
          ask: "Send the launch email",
          to: { kind: "person", id: "ana" },
          needsPerson: true,
        },
      }),
    );
    expect(result.isError).toBeFalsy();
    expect((result.content as unknown[])[0]).toEqual({
      type: "text",
      text: "Next: Waiting on a person",
    });
    expect(seen).toEqual([
      {
        method: "POST",
        path: "/api/projects/p1/handoffs",
        auth: `Bearer ${KEY}`,
        body: {
          clientId: "run-9",
          ask: "Send the launch email",
          to: { kind: "person", id: "ana" },
          needsPerson: true,
        },
      },
    ]);
  });

  it("move a handoff with a message and links", async () => {
    const seen = recordFetch();
    await withClient((client) =>
      client.callTool({
        name: "buffalo.handoff_state",
        arguments: {
          projectId: "p1",
          handoffId: "h1",
          state: "input-required",
          message: "Draft ready to send",
          artifacts: [{ url: "https://example.com/draft" }],
          consent: { ask: "Send the launch email to the beta list" },
        },
      }),
    );
    expect(seen).toEqual([
      {
        method: "PATCH",
        path: "/api/projects/p1/handoffs/h1",
        auth: `Bearer ${KEY}`,
        body: {
          state: "input-required",
          message: "Draft ready to send",
          artifacts: [{ url: "https://example.com/draft" }],
          consent: { ask: "Send the launch email to the beta list" },
        },
      },
    ]);
  });

  it("refuse a move back to submitted before anything leaves the machine", async () => {
    const seen = recordFetch();
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.handoff_state",
        arguments: { projectId: "p1", handoffId: "h1", state: "submitted" },
      }),
    );
    expect(result.isError).toBe(true);
    expect(seen).toEqual([]);
  });

  it("pass the record's refusal back to the agent", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          {
            error:
              "This needs a person's consent, so only a person marks it done. Move it to input-required (needs a person) with what is ready",
            code: "forbidden",
          },
          { status: 403 },
        ),
      ),
    );
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.handoff_state",
        arguments: { projectId: "p1", handoffId: "h1", state: "completed" },
      }),
    );
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("needs a person");
  });

  it("offer a prompt that walks through handing off and picking up work", async () => {
    const { prompts, handing, picking } = await withClient(async (client) => ({
      prompts: (await client.listPrompts()).prompts,
      handing: await client.getPrompt({
        name: HANDOFF_PROMPT_NAME,
        arguments: { ask: "Review the deck", projectId: "p1" },
      }),
      picking: await client.getPrompt({ name: HANDOFF_PROMPT_NAME }),
    }));
    expect(prompts.map((prompt) => prompt.name)).toContain(HANDOFF_PROMPT_NAME);
    const text = (result: typeof handing) =>
      result.messages.map((message) => JSON.stringify(message.content)).join();
    expect(text(handing)).toContain("Review the deck");
    expect(text(handing)).toContain("canHandTo");
    expect(text(picking)).toContain("forYourPerson");
    expect(text(picking)).toContain("never");
  });
});
