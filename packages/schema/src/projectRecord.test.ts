import { describe, expect, it } from "vitest";

import {
  agentEventKindSchema,
  agentKeyInputSchema,
  agentKeySchema,
  briefOpSchema,
  EVENT_KIND_RULES,
  eventKindSchema,
  isRetiredKind,
  connectorForKind,
  sourceKindsWhere,
  keyConnectorSchema,
  recordEventSchema,
  recordProjectSchema,
  RETIRED_BRIEF_OPS,
  sourceConnectSchema,
  sourceKindSchema,
} from "./projectRecord";

const person = { kind: "person", id: "maya" } as const;
const T = "2026-12-01T00:00:00.000Z";

describe("the brief after 12/12", () => {
  it("takes a person's write", () => {
    expect(
      briefOpSchema.parse({
        op: "write",
        section: "making",
        text: "A thing",
        expectedVersion: 3,
      }),
    ).toMatchObject({ text: "A thing", expectedVersion: 3 });
  });

  it("refuses a write that doesn't say which version it read", () => {
    expect(
      briefOpSchema.safeParse({
        op: "write",
        section: "making",
        text: "A thing",
      }).success,
    ).toBe(false);
  });

  it.each(Object.entries(RETIRED_BRIEF_OPS))(
    "refuses %s with what to do instead",
    (op, message) => {
      const parsed = briefOpSchema.safeParse({
        op,
        section: "making",
        text: "x",
        lineId: "l1",
        surface: "money",
        setting: "free",
      });
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues[0]?.message).toBe(message);
      expect(message).toMatch(/retired since 12\/12: .+/u);
    },
  );

  it("still parses a stored brief with boundaries and proposed lines", () => {
    const project = recordProjectSchema.parse({
      id: "p1",
      name: "Koda",
      status: "active",
      visibility: "private",
      members: { maya: "owner" },
      memberIds: ["maya"],
      createdAt: T,
      createdBy: person,
      updatedAt: T,
      revision: 4,
      brief: {
        version: 5,
        boundaries: { money: "ask", repo: "undo" },
        lines: [
          {
            id: "l1",
            section: "scope",
            text: "An agent's guess",
            by: { kind: "agent", keyId: "k1", holderId: "maya", label: "a" },
            at: T,
            state: "proposed",
            reason: "Seen in the README",
          },
          {
            id: "l2",
            section: "making",
            text: "Accepted",
            by: person,
            at: T,
            state: "kept",
            proposedBy: {
              kind: "agent",
              keyId: "k1",
              holderId: "maya",
              label: "a",
            },
          },
        ],
      },
    });
    expect(project.brief.boundaries).toEqual({ money: "ask", repo: "undo" });
    expect(project.brief.lines).toHaveLength(2);
  });
});

describe("event kinds after 12/12", () => {
  it("retires task, question, finding, request and next for writes, each naming the fix", () => {
    const retired = eventKindSchema.options.filter(isRetiredKind);
    expect(retired.sort()).toEqual(
      ["finding", "next", "question", "request", "task"].sort(),
    );
    for (const kind of retired) {
      expect(EVENT_KIND_RULES[kind].retired).toMatch(
        new RegExp(`^${kind} is retired since 12/12: .+`, "u"),
      );
      expect(EVENT_KIND_RULES[kind].writers).toEqual([]);
    }
    expect(EVENT_KIND_RULES.loop.internal).toBe(true);
  });

  it("still parses every stored kind, loop ids included", () => {
    for (const kind of eventKindSchema.options) {
      expect(
        recordEventSchema.safeParse({
          id: "e1",
          projectId: "p1",
          kind,
          title: "Stored",
          body: null,
          at: T,
          recordedAt: T,
          actor: person,
          holderId: "maya",
          sourceId: null,
          url: null,
          data: kind === "task" ? { severity: "high" } : null,
          contentHash: "0".repeat(64),
          supersedeKey: null,
          loopId: "e1",
          expiresAt: null,
          published: false,
        }).success,
        kind,
      ).toBe(true);
    }
  });
});

describe("agent keys after 12/12", () => {
  it("mint read and record by default, and never loops", () => {
    expect(agentKeyInputSchema.parse({ label: "koda" }).scopes).toEqual([
      "read",
      "record",
    ]);
    expect(
      agentKeyInputSchema.safeParse({
        label: "koda",
        scopes: ["read", "loops"],
      }).success,
    ).toBe(false);
  });

  it("still parse a stored key with the loops scope", () => {
    expect(
      agentKeySchema.parse({
        id: "k1",
        holderId: "maya",
        label: "koda",
        scopes: ["read", "record", "loops"],
        projectIds: null,
        secretHash: "0".repeat(64),
        createdAt: T,
        lastUsedAt: null,
        revokedAt: null,
      }).scopes,
    ).toContain("loops");
  });
});

describe("what an agent writes", () => {
  it("names exactly the kinds the rules let an agent write", () => {
    const fromRules = eventKindSchema.options.filter((kind) => {
      const rule = EVENT_KIND_RULES[kind];
      return (
        rule.writers.includes("agent") &&
        rule.retired === undefined &&
        rule.internal !== true
      );
    });
    expect([...agentEventKindSchema.options].sort()).toEqual(
      [...fromRules].sort(),
    );
  });

  it("leaves decisions to people", () => {
    expect(EVENT_KIND_RULES.decision.writers).toEqual(["person"]);
    expect(agentEventKindSchema.safeParse("decision").success).toBe(false);
  });
});

describe("sources read with a key (12/14)", () => {
  it("adds payments and analytics without dropping a kind", () => {
    expect(sourceKindSchema.options).toEqual([
      "repo",
      "deploy",
      "site",
      "device",
      "store",
      "business",
      "doc",
      "tool",
      "payments",
      "analytics",
      "channel",
      "package",
      "events",
      "campaign",
    ]);
  });

  it("has a connector for every kind read with a key, and only those", () => {
    const keyed = sourceKindsWhere(({ readBy }) => readBy === "key");
    expect(
      sourceKindSchema.options.filter((kind) => connectorForKind(kind)),
    ).toEqual(sourceKindSchema.options.filter((kind) => keyed.includes(kind)));
    expect(connectorForKind("payments")).toBe("stripe");
    expect(connectorForKind("analytics")).toBe("plausible");
  });

  it("takes a connector and a key, nothing else", () => {
    expect(
      sourceConnectSchema.parse({
        connector: "stripe",
        key: " not-a-real-key ",
      }),
    ).toEqual({ connector: "stripe", key: "not-a-real-key" });
    expect(() =>
      sourceConnectSchema.parse({
        connector: "stripe",
        key: "not-a-real-key",
        value: 12,
      }),
    ).toThrow();
    expect(() =>
      sourceConnectSchema.parse({ connector: "ga4", key: "not-a-real-key" }),
    ).toThrow();
  });
});
