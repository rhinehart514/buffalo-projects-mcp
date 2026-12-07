import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  ElicitRequestSchema,
  ResourceUpdatedNotificationSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { createBuffaloMcpServer } from "./server.js";

beforeEach(() => {
  vi.stubEnv("BUFFALO_PROJECT_RECORD", "1");
  vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
  vi.stubEnv("BUFFALO_API_URL", "https://buffaloprojects.com");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function withClient<T>(
  run: (client: Client) => Promise<T>,
  capabilities: ConstructorParameters<typeof Client>[1] = {},
  prepare: (client: Client) => void = () => undefined,
): Promise<T> {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const server = createBuffaloMcpServer({ localTools: false });
  const client = new Client(
    { name: "signals-test", version: "0.0.0" },
    capabilities,
  );
  prepare(client);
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

const signal = (kind: string, loopId: string | null, cursor: string) => ({
  id: `s-${cursor}`,
  recipient: "a:ana:koda",
  kind,
  projectId: "p1",
  projectName: "RodentRadar",
  loopId,
  title: "Fix the headers",
  by: { kind: "person", id: "ana" },
  at: "2026-12-07T12:00:00.000Z",
  cursor,
});

const resultSchema = z.object({
  content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
});

/** The tool's answer, decoded from its text content. */
function text(result: Awaited<ReturnType<Client["callTool"]>>) {
  const [first] = resultSchema.parse(result).content;
  return z.json().parse(JSON.parse(first?.text ?? "null"));
}

describe("signal tools", () => {
  it("wait for news and carry on from the last cursor, saying what each kind means", async () => {
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(new Request(input, init).url);
        asked.push(`${url.pathname}?${url.searchParams.toString()}`);
        return Response.json(
          asked.length === 1
            ? {
                cursor: "1765000000.000000001",
                signals: [signal("handed", "l1", "1765000000.000000001")],
              }
            : { cursor: "1765000000.000000001", signals: [] },
        );
      }),
    );
    const [first, second] = await withClient(async (client) => [
      text(await client.callTool({ name: "buffalo.wait", arguments: { seconds: 5 } })),
      text(await client.callTool({ name: "buffalo.wait", arguments: { seconds: 0 } })),
    ]);
    expect(asked).toEqual([
      "/api/projects/signals?wait=5",
      "/api/projects/signals?wait=0&since=1765000000.000000001",
    ]);
    expect(first).toMatchObject({
      cursor: "1765000000.000000001",
      signals: [
        {
          kind: "handed",
          loopId: "l1",
          next: expect.stringContaining("buffalo.inbox"),
        },
      ],
    });
    expect(second).toMatchObject({ signals: [] });
  });

  it("tell a subscriber the moment its project changes, and only for what it subscribed to", async () => {
    let reads = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        reads += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return Response.json(
          reads === 1
            ? {
                cursor: "1765000000.000000002",
                signals: [signal("brief-changed", null, "1765000000.000000002")],
              }
            : { cursor: "1765000000.000000002", signals: [] },
        );
      }),
    );
    const updated: string[] = [];
    await withClient(
      async (client) => {
        await client.subscribeResource({ uri: "buffalo://project/p1" });
        await vi.waitFor(() => expect(updated).toEqual(["buffalo://project/p1"]));
        await client.unsubscribeResource({ uri: "buffalo://project/p1" });
      },
      {},
      (client) =>
        client.setNotificationHandler(
          ResourceUpdatedNotificationSchema,
          (notification) => {
            updated.push(notification.params.uri);
          },
        ),
    );
    expect(updated).toEqual(["buffalo://project/p1"]);
  });

  it("hold a request open until a person answers, offering the page where they answer as themselves", async () => {
    let answered = false;
    const writes: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        if (url.pathname === "/api/projects/p1/brief") {
          return Response.json({ version: 2, markdown: "# P1" });
        }
        if (url.pathname === "/api/projects/p1/events" && request.method === "POST") {
          writes.push(await request.text());
          return Response.json({ results: [{ loopId: "l9" }] });
        }
        if (url.pathname === "/api/projects/signals") {
          if (url.searchParams.get("wait") === "0") {
            return Response.json({ cursor: "1765000000.000000003", signals: [] });
          }
          answered = true;
          return Response.json({
            cursor: "1765000000.000000004",
            signals: [signal("request-answered", "l9", "1765000000.000000004")],
          });
        }
        if (url.pathname === "/api/projects/p1") {
          return Response.json({ openLoops: answered ? [] : [{ id: "l9" }] });
        }
        if (url.pathname === "/api/projects/p1/events") {
          return Response.json({
            events: [
              { kind: "project", title: "Approved: Email the pilot family", loopId: "l9" },
            ],
          });
        }
        throw new Error(`unexpected ${url.pathname}`);
      }),
    );
    const offered: string[] = [];
    const result = await withClient(
      async (client) =>
        text(
          await client.callTool({
            name: "buffalo.ask",
            arguments: {
              projectId: "p1",
              title: "Email the pilot family",
              surface: "outreach",
              wait: 30,
            },
          }),
        ),
      { capabilities: { elicitation: { url: {} } } },
      (client) =>
        client.setRequestHandler(ElicitRequestSchema, (request) => {
          offered.push(
            request.params.mode === "url" ? request.params.url : "form",
          );
          return { action: "accept" };
        }),
    );
    expect(writes).toHaveLength(1);
    expect(result).toEqual({ loopId: "l9", status: "approved" });
    expect(offered).toEqual(["https://buffaloprojects.com/app/p/p1"]);
  });

  it("say a request is still waiting when nobody answers in time, without offering a link to a client that can't open one", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(new Request(input, init).url);
        if (url.pathname === "/api/projects/signals") {
          return Response.json({ cursor: "1765000000.000000005", signals: [] });
        }
        return Response.json({ openLoops: [{ id: "l9" }] });
      }),
    );
    const result = await withClient(async (client) =>
      text(
        await client.callTool({
          name: "buffalo.ask",
          arguments: { projectId: "p1", loopId: "l9", wait: 1 },
        }),
      ),
    );
    expect(result).toMatchObject({
      loopId: "l9",
      status: "pending",
      next: expect.stringContaining("Still waiting"),
    });
  });
});
