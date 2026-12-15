import { describe, expect, it } from "vitest";

import {
  A2A_TASK_STATE,
  HANDOFF_STATE_WORDS,
  HANDOFF_TERMINAL,
  handoffCreateSchema,
  handoffSchema,
  handoffStateSchema,
  handoffUpdateSchema,
  handoffView,
} from "./recordHandoff";

const stored = {
  id: "h1",
  projectId: "p1",
  ask: "Write the launch post",
  detail: null,
  url: null,
  needsPerson: true,
  from: { kind: "person", id: "ana" },
  to: { kind: "agent", keyId: "koda01", holderId: "bo", label: "koda" },
  state: "submitted",
  history: [
    {
      state: "submitted",
      at: "2026-12-14T15:00:00.000Z",
      by: { kind: "person", id: "ana" },
      message: null,
    },
  ],
  artifacts: [],
  createdAt: "2026-12-14T15:00:00.000Z",
  updatedAt: "2026-12-14T15:00:00.000Z",
  open: true,
  asker: "p:ana",
  assignee: "a:koda01",
  holders: ["ana", "bo"],
  waitingOn: [],
  involved: ["ana", "bo"],
};

describe("handoffs", () => {
  it("map every state to A2A 1.0 and to words, three of them final", () => {
    for (const state of handoffStateSchema.options) {
      expect(A2A_TASK_STATE[state]).toMatch(/^TASK_STATE_[A-Z_]+$/u);
      expect(HANDOFF_STATE_WORDS[state]).toBeTruthy();
    }
    expect([...HANDOFF_TERMINAL].sort()).toEqual([
      "canceled",
      "completed",
      "failed",
    ]);
  });

  it("show a stored handoff without its query fields", () => {
    const view = handoffView(handoffSchema.parse(stored));
    expect(view.stateWords).toBe("Submitted");
    for (const field of [
      "open",
      "asker",
      "assignee",
      "holders",
      "waitingOn",
      "involved",
    ]) {
      expect(view).not.toHaveProperty(field);
    }
  });

  it("keep the input small and strict", () => {
    const base = { clientId: "c1", ask: "Ship it", to: { kind: "person", id: "bo" } };
    expect(handoffCreateSchema.parse(base).needsPerson).toBe(false);
    expect(
      handoffCreateSchema.safeParse({ ...base, url: "ftp://x.dev/file" }).success,
    ).toBe(false);
    expect(
      handoffCreateSchema.safeParse({ ...base, to: { kind: "team", id: "t" } })
        .success,
    ).toBe(false);
    expect(handoffCreateSchema.safeParse({ ...base, extra: 1 }).success).toBe(
      false,
    );
    expect(handoffUpdateSchema.safeParse({ state: "submitted" }).success).toBe(
      false,
    );
    expect(
      handoffUpdateSchema.safeParse({
        state: "completed",
        artifacts: Array.from({ length: 6 }, (_, i) => ({
          url: `https://x.dev/${i}`,
        })),
      }).success,
    ).toBe(false);
  });
});
