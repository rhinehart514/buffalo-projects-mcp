import { describe, expect, it } from "vitest";

import { densityRubric, draftProject, suggestEvidence } from "./projectIntake";

describe("the reviewer rubric", () => {
  it("names each dimension with its points and a fix", () => {
    expect(densityRubric.map((check) => check.id)).toEqual([
      "clarity",
      "evidence",
      "outcomes",
      "skills",
      "specificity",
      "recency",
      "recency",
    ]);
    expect(densityRubric.reduce((sum, check) => sum + check.points, 0)).toBe(100);
  });
});

describe("local project intelligence", () => {
  const now = new Date("2026-08-25T14:30:00.000Z");

  it("drafts a private project with typed evidence and stable intake details", () => {
    const result = draftProject({
      builderId: "builder-1",
      description:
        "Build a neighborhood archive. https://github.com/example/archive https://example.com/walkthrough.pdf",
      context: "Demo https://example.com/screenshot.png",
      now,
    });

    expect(result.project).toMatchObject({
      id: "build-a-neighborhood-archive",
      builderId: "builder-1",
      privacy: "private",
      title: "Build a neighborhood archive",
    });
    expect(result.project.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "repo" }),
        expect.objectContaining({ type: "pdf" }),
        expect.objectContaining({ type: "screenshot" }),
      ]),
    );
    expect(result.project.milestones?.[0]?.date).toBe("2026-08-25");
    expect(result.markdown).toContain("Build a neighborhood archive");
    expect(result.prompts.length).toBeGreaterThan(0);
  });

  it("uses context and safe defaults when intake text is empty", () => {
    const fromContext = draftProject({
      description: "   ",
      context: "A small public workshop! More detail follows.",
      now,
    });
    const empty = draftProject({ description: "", now });

    expect(fromContext.project.title).toBe("A small public workshop");
    expect(fromContext.project.description).toBe(
      "Add a direct summary of what this project does.",
    );
    expect(empty.project.id).toBe("untitled-project");
    expect(empty.project.title).toBe("Untitled project");
  });

  it("suggests only new inspectable evidence and work implied by context", () => {
    const draft = draftProject({
      description: "Archive field recordings",
      now,
    });
    const suggestions = suggestEvidence({
      project: { ...draft.project, evidence: [], milestones: [] },
      context:
        "Shipped the repository and walkthrough at https://github.com/example/archive https://loom.com/share/demo https://example.com/photo.jpg",
    });

    expect(suggestions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "repo", confidence: 0.86 }),
        expect.objectContaining({ type: "loom", confidence: 0.86 }),
        expect.objectContaining({ type: "screenshot", confidence: 0.68 }),
        expect.objectContaining({
          type: "metric",
          source: "work-session milestone",
        }),
      ]),
    );

    const existingSource = suggestions[0]?.source;
    expect(existingSource).toBeDefined();
    expect(
      suggestEvidence({
        project: {
          ...draft.project,
          githubRepoUrl: existingSource,
          evidence: [],
        },
        context: existingSource,
      }),
    ).toEqual([]);
    expect(() => suggestEvidence({})).toThrow(
      "Expected either project or markdown input.",
    );
  });
});
