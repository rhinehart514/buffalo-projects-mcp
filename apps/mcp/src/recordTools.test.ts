import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { RECORD_TOOL_NAMES } from "./recordTools.js";
import { createBuffaloMcpServer } from "./server.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function withClient<T>(run: (client: Client) => Promise<T>): Promise<T> {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const server = createBuffaloMcpServer({ localTools: false });
  const client = new Client({ name: "record-protocol-test", version: "0.0.0" });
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

describe("project record tools", () => {
  it("stay off unless the record is turned on for this server", async () => {
    const names = await withClient(async (client) =>
      (await client.listTools()).tools.map((tool) => tool.name),
    );
    expect(names).not.toContain("buffalo.portfolio");
  });

  it("list thirteen tools with honest annotations when turned on", async () => {
    vi.stubEnv("BUFFALO_PROJECT_RECORD", "1");
    const tools = await withClient(
      async (client) => (await client.listTools()).tools,
    );
    const names: readonly string[] = RECORD_TOOL_NAMES;
    const record = tools.filter((tool) => names.includes(tool.name));
    expect(record).toHaveLength(13);
    expect(
      record.find((t) => t.name === "buffalo.portfolio")?.annotations,
    ).toMatchObject({ readOnlyHint: true });
    expect(
      record.find((t) => t.name === "buffalo.record")?.annotations,
    ).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    });
    for (const tool of record) {
      expect(tool.description).toContain("cannot publish");
      expect(tool.description).toContain(
        "Free, Free with undo, Ask first, Never",
      );
      expect(tool.description).not.toMatch(/watch, report|needs Work/u);
    }
    expect(
      record.find((t) => t.name === "buffalo.inbox")?.annotations,
    ).toMatchObject({ readOnlyHint: true });
  });

  it("send a write to the record with the agent's key and return the per-event outcome", async () => {
    vi.stubEnv("BUFFALO_PROJECT_RECORD", "1");
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    vi.stubEnv("BUFFALO_API_URL", "https://buffaloprojects.com");
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        if (new URL(request.url).pathname === "/api/projects/p1/brief") {
          return Response.json({ version: 4, markdown: "# P1" });
        }
        expect(new URL(request.url).pathname).toBe("/api/projects/p1/events");
        expect(request.headers.get("x-buffalo-brief")).toBe("4");
        expect(request.headers.get("authorization")).toBe(
          "Bearer bpk_koda01.secretsecretsecretsecret",
        );
        expect(await request.json()).toEqual({
          events: [
            {
              clientId: "run-7",
              kind: "finding",
              title: "Checkout returns 500",
            },
          ],
        });
        return Response.json({
          results: [
            { id: "e1", clientId: "run-7", outcome: "recorded", loopId: "e1" },
          ],
        });
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.record",
        arguments: {
          projectId: "p1",
          events: [
            {
              clientId: "run-7",
              kind: "finding",
              title: "Checkout returns 500",
            },
          ],
        },
      }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(result.content)).toContain("recorded");
  });

  it("reject a malformed event before anything leaves the machine", async () => {
    vi.stubEnv("BUFFALO_PROJECT_RECORD", "1");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.record",
        arguments: {
          projectId: "p1",
          events: [{ kind: "note", title: "no client id" }],
        },
      }),
    );
    expect(result.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("hand an open item to a person's agent as an assign action", async () => {
    vi.stubEnv("BUFFALO_PROJECT_RECORD", "1");
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    vi.stubEnv("BUFFALO_API_URL", "https://buffaloprojects.com");
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        if (new URL(request.url).pathname === "/api/projects/p1/brief") {
          return Response.json({ version: 1, markdown: "# P1" });
        }
        expect(request.method).toBe("POST");
        expect(new URL(request.url).pathname).toBe("/api/projects/p1/loops/l1");
        expect(await request.json()).toEqual({
          action: "assign",
          to: { holderId: "noah", label: "koda" },
        });
        return Response.json({ loop: { id: "l1" } });
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.hand",
        arguments: {
          projectId: "p1",
          loopId: "l1",
          to: { holderId: "noah", label: "koda" },
        },
      }),
    );
    expect(result.isError).toBeFalsy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("read the brief first in buffalo.project, with its version", async () => {
    vi.stubEnv("BUFFALO_PROJECT_RECORD", "1");
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    vi.stubEnv("BUFFALO_API_URL", "https://buffaloprojects.com");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const path = new URL(new Request(input, init).url).pathname;
        return path === "/api/projects/p1/brief"
          ? Response.json({
              version: 7,
              markdown: "# P1\n\n## What you may touch",
            })
          : Response.json({ project: { id: "p1" }, openLoops: [] });
      }),
    );
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.project",
        arguments: { projectId: "p1" },
      }),
    );
    const text = JSON.stringify(result.content);
    expect(text).toContain("What you may touch");
    expect(text).toContain('\\"briefVersion\\": 7');
    expect(text.indexOf("briefVersion")).toBeLessThan(text.indexOf("record"));
  });

  it("carry the team board in buffalo.project, and never block on it", async () => {
    vi.stubEnv("BUFFALO_PROJECT_RECORD", "1");
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    vi.stubEnv("BUFFALO_API_URL", "https://buffaloprojects.com");
    let boardUp = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const path = new URL(new Request(input, init).url).pathname;
        if (path === "/api/projects/p1/brief") {
          return Response.json({ version: 7, markdown: "# P1" });
        }
        if (path === "/api/projects/p1/board") {
          return boardUp
            ? Response.json({
                projectId: "p1",
                lanes: [{ key: "maya", name: "Maya Ortiz", you: false }],
                items: [],
                money: { open: 2, tiles: [] },
              })
            : Response.json({ error: "down" }, { status: 503 });
        }
        return Response.json({ project: { id: "p1" }, openLoops: [] });
      }),
    );
    const read = () =>
      withClient((client) =>
        client.callTool({
          name: "buffalo.project",
          arguments: { projectId: "p1" },
        }),
      );
    const withBoard = await read();
    expect(withBoard.isError).toBeFalsy();
    expect(JSON.stringify(withBoard.content)).toContain("Maya Ortiz");
    boardUp = false;
    const without = await read();
    expect(without.isError).toBeFalsy();
    const text = JSON.stringify(without.content);
    expect(text).toContain('\\"briefVersion\\": 7');
    expect(text).toContain('\\"board\\": null');
  });

  it("hand back the new brief when it changed mid-work, writing nothing", async () => {
    vi.stubEnv("BUFFALO_PROJECT_RECORD", "1");
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    vi.stubEnv("BUFFALO_API_URL", "https://buffaloprojects.com");
    let version = 3;
    const writes: (string | null)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        if (new URL(request.url).pathname === "/api/projects/p1/brief") {
          return Response.json({ version, markdown: `# P1 v${version}` });
        }
        writes.push(request.headers.get("x-buffalo-brief"));
        version = 5;
        return Response.json(
          {
            error: "The brief changed (v3 to v5); read it again",
            code: "conflict",
          },
          { status: 409 },
        );
      }),
    );
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.record",
        arguments: {
          projectId: "p1",
          events: [{ clientId: "n1", kind: "note", title: "Shipped" }],
        },
      }),
    );
    expect(writes).toEqual(["3"]);
    const text = JSON.stringify(result.content);
    expect(text).toContain("Nothing was written");
    expect(text).toContain("# P1 v5");
  });

  it("ask before crossing a boundary, then report the answer", async () => {
    vi.stubEnv("BUFFALO_PROJECT_RECORD", "1");
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    vi.stubEnv("BUFFALO_API_URL", "https://buffaloprojects.com");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        const path = new URL(request.url).pathname;
        if (path === "/api/projects/p1/brief") {
          return Response.json({ version: 2, markdown: "# P1" });
        }
        if (path === "/api/projects/p1/events" && request.method === "POST") {
          const body: unknown = await request.json();
          expect(body).toMatchObject({
            events: [
              {
                kind: "request",
                data: {
                  surface: "money",
                  preview: "https://preview.example.com/pricing",
                },
              },
            ],
          });
          return Response.json({
            results: [
              { id: "r1", clientId: "c", outcome: "recorded", loopId: "r1" },
            ],
          });
        }
        if (path === "/api/projects/p1") {
          return Response.json({ openLoops: [] });
        }
        return Response.json({
          events: [
            {
              kind: "project",
              title: "Approved: Turn on the $9 price",
              loopId: "r1",
            },
          ],
        });
      }),
    );
    const asked = await withClient((client) =>
      client.callTool({
        name: "buffalo.ask",
        arguments: {
          projectId: "p1",
          title: "Turn on the $9 price",
          surface: "money",
          preview: "https://preview.example.com/pricing",
        },
      }),
    );
    expect(JSON.stringify(asked.content)).toContain("pending");
    const answer = await withClient((client) =>
      client.callTool({
        name: "buffalo.ask",
        arguments: { projectId: "p1", loopId: "r1" },
      }),
    );
    expect(JSON.stringify(answer.content)).toContain("approved");
  });

  it("propose a brief line as a proposal, never a write", async () => {
    vi.stubEnv("BUFFALO_PROJECT_RECORD", "1");
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    vi.stubEnv("BUFFALO_API_URL", "https://buffaloprojects.com");
    const bodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        if (request.method === "POST") {
          bodies.push(await request.json());
          return Response.json({ project: { id: "p1" } });
        }
        return Response.json({ version: 1, markdown: "# P1" });
      }),
    );
    await withClient((client) =>
      client.callTool({
        name: "buffalo.propose",
        arguments: {
          projectId: "p1",
          section: "mustNotBreak",
          text: "Dose reminders fire on time",
          reason: "Three families rely on them",
        },
      }),
    );
    expect(bodies).toEqual([
      {
        op: "propose",
        section: "mustNotBreak",
        text: "Dose reminders fire on time",
        reason: "Three families rely on them",
      },
    ]);
  });

  it("start a skill run on a group with a schedule", async () => {
    vi.stubEnv("BUFFALO_PROJECT_RECORD", "1");
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    vi.stubEnv("BUFFALO_API_URL", "https://buffaloprojects.com");
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        expect(new URL(request.url).pathname).toBe("/api/projects/runs");
        expect(await request.json()).toEqual({
          skill: "seo",
          runner: { holderId: "jacob", label: "koda" },
          target: { group: "Web" },
          every: "day",
        });
        return Response.json({ run: { id: "r1" } }, { status: 201 });
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.run",
        arguments: {
          skill: "seo",
          runner: { holderId: "jacob", label: "koda" },
          target: { group: "Web" },
          every: "day",
        },
      }),
    );
    expect(result.isError).toBeFalsy();
    expect(JSON.stringify(result.content)).toContain("r1");
  });

  it("refuse a run with no target before anything leaves the machine", async () => {
    vi.stubEnv("BUFFALO_PROJECT_RECORD", "1");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.run",
        arguments: { skill: "seo", runner: { holderId: "j", label: "k" } },
      }),
    );
    expect(result.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("a new agent's first calls", () => {
  function connectedWith(fetchMock: ReturnType<typeof vi.fn>) {
    vi.stubEnv("BUFFALO_PROJECT_RECORD", "1");
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    vi.stubEnv("BUFFALO_BASE_URL", "https://buffaloprojects.com");
    vi.stubGlobal("fetch", fetchMock);
  }

  function text(result: Awaited<ReturnType<Client["callTool"]>>): string {
    return JSON.stringify(result.content);
  }

  it("never get a bare empty portfolio: it says where projects come from", async () => {
    connectedWith(
      vi.fn(async () => Response.json({ projects: [], people: {} })),
    );
    const result = await withClient((client) =>
      client.callTool({ name: "buffalo.portfolio", arguments: {} }),
    );
    expect(result.isError ?? false).toBe(false);
    expect(text(result)).toContain("No projects reach this key yet");
    expect(text(result)).toContain("https://buffaloprojects.com/check");
  });

  it("name the next call with the first project's id", async () => {
    connectedWith(
      vi.fn(async () =>
        Response.json({
          projects: [{ project: { id: "p1", name: "Koda" }, state: {} }],
          people: {},
        }),
      ),
    );
    const result = await withClient((client) =>
      client.callTool({ name: "buffalo.portfolio", arguments: {} }),
    );
    const [first] = z
      .array(z.object({ text: z.string() }))
      .parse(result.content);
    expect(JSON.parse(first?.text ?? "{}").next).toContain(
      'buffalo.project { projectId: "p1" } (Koda)',
    );
  });

  it("turn a wrong project id into a pointer at buffalo.portfolio", async () => {
    connectedWith(
      vi.fn(async () =>
        Response.json({ error: "Project is unavailable" }, { status: 404 }),
      ),
    );
    const result = await withClient((client) =>
      client.callTool({
        name: "buffalo.project",
        arguments: { projectId: "nope" },
      }),
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("buffalo.portfolio");
    expect(text(result)).toContain("Project is unavailable");
  });

  it("describe where every id comes from", async () => {
    vi.stubEnv("BUFFALO_PROJECT_RECORD", "1");
    const tools = await withClient(
      async (client) => (await client.listTools()).tools,
    );
    for (const tool of tools) {
      const properties: Record<string, { description?: string }> =
        tool.inputSchema.properties ?? {};
      for (const key of ["projectId", "loopId"]) {
        if (properties[key]) {
          expect(
            properties[key]?.description,
            `${tool.name}.${key}`,
          ).toBeTruthy();
        }
      }
    }
  });
});
