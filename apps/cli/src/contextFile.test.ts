import { describe, expect, it } from "vitest";
import {
  diffSnapshots,
  existingHash,
  renderContextFile,
  sameProject,
  scrubSecrets,
  snapshotBrief,
  type BriefResponse,
} from "./contextFile.js";

function brief(
  overrides: Partial<BriefResponse["model"] & object> = {},
): BriefResponse {
  return {
    context: {
      reference: { ownerId: "o1", projectId: "p1" },
      title: "Acme",
      access: "edit",
      ownerIds: ["o1"],
    },
    model: {
      revision: 3,
      ambition: null,
      goals: [
        {
          id: "g1",
          title: "Users",
          unit: "users",
          current: 120,
          target: 500,
          targetDate: null,
        },
      ],
      parts: [
        {
          id: "product",
          name: "Product",
          state: null,
          progress: 40,
          gaps: ["no onboarding"],
          goalIds: ["g1"],
        },
      ],
      moves: [
        {
          id: "m1",
          text: "Ship onboarding",
          why: null,
          goalIds: ["g1"],
          status: "open",
        },
      ],
      ...overrides,
    },
    presence: { sessions: [], overlaps: [] },
    tasks: [],
    names: {},
    text: "",
  };
}

const now = new Date("2026-11-13T12:00:00Z");

describe("context file", () => {
  it("renders the same bytes for the same Project, whenever it is written", () => {
    const a = renderContextFile({ brief: brief(), previous: null }, now);
    const b = renderContextFile(
      { brief: brief(), previous: null },
      new Date("2027-01-01T00:00:00Z"),
    );
    expect(a.hash).toBe(b.hash);
    expect(a.body).toBe(b.body);
    expect(existingHash(a.text)).toBe(a.hash);
    expect(a.text).toContain("## Goals");
    expect(a.text).toContain("Ship onboarding");
  });

  it("changes the hash when a number moves and says what moved", () => {
    const before = snapshotBrief(brief(), null);
    const moved = brief({
      goals: [
        {
          id: "g1",
          title: "Users",
          unit: "users",
          current: 150,
          target: 500,
          targetDate: null,
        },
      ],
    });
    const render = renderContextFile({ brief: moved, previous: before }, now);
    expect(render.hash).not.toBe(
      renderContextFile({ brief: brief(), previous: null }, now).hash,
    );
    expect(render.body).toContain('Goal "Users": 120 → 150');
  });

  it("never lets a secret through, and drops whole sections over budget", () => {
    expect(scrubSecrets("key sk-abcdefghijklmnopqrstuv here")).toBe(
      "key [redacted] here",
    );
    const leaky = brief({ ambition: "use token=abcdef123456789" }); // gitleaks:allow (fake token the scrubber must drop)
    expect(
      renderContextFile({ brief: leaky, previous: null }, now).text,
    ).not.toContain("abcdef123456789");
    const small = renderContextFile(
      { brief: brief(), previous: null, budget: 1_500 },
      now,
    );
    expect(small.body.length).toBeLessThanOrEqual(1_600);
  });
});

describe("brief --since diff", () => {
  it("is empty when nothing changed", () => {
    const snap = snapshotBrief(brief(), "me");
    expect(diffSnapshots(snap, snapshotBrief(brief(), "me"))).toEqual([]);
    expect(sameProject(snap, snapshotBrief(brief(), "me"))).toBe(true);
  });

  it("reports a flipped part, a new move and another agent", () => {
    const before = snapshotBrief(brief(), "me");
    const next = brief({
      parts: [
        {
          id: "product",
          name: "Product",
          state: "live",
          progress: 70,
          gaps: [],
          goalIds: ["g1"],
        },
      ],
      moves: [
        {
          id: "m1",
          text: "Ship onboarding",
          why: null,
          goalIds: ["g1"],
          status: "done",
        },
        {
          id: "m2",
          text: "Email the waitlist",
          why: null,
          goalIds: ["g1"],
          status: "open",
        },
      ],
    });
    next.presence = {
      sessions: [
        {
          sessionId: "s2",
          builderId: "b2",
          agent: "codex",
          summary: "fixing signup",
          paths: ["app/signup"],
        },
      ],
      overlaps: [],
    };
    const after = snapshotBrief(next, "me");
    const lines = diffSnapshots(before, after);
    expect(lines).toContain('Part "Product": 40% → 70%; now "live".');
    expect(
      lines.some((line) => line.startsWith("Move done: Ship onboarding")),
    ).toBe(true);
    expect(
      lines.some((line) => line.startsWith("New move: Email the waitlist")),
    ).toBe(true);
    expect(lines.some((line) => line.includes("codex: fixing signup"))).toBe(
      true,
    );
    expect(
      diffSnapshots(before, after, { presence: false }).some((line) =>
        line.includes("codex"),
      ),
    ).toBe(false);
  });
});
