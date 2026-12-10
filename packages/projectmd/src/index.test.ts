import { describe, expect, it } from "vitest";
import {
  examplesForTemplate,
  localDateString,
  projectFromMarkdown,
  projectToMarkdown,
} from "./index";

describe("project markdown contract", () => {
  it("formats local calendar dates without locale-dependent output", () => {
    expect(localDateString(new Date(2026, 0, 7))).toBe("2026-01-07");
  });

  it("round-trips meaningful evidence and milestones without leaking identity", () => {
    const markdown = [
      "# Signal Lantern",
      "",
      "## Summary",
      "A clear local tool.",
      "",
      "## Evidence",
      "- https://github.com/example/signal-lantern - Source",
      "",
      "## Milestones",
      "- 2026-08-20 - Started.",
      "- 2026-08-25 - First useful run: Reviewed locally",
      "",
    ].join("\n");
    const project = projectFromMarkdown(markdown, {
      now: new Date("2026-08-25"),
    });
    const rendered = projectToMarkdown(project);

    expect(project.privacy).toBe("private");
    expect(project.githubRepoUrl).toBe(
      "https://github.com/example/signal-lantern",
    );
    expect(project.milestones).toHaveLength(2);
    expect(rendered).toContain("https://github.com/example/signal-lantern");
    expect(rendered).not.toContain("builderId");
  });

  it("serves the examples for a template", () => {
    const examples = examplesForTemplate("business-case");
    expect(examples.length).toBeGreaterThan(0);
    expect(examples.every((example) => example.templateType === "business-case")).toBe(true);
  });

  it("parses metadata, inline Markdown, evidence kinds, timelines, and skill tables", () => {
    const markdown = [
      "# Ignored heading",
      "",
      "## Project",
      "**Neighborhood Signals** — working notes",
      "",
      "## Summary",
      "A [public archive](https://example.com) for neighborhood organizers.",
      "",
      "## What this shows",
      "* Interviews were indexed.",
      "",
      "## Evidence",
      "- Repository: https://github.com/example/archive",
      "- Walkthrough: https://loom.com/share/demo",
      "- https://example.com/archive.pdf",
      "- https://example.com/map.png",
      "- local-notes.txt",
      "- Add a demo, repo, screenshot, doc, or metric.",
      "",
      "## Timeline",
      "- 2026-08-24 - Archive launched",
      "- Interview guide reviewed",
      "",
      "## Skills backed by evidence",
      "| Skill | Evidence |",
      "| --- | --- |",
      "| Research | Twelve interviews |",
      "",
      "## Current ask",
      "Connect us with one block-club historian.",
      "",
      "<!-- buffalo",
      "template: business-case",
      "category: community",
      "buffalo -->",
    ].join("\n");

    const parsed = projectFromMarkdown(markdown, {
      id: "project-1",
      builderId: "builder-1",
      now: new Date("2026-08-25T00:00:00Z"),
    });

    expect(parsed).toMatchObject({
      id: "project-1",
      builderId: "builder-1",
      title: "Neighborhood Signals",
      templateType: "business-case",
      category: "community",
    });
    // An ask is not a field of the Project.
    expect(parsed).not.toHaveProperty("currentAsk");
    expect(parsed.evidence?.map((item) => item.type)).toEqual([
      "repo",
      "loom",
      "pdf",
      "screenshot",
      "file",
    ]);
    // Stage is read from Grid evidence; project.md never carries one.
    expect(parsed).not.toHaveProperty("stage");
    expect(parsed.milestones).toEqual([
      expect.objectContaining({
        date: "2026-08-24",
        title: "Archive launched",
      }),
      expect.objectContaining({ date: "", title: "Interview guide reviewed" }),
    ]);
    expect(parsed.skillEvidence).toEqual([
      { skill: "Research", evidence: "Twelve interviews", source: "manual" },
    ]);
    expect(parsed.primarySkills).toContain("Research");
  });

  it.each([
    ["The research method was documented.", "research"],
    ["A financial market case was tested.", "business"],
    ["A Figma prototype was built.", "design"],
    ["Community volunteers organized the event.", "community"],
    ["An AI workflow used an agent prompt.", "ai-workflow"],
    ["The React app was deployed.", "software"],
  ])("infers %s as category %s and no stage", (summary, category) => {
    const parsed = projectFromMarkdown(
      `# Field note\n\n## Summary\n${summary}`,
    );

    expect(parsed.category).toBe(category);
    expect(parsed).not.toHaveProperty("stage");
  });

  it("renders validated, deduplicated evidence and every optional project section", () => {
    const parsed = projectFromMarkdown(
      "# Signal Lantern\n\n## Summary\nA local project.",
      { now: new Date("2026-08-25T00:00:00Z") },
    );
    const markdown = projectToMarkdown(
      {
        ...parsed,
        evidenceBindings: {
          customUrls: [
            "https://example.com/source",
            "https://example.com/source",
            "not a URL",
          ],
        },
        githubRepoUrl: "https://github.com/example/archive",
        milestones: [
          {
            id: "milestone-1",
            date: "2026-08-24",
            title: "First review",
            note: "Two organizers attended",
          },
          {
            id: "milestone-2",
            date: "2026-08-25",
            title: "Second review",
          },
        ],
        projectUrl: "https://example.com/archive",
        proofStatements: ["The archive is searchable."],
        skillEvidence: [
          {
            skill: "Research",
            evidence: "Twelve interviews",
            source: "manual",
          },
        ],
      },
      "https://buffaloprojects.com/b/jacob/archive",
    );

    expect(markdown).toContain(
      "Repository: https://github.com/example/archive",
    );
    expect(markdown).toContain("Supporting source: https://example.com/source");
    expect(markdown.match(/https:\/\/example\.com\/source/g)).toHaveLength(1);
    expect(markdown).not.toContain("not a URL");
    expect(markdown).toContain(
      "2026-08-24 - First review: Two organizers attended",
    );
    expect(markdown).toContain("2026-08-25 - Second review");
    expect(markdown).toContain("Research: Twelve interviews");
  });

  it("round-trips skill order exactly and preserves evidence source", () => {
    const project = projectFromMarkdown(
      "# Signal Lantern\n\n## Summary\nA local project.",
      { now: new Date("2026-08-25T00:00:00Z") },
    );
    const first = projectToMarkdown({
      ...project,
      primarySkills: ["React", "Research"],
      skillEvidence: [
        {
          skill: "Research",
          evidence: "Twelve interviews",
          source: "github",
        },
      ],
    });
    const parsed = projectFromMarkdown(first, {
      now: new Date("2026-08-25T00:00:00Z"),
    });
    const second = projectToMarkdown(parsed);

    expect(second).toBe(first);
    expect(parsed.primarySkills).toEqual(["React", "Research"]);
    expect(parsed.skillEvidence).toEqual([
      {
        skill: "Research",
        evidence: "Twelve interviews",
        source: "github",
      },
    ]);
  });

  it("never renders an ask a project.md carries", () => {
    const markdown = [
      "# Hamlin Park mural",
      "",
      "## Summary",
      "A mural on the rec center wall.",
      "",
      "## Asks",
      "### Need: A second pair of hands on the wall",
      "I need two people on Saturdays in April.",
    ].join("\n");

    expect(projectToMarkdown(projectFromMarkdown(markdown))).not.toContain(
      "second pair of hands",
    );
  });
});
