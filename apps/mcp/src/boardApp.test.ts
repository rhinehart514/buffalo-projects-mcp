import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  BOARD_RESOURCE_URI,
  boardProjectView,
  boardText,
  boardView,
} from "./boardApp.js";
import { createBuffaloMcpServer } from "./server.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const BASE = "https://buffaloprojects.com";
const now = new Date("2026-12-07T12:00:00.000Z");

interface StateInput {
  readonly stage?: "idea" | "building" | "live" | "used" | "paid";
  readonly attention?: readonly {
    why: string;
    title: string;
    loopId: string | null;
  }[];
  readonly activity?: readonly number[];
  readonly openBySeverity?: Readonly<Partial<Record<"critical" | "high" | "medium" | "low" | "info" | "unrated", number>>>;
  readonly next?: { title: string } | null;
  readonly nextStage?: {
    to: "building" | "live" | "used" | "paid";
    items: readonly { done: boolean }[];
  } | null;
}

function row(id: string, name: string, state: StateInput, status = "active") {
  return {
    project: { id, name, line: `${name} line`, status },
    state: {
      stage: "live",
      attention: [],
      activity: [],
      openBySeverity: {},
      next: null,
      nextStage: null,
      ...state,
    },
  };
}

const portfolio = {
  projects: [
    row("p1", "MedicationDiary", {
      activity: [0, 0, 0, 0, 0, 0, 2],
      openBySeverity: { critical: 1, medium: 5, unrated: 2 },
      next: { title: "Dispenser install at Dad’s" },
      nextStage: {
        to: "used",
        items: [{ done: true }, { done: false }, { done: false }],
      },
    }),
    row("p2", "EntryPing", {
      attention: [
        { why: "needs-person", title: "Email the pilot family", loopId: "r1" },
        { why: "needs-person", title: "Price at $40?", loopId: "q1" },
      ],
      openBySeverity: { high: 2 },
    }),
    row("p3", "Kiln", {
      stage: "idea",
      attention: [{ why: "failing", title: "Smoke", loopId: null }],
    }),
    row("p4", "Old thing", {}, "archived"),
  ],
  people: { u1: { name: "Dev Builder" } },
};
const crew = {
  people: { u1: { name: "Dev Builder" }, u2: { name: "Noah Smith" } },
  agents: [{ holderId: "u1", label: "koda" }],
};
const entryBrief = {
  project: { id: "p2", name: "EntryPing" },
  openLoops: [
    {
      id: "r1",
      kind: "request",
      needs: "person",
      title: "Email the pilot family",
      state: "open",
      openEventId: "e1",
      openedAt: "2026-12-07T10:00:00.000Z",
    },
    {
      id: "q1",
      kind: "question",
      needs: "person",
      title: "Price at $40?",
      state: "open",
      openEventId: "e2",
      openedAt: "2026-12-07T10:00:00.000Z",
    },
  ],
  recent: [
    {
      id: "e1",
      data: { surface: "outreach", preview: "https://example.com/email" },
    },
    { id: "e2", data: null },
  ],
};

describe("the board's view", () => {
  it("puts what needs a person first, with a request's surface and preview, and sorts rows by condition", () => {
    const view = boardView({
      portfolio,
      crew,
      briefs: [entryBrief],
      base: BASE,
    });
    expect(view.calls).toEqual([
      {
        projectId: "p2",
        projectName: "EntryPing",
        loopId: "r1",
        kind: "request",
        title: "Email the pilot family",
        surface: "Messages to people",
        preview: "https://example.com/email",
        href: `${BASE}/app/p/p2`,
      },
      expect.objectContaining({ loopId: "q1", kind: "question", surface: null }),
    ]);
    // Archived projects stay off; Your call, then Failing, then Moving.
    expect(view.rows.map((r) => [r.name, r.condition])).toEqual([
      ["EntryPing", "decide"],
      ["Kiln", "failing"],
      ["MedicationDiary", "moving"],
    ]);
    const diary = view.rows.find((r) => r.id === "p1");
    expect(diary).toMatchObject({
      stage: "Live",
      toNext: "2 to Used",
      open: 8,
      serious: 1,
      nextStep: "Dispenser install at Dad’s",
    });
    expect(view.totals).toEqual({ projects: 3, open: 10, serious: 3 });
    expect(view.hands).toEqual([
      { holderId: "u1", label: null, name: "Dev Builder" },
      { holderId: "u2", label: null, name: "Noah Smith" },
      { holderId: "u1", label: "koda", name: "Dev’s koda" },
    ]);
  });

  it("reads the same board as text for hosts without Apps", () => {
    const text = boardText(
      boardView({ portfolio, crew, briefs: [entryBrief], base: BASE }),
    );
    expect(text.split("\n")[0]).toBe(
      "3 projects · 2 need you · 10 open (3 serious)",
    );
    expect(text).toContain(
      "- EntryPing: Email the pilot family [Messages to people] preview https://example.com/email https://buffaloprojects.com/app/p/p2",
    );
    expect(text).toContain(
      "- MedicationDiary: Moving · Live, 2 to Used · 8 open, 1 serious · next: Dispenser install at Dad’s",
    );
  });

  it("opens a project to its open work, worst first, without runs or a person's questions", () => {
    const view = boardProjectView({
      brief: {
        project: { id: "p1", name: "MedicationDiary" },
        openLoops: [
          {
            id: "a",
            kind: "task",
            needs: "any",
            title: "Write install guide",
            state: "open",
            openEventId: "a",
            openedAt: "2026-12-07T09:00:00.000Z",
            assignee: { holderId: "u1", label: "koda" },
          },
          {
            id: "b",
            kind: "finding",
            needs: "any",
            title: "Docroot lists files",
            state: "claimed",
            openEventId: "b",
            severity: "critical",
            openedAt: "2026-12-06T09:00:00.000Z",
            claim: { until: "2026-12-07T13:00:00.000Z" },
          },
          {
            id: "c",
            kind: "task",
            needs: "any",
            title: "Run seo-audit",
            state: "open",
            openEventId: "c",
            openedAt: "2026-12-07T09:00:00.000Z",
            run: { id: "r", skill: "seo-audit" },
          },
          {
            id: "d",
            kind: "question",
            needs: "person",
            title: "Price?",
            state: "open",
            openEventId: "d",
            openedAt: "2026-12-07T09:00:00.000Z",
          },
        ],
        recent: [],
      },
      crew,
      base: BASE,
      now,
    });
    expect(view.work).toEqual([
      {
        loopId: "b",
        title: "Docroot lists files",
        kind: "finding",
        severity: "critical",
        handedTo: null,
        held: true,
      },
      {
        loopId: "a",
        title: "Write install guide",
        kind: "task",
        severity: "unrated",
        handedTo: "Dev’s koda",
        held: false,
      },
    ]);
    expect(view).toMatchObject({ more: 0, href: `${BASE}/app/p/p1` });
  });
});

async function withClient<T>(run: (client: Client) => Promise<T>): Promise<T> {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const server = createBuffaloMcpServer({ localTools: false });
  const client = new Client({ name: "board-test", version: "0.0.0" });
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

describe("the board as an MCP App", () => {
  it("declares its view, keeps the open-row read for the app alone, and serves a self-contained page", async () => {
    vi.stubEnv("BUFFALO_PROJECT_RECORD", "1");
    await withClient(async (client) => {
      const tools = (await client.listTools()).tools;
      const board = tools.find((t) => t.name === "buffalo.board");
      expect(board?._meta).toMatchObject({
        ui: { resourceUri: BOARD_RESOURCE_URI, visibility: ["model", "app"] },
      });
      expect(board?.annotations).toMatchObject({ readOnlyHint: true });
      expect(
        tools.find((t) => t.name === "buffalo.board_project")?._meta,
      ).toMatchObject({ ui: { visibility: ["app"] } });
      const page = await client.readResource({ uri: BOARD_RESOURCE_URI });
      const [contents] = page.contents;
      expect(contents?.mimeType).toBe("text/html;profile=mcp-app");
      const html = String(contents && "text" in contents ? contents.text : "");
      expect(html).toContain("Buffalo Projects board");
      expect(html).not.toMatch(/<script[^>]+src=/u);
    });
  });

  it("builds the board from the record with the agent's key and answers in text and structure", async () => {
    vi.stubEnv("BUFFALO_PROJECT_RECORD", "1");
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    vi.stubEnv("BUFFALO_API_URL", BASE);
    const seen: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        const path = new URL(request.url).pathname;
        seen.push(path);
        expect(request.headers.get("authorization")).toBe(
          "Bearer bpk_koda01.secretsecretsecretsecret",
        );
        if (path === "/api/projects") {
          return Response.json(portfolio);
        }
        if (path === "/api/projects/crew") {
          return Response.json(crew);
        }
        if (path === "/api/projects/p2") {
          return Response.json(entryBrief);
        }
        return new Response("not here", { status: 404 });
      }),
    );
    await withClient(async (client) => {
      const result = await client.callTool({
        name: "buffalo.board",
        arguments: {},
      });
      expect(result.isError).toBeFalsy();
      const answered = z
        .object({ board: z.object({ calls: z.array(z.object({})) }) })
        .parse(result.structuredContent);
      expect(answered.board.calls).toHaveLength(2);
      const [text] = z
        .array(z.object({ type: z.literal("text"), text: z.string() }))
        .parse(result.content);
      expect(text?.text).toMatch(/^3 projects · 2 need you/u);
    });
    // Only the project waiting on a person is read in full.
    expect(seen.sort()).toEqual([
      "/api/projects",
      "/api/projects/crew",
      "/api/projects/p2",
    ]);
  });
});
