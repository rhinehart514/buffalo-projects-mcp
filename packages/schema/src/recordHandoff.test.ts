import { describe, expect, it } from "vitest";

import {
  A2A_TASK_STATE,
  deliveredLineSchema,
  doneWhenSchema,
  handleKey,
  HANDOFF_STATE_WORDS,
  HANDOFF_TERMINAL,
  handoffCreateSchema,
  handoffOutsideMoveSchema,
  handoffSchema,
  handoffStateSchema,
  handoffStepsSchema,
  handoffUpdateSchema,
  handoffView,
  routeKindSchema,
  sharedNoteInputSchema,
} from "./recordHandoff";
import { agentEventKindSchema, EVENT_KIND_RULES } from "./projectRecord";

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
    }
    // Two states that read the same would hide which one a handoff is in.
    expect(new Set(Object.values(HANDOFF_STATE_WORDS)).size).toBe(
      handoffStateSchema.options.length,
    );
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
    const base = {
      clientId: "c1",
      ask: "Ship it",
      to: { kind: "person", id: "bo" },
    };
    expect(handoffCreateSchema.parse(base).needsPerson).toBe(false);
    expect(
      handoffCreateSchema.safeParse({ ...base, url: "ftp://x.dev/file" })
        .success,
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

describe("done when an issue closes or a pull request merges", () => {
  it.each(["issue", "merge"])("%s names one source and one number", (kind) => {
    const closer = { kind, sourceId: "s1", number: 12 };
    expect(doneWhenSchema.parse(closer)).toEqual(closer);
    for (const wrong of [
      { kind, sourceId: "s1" },
      { ...closer, number: 0 },
      { ...closer, number: 1.5 },
      { ...closer, number: "12" },
      { ...closer, title: "Fix it" },
    ]) {
      expect(doneWhenSchema.safeParse(wrong).success).toBe(false);
    }
    expect(routeKindSchema.safeParse(kind).success).toBe(true);
    // Only a source's own reader writes one: an agent's key can't.
    expect(agentEventKindSchema.safeParse(kind).success).toBe(false);
  });
});

describe("the switchboard's stored shapes (12/17), readable before they are written", () => {
  it("keeps doneWhen, closedBy, evidence and an outside party, and never shows its account or link hash", () => {
    const handoff = handoffSchema.parse({
      ...stored,
      to: {
        kind: "outside",
        name: "@sam-k",
        handle: "sam-k",
        personId: "sam",
        linkHash: "a".repeat(64),
      },
      doneWhen: { kind: "commit", sourceId: "s1", match: "login" },
      closedBy: "evidence",
      evidence: {
        eventId: "e1",
        sourceId: "s1",
        title: "Fix login",
        url: null,
        at: stored.createdAt,
      },
    });
    expect(handoff.doneWhen).toMatchObject({ kind: "commit" });
    expect(handoff.closedBy).toBe("evidence");
    const view = JSON.stringify(handoffView(handoff));
    expect(view).not.toContain("linkHash");
    expect(view).not.toContain("personId");
    // Stored before 12/17: the new fields default to null.
    expect(handoffSchema.parse(stored)).toMatchObject({
      doneWhen: null,
      closedBy: null,
      evidence: null,
    });
  });

  it("lets no agent type a done line, and names no writer for one", () => {
    expect(agentEventKindSchema.safeParse("done").success).toBe(false);
    expect(EVENT_KIND_RULES.done.writers).toEqual([]);
  });

  it("reads a delivered line from outside a person's projects with no project", () => {
    expect(
      deliveredLineSchema.parse({
        id: "d1",
        holderId: "sam",
        agent: null,
        handoffId: "h1",
        projectId: null,
        projectName: null,
        ask: "Fix it",
        askedBy: "Ana (outside the team)",
        askedAt: stored.createdAt,
        closedAt: stored.createdAt,
        closedBy: "person",
        evidence: null,
        outside: true,
      }).projectId,
    ).toBeNull();
  });
});

describe("what someone outside a project will send (12/17)", () => {
  it("keys a handle without its @ or case", () => {
    expect(handleKey(" @Sam-K ")).toBe("sam-k");
  });

  it("needs words for a question and a link for done", () => {
    expect(
      handoffOutsideMoveSchema.safeParse({ state: "input-required" }).success,
    ).toBe(false);
    expect(
      handoffOutsideMoveSchema.safeParse({ state: "completed" }).success,
    ).toBe(false);
    expect(
      handoffOutsideMoveSchema.safeParse({
        state: "completed",
        artifacts: [{ url: "https://sam.example/fix" }],
      }).success,
    ).toBe(true);
  });
});

describe("next steps from a check-in", () => {
  const step = { projectId: "p1", ask: "Order clay" };
  const sent = { checkIn: "2026-12-22", steps: [step] };

  it("take a day and the steps, and nothing said at the check-in", () => {
    expect(handoffStepsSchema.parse(sent)).toEqual(sent);
    for (const wrong of [
      { ...sent, checkIn: "Tuesday" },
      { ...sent, checkIn: "2026-12-22T23:00:00.000Z" },
      { ...sent, steps: [] },
      { ...sent, steps: Array(31).fill(step) },
      { ...sent, notes: "Everything we said" },
      { ...sent, steps: [{ ...step, said: "Bo is behind" }] },
    ]) {
      expect(handoffStepsSchema.safeParse(wrong).success).toBe(false);
    }
  });

  it("read as suggested until accepted, and leave every other handoff as it was", () => {
    const plain = handoffSchema.parse(stored);
    expect(plain).not.toHaveProperty("checkIn");
    expect(handoffView(plain)).not.toHaveProperty("checkIn");
    const words = (state: string, accepted: boolean) =>
      handoffView(
        handoffSchema.parse({
          ...stored,
          state,
          checkIn: { on: "2026-12-22", accepted },
        }),
      ).stateWords;
    expect(words("submitted", false)).toBe("Suggested");
    expect(words("failed", false)).toBe("Dropped");
    expect(words("canceled", false)).toBe("Taken back");
    expect(words("working", true)).toBe(HANDOFF_STATE_WORDS.working);
    expect(words("failed", true)).toBe(HANDOFF_STATE_WORDS.failed);
  });
});

describe("a shared note's last day", () => {
  it("is a calendar day, or left out to open until turned off", () => {
    const parse = (more: { endsOn?: string }) =>
      sharedNoteInputSchema.safeParse({ text: "Shipped", ...more });
    expect(parse({}).data).toEqual({ text: "Shipped", links: [] });
    expect(parse({ endsOn: "2026-12-25" }).data?.endsOn).toBe("2026-12-25");
    expect(parse({ endsOn: "2026-02-30" }).success).toBe(false);
    expect(parse({ endsOn: "2026-12-25T00:00:00Z" }).success).toBe(false);
  });
});
