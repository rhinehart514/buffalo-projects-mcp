import { describe, expect, it } from "vitest";
import { JobPaySchema } from "./index";

describe("shared owner contracts", () => {
  it("rejects pay ranges without a value or with reversed bounds", () => {
    const pay = { min: 20, max: 30, period: "hour", currency: "USD" };
    expect(JobPaySchema.safeParse(pay).success).toBe(true);
    expect(
      JobPaySchema.safeParse({ ...pay, min: null, max: null }).success,
    ).toBe(false);
    expect(JobPaySchema.safeParse({ ...pay, min: 40 }).success).toBe(false);
  });
});
