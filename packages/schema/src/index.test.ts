import { describe, expect, it } from "vitest";
import {
  checkKeySchema,
  cohortInterestSchema,
  cohortInterestSubmissionSchema,
  storedCheckSchema,
  workEntrySourceSchema,
} from "./index";

describe("shared schemas", () => {
  it("normalizes an interest submission while requiring explicit consent", () => {
    const parsed = cohortInterestSubmissionSchema.parse({
      email: "  PERSON@Example.COM ",
      communicationConsent: true,
      exploration: "I want to learn how to ship a small tool.",
    });

    expect(parsed.email).toBe("person@example.com");
    expect(() =>
      cohortInterestSubmissionSchema.parse({
        email: "person@example.com",
        communicationConsent: false,
      }),
    ).toThrow();
  });

  it("names every provenance a WorkEntry write can carry", () => {
    expect(workEntrySourceSchema.safeParse("manual").success).toBe(true);
    expect(workEntrySourceSchema.safeParse("raw_event").success).toBe(false);
  });

  it("strips contact fields from unsubscribed rows", () => {
    const parsed = cohortInterestSchema.parse({
      id: "interest-1",
      source: "open_cohorts_landing",
      status: "unsubscribed",
      email: "person@example.com",
      unsubscribedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    expect(parsed).not.toHaveProperty("email");
  });

  it("accepts pending interest without treating requested consent as active", () => {
    const parsed = cohortInterestSchema.parse({
      id: "interest-1",
      source: "open_cohorts_landing",
      status: "pending",
      email: "person@example.com",
      communicationConsentRequested: true,
      communicationConsentRequestedAt: new Date(),
      unsubscribedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    expect(parsed.status).toBe("pending");
    expect(parsed).not.toHaveProperty("communicationConsent");
    expect(parsed).not.toHaveProperty("communicationConsentAt");
  });
});

describe("checks from any skill", () => {
  const check = {
    repo: "me/app",
    analysis: "search",
    verdict: "81",
    tone: "yes" as const,
    runAt: "2026-11-12T06:00:00.000Z",
    measure: { value: 81 },
  };

  it("accepts a skill's own key and refuses keys that can't be a column", () => {
    const parsed = storedCheckSchema.parse(check);
    expect(parsed.measure).toEqual({ value: 81, unit: "", better: "higher" });
    expect(parsed.history).toEqual([]);
    expect(checkKeySchema.safeParse("a11y").success).toBe(true);
    expect(checkKeySchema.safeParse("Search Score").success).toBe(false);
  });
});
