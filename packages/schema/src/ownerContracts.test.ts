import { describe, expect, it } from "vitest";
import {
  calendarDaySchema,
  decideAgentTaskSchema,
  manualWorkEntryRequestSchema,
  modelChangeSchema,
  projectModelChangeSchema,
  JobPaySchema,
} from "./index";

const project = { ownerId: "owner", projectId: "project" };

describe("shared owner contracts", () => {
  it("keeps real calendar dates and hosted observation timestamps at the wire boundary", () => {
    expect(calendarDaySchema.safeParse("2024-02-29").success).toBe(true);
    expect(calendarDaySchema.safeParse("2025-02-29").success).toBe(false);
    const change = {
      kind: "observeGoal",
      goalId: "goal",
      value: 2,
      observedAt: "2026-11-05T12:00:00.000Z",
    };
    expect(modelChangeSchema.parse(change)).toMatchObject({
      observedBy: "owner",
    });
    expect(projectModelChangeSchema.safeParse(change).success).toBe(false);
  });

  it("requires an inspectable artifact when an agent returns work", () => {
    const returned = {
      project,
      taskId: "task",
      expectedRevision: 1,
      decision: "returned",
    };
    expect(decideAgentTaskSchema.safeParse(returned).success).toBe(false);
    expect(
      decideAgentTaskSchema.safeParse({
        ...returned,
        artifactUrl: "https://user:secret@example.com/result",
      }).success,
    ).toBe(false);
    expect(
      decideAgentTaskSchema.safeParse({
        ...returned,
        artifactUrl: "https://example.com/result",
      }).success,
    ).toBe(true);
  });

  it("keeps manual WorkEntry requests strict without deciding visibility or attribution", () => {
    expect(
      manualWorkEntryRequestSchema.parse({
        title: " Shipped a release ",
        annotation: "Evidence",
      }),
    ).toEqual({ title: "Shipped a release", annotation: "Evidence" });
    expect(
      manualWorkEntryRequestSchema.safeParse({
        title: "Release",
        builderId: "someone-else",
      }).success,
    ).toBe(false);
  });

  it("rejects pay ranges without a value or with reversed bounds", () => {
    const pay = { min: 20, max: 30, period: "hour", currency: "USD" };
    expect(JobPaySchema.safeParse(pay).success).toBe(true);
    expect(
      JobPaySchema.safeParse({ ...pay, min: null, max: null }).success,
    ).toBe(false);
    expect(JobPaySchema.safeParse({ ...pay, min: 40 }).success).toBe(false);
  });
});
