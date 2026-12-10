import { describe, expect, it } from "vitest";
import { calendarDaySchema, JobPaySchema } from "./index";

describe("shared owner contracts", () => {
  it("keeps real calendar dates at the wire boundary", () => {
    expect(calendarDaySchema.safeParse("2024-02-29").success).toBe(true);
    expect(calendarDaySchema.safeParse("2025-02-29").success).toBe(false);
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
