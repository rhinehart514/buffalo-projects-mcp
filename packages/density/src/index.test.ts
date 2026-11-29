import { describe, expect, it } from "vitest";
import { scoreProjectDensity } from "./index";
import type { Project } from "@buffalo/schema";

const baseProject: Project = {
  id: "project-1",
  builderId: "builder-1",
  title: "A real project",
  description: "",
  privacy: "private",
  order: 0,
  createdAt: new Date("2026-08-01T00:00:00Z"),
  lastActiveAt: new Date("2026-08-24T00:00:00Z"),
};

describe("scoreProjectDensity", () => {
  it("flags placeholder content as missing rather than evidence", () => {
    const report = scoreProjectDensity({
      ...baseProject,
      description: "Add a direct summary of what this project does.",
      proofStatements: ["Add one concrete contribution this project demonstrates."],
    });

    expect(report.passes).toBe(false);
    expect(report.gapItems.length).toBeGreaterThan(0);
    expect(report.dimensions.find((item) => item.id === "clarity")?.status).toBe(
      "missing",
    );
  });

  it("returns a passing report for a well-supported project", () => {
    const report = scoreProjectDensity({
      ...baseProject,
      description:
        "A Buffalo tool that helps local builders turn scattered notes into a clear, inspectable project record.",
      projectUrl: "https://example.com/project",
      githubRepoUrl: "https://github.com/example/project",
      category: "software",
      stage: "building",
      currentAsk: "Review the first useful workflow and tell me what to improve next.",
      proofStatements: ["A working public demo was reviewed.", "A first user used the workflow."],
      primarySkills: ["TypeScript", "Product design"],
      milestones: [
        { title: "Shipped the first workflow", date: "2026-08-20" },
        { title: "Reviewed with a builder", date: "2026-08-24" },
      ],
      lastActiveAt: new Date("2026-08-24T00:00:00Z"),
    });

    expect(report.score).toBeGreaterThanOrEqual(report.threshold);
    expect(report.passes).toBe(true);
    expect(report.strengths.length).toBeGreaterThan(0);
  });
});
