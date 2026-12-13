import { describe, expect, it } from "vitest";

import type { RecordEvent } from "./projectRecord";
import {
  changesCursorOf,
  changesCursorSchema,
  isLiveChange,
  recordChangeOf,
} from "./recordChanges";
import { companyKeyOf } from "./recordCompany";

function event(overrides: Partial<RecordEvent>): RecordEvent {
  return {
    id: "a1b2",
    projectId: "p1",
    kind: "note",
    title: "Wrote the README",
    body: null,
    at: "2026-12-08T14:00:00.000Z",
    recordedAt: "2026-12-08T14:00:01.000Z",
    actor: { kind: "agent", keyId: "k1", holderId: "jo", label: "koda" },
    holderId: "jo",
    sourceId: null,
    url: null,
    data: null,
    contentHash: "0".repeat(64),
    supersedeKey: null,
    loopId: null,
    expiresAt: null,
    published: false,
    ...overrides,
  };
}

describe("changes", () => {
  it("make a cursor the schema accepts back", () => {
    const cursor = changesCursorOf(event({}));
    expect(cursor).toBe("2026-12-08T14:00:01.000Z~a1b2");
    expect(changesCursorSchema.parse(cursor)).toBe(cursor);
  });

  it("say when a source or check last stood behind a change, and nothing for a note", () => {
    expect(recordChangeOf(event({})).checkedAt).toBeNull();
    const check = recordChangeOf(
      event({ kind: "check", data: { name: "smoke", result: "fail" } }),
    );
    expect(check).toMatchObject({
      kind: "check",
      by: { kind: "agent", label: "koda" },
      summary: "Wrote the README",
      delta: { name: "smoke", result: "fail" },
      checkedAt: "2026-12-08T14:00:00.000Z",
    });
    expect(recordChangeOf(event({ sourceId: "s1" })).checkedAt).toBe(
      "2026-12-08T14:00:00.000Z",
    );
  });

  it("name the company key a line sets, or none", () => {
    expect(companyKeyOf("raised: 0")).toBe("raised");
    expect(companyKeyOf("we raised nothing")).toBeNull();
  });
});

describe("live changes", () => {
  it("leave out loop transitions and every kind retired on 12/12", () => {
    for (const kind of [
      "loop",
      "task",
      "question",
      "finding",
      "request",
      "next",
    ] as const) {
      expect(isLiveChange({ kind }), kind).toBe(false);
    }
    for (const kind of [
      "note",
      "decision",
      "check",
      "deploy",
      "submission",
      "focus",
      "project",
    ] as const) {
      expect(isLiveChange({ kind }), kind).toBe(true);
    }
  });

  it("carry no loop", () => {
    expect(recordChangeOf(event({ loopId: "old" }))).not.toHaveProperty(
      "loopId",
    );
  });
});
