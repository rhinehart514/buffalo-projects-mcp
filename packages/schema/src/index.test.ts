import { describe, expect, it } from "vitest";
import {
  checkKeySchema,
  cohortInterestSchema,
  cohortInterestSubmissionSchema,
  projectCreateInputSchema,
  projectResponseSchema,
  projectSchema,
  projectUpdateInputSchema,
  projectsResponseSchema,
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

  it("defaults project privacy to private and rejects invalid URLs", () => {
    const result = projectSchema.safeParse({
      id: "project-1",
      builderId: "builder-1",
      title: "Private project",
      createdAt: new Date(),
      lastActiveAt: new Date(),
      projectUrl: "not-a-url",
    });

    expect(result.success).toBe(false);
    expect(
      projectSchema.parse({
        id: "project-1",
        builderId: "builder-1",
        title: "Private project",
        createdAt: new Date(),
        lastActiveAt: new Date(),
      }).privacy,
    ).toBe("private");
  });

  it("normalizes legacy fields while omitting server-only credentials", () => {
    const parsed = projectSchema.parse({
      id: "project-1",
      builderId: "builder-1",
      title: "Compatibility project",
      description: null,
      privacy: null,
      stage: null,
      order: null,
      shareToken: "server-only-share-credential",
      builderRole: "Builder",
      applicationAssets: { resumeBullet: "Built the first release." },
      pageConfig: {
        showMetrics: true,
        showActivity: true,
        showCanvas: false,
        featuredMilestoneIds: ["milestone-1"],
      },
      collaborators: [
        {
          builderId: "builder-2",
          role: "developer",
          joinedAt: "2026-08-25T00:00:00.000Z",
          invitedBy: "builder-1",
        },
      ],
      createdAt: "2026-08-25T00:00:00.000Z",
      lastActiveAt: "2026-08-26T00:00:00.000Z",
    });

    expect(parsed).toMatchObject({
      description: "",
      privacy: "private",
      order: 0,
      builderRole: "Builder",
    });
    expect(parsed).not.toHaveProperty("shareToken");
    expect(parsed).not.toHaveProperty("applicationAssets");
    // A stored typed stage is ignored on read.
    expect(parsed).not.toHaveProperty("stage");
    expect(parsed.collaborators?.[0]?.joinedAt).toBeInstanceOf(Date);
  });

  it("uses the same project contract for API responses and writes", () => {
    const project = {
      id: "project-1",
      builderId: "builder-1",
      title: "Contract project",
      createdAt: "2026-08-25T00:00:00.000Z",
      lastActiveAt: "2026-08-26T00:00:00.000Z",
    };

    expect(projectResponseSchema.parse({ project }).project.order).toBe(0);
    expect(
      projectsResponseSchema.parse({ projects: [project] }).projects,
    ).toHaveLength(1);
    // A typed stage is retired: accepted from older clients, then dropped.
    const retired = projectCreateInputSchema.parse({
      title: "Typed stage",
      stage: "funded",
    });
    expect(retired).not.toHaveProperty("stage", "funded");
    expect(retired.stage).toBeUndefined();
    expect(
      projectUpdateInputSchema.safeParse({
        projectUrl: "javascript:alert(1)",
      }).success,
    ).toBe(false);
    expect(
      projectUpdateInputSchema.safeParse({ unknownProjectField: true }).success,
    ).toBe(false);
    expect(
      projectUpdateInputSchema.safeParse({
        applicationAssets: { resumeBullet: "Retired" },
      }).success,
    ).toBe(false);
    expect(
      projectUpdateInputSchema.safeParse({
        evidenceBindings: { instagramHandle: "retired" },
      }).success,
    ).toBe(false);
    // Asks are their own records; a Project update cannot carry one.
    for (const retired of [{ currentAsk: "Need a tester" }, { openRoles: ["designer"] }]) {
      expect(projectUpdateInputSchema.safeParse(retired).success).toBe(false);
      expect(
        projectCreateInputSchema.safeParse({ title: "A", ...retired }).success,
      ).toBe(false);
    }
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
