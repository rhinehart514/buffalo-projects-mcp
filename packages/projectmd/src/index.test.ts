import { describe, expect, it } from "vitest";
import {
  appendEvidenceMarkdown,
  appendMilestoneMarkdown,
  blankMarkdownFromExample,
  createProjectMarkdownTemplate,
  examplesForTemplate,
  findProjectExample,
  localDateString,
  projectAsksFromMarkdown,
  projectFromMarkdown,
  projectMdFileName,
  projectMarkdownLineHint,
  projectToMarkdown,
} from "./index";

describe("project markdown contract", () => {
  it("formats local calendar dates without locale-dependent output", () => {
    expect(localDateString(new Date(2026, 0, 7))).toBe("2026-01-07");
  });

  it("creates a template that parses into a private local project", () => {
    const markdown = createProjectMarkdownTemplate({
      templateType: "engineering",
      title: "Signal Lantern",
      today: "2026-08-25",
    });
    const project = projectFromMarkdown(markdown, {
      id: "signal-lantern",
      builderId: "local-builder",
      now: new Date("2026-08-25T00:00:00Z"),
    });

    expect(project.title).toBe("Signal Lantern");
    expect(project.templateType).toBe("engineering");
    expect(project.privacy).toBe("private");
    expect(project.milestones?.[0]?.date).toBe("2026-08-25");
  });

  it("round-trips meaningful evidence and milestones without leaking identity", () => {
    const markdown = appendMilestoneMarkdown(
      appendEvidenceMarkdown(
        "# Signal Lantern\n\n## Summary\nA clear local tool.\n\n## Evidence\n- Add a demo, repo, screenshot, doc, or metric.\n\n## Milestones\n- 2026-08-20 - Started.\n",
        {
          source: "https://github.com/example/signal-lantern",
          caption: "Source",
        },
      ),
      {
        title: "First useful run",
        date: "2026-08-25",
        note: "Reviewed locally",
      },
    );
    const project = projectFromMarkdown(markdown, {
      now: new Date("2026-08-25"),
    });
    const rendered = projectToMarkdown(project);

    expect(project.githubRepoUrl).toBe(
      "https://github.com/example/signal-lantern",
    );
    expect(markdown).toContain(
      "- 2026-08-25 - First useful run: Reviewed locally",
    );
    expect(rendered).toContain("https://github.com/example/signal-lantern");
    expect(rendered).not.toContain("builderId");
  });

  it("uses stable safe filenames", () => {
    expect(
      projectMdFileName({ id: "one", slug: "Signal Lantern", title: "Other" }),
    ).toBe("signal-lantern.project.md");
    expect(projectMdFileName({ id: "fallback-id", slug: "", title: "" })).toBe(
      "fallback-id.project.md",
    );
    expect(projectMdFileName({ id: "", slug: "", title: "" })).toBe(
      "project-page.project.md",
    );
  });

  it("finds examples and produces a blank record without copying example proof", () => {
    const examples = examplesForTemplate("business-case");
    const example = examples[0];

    expect(example).toBeDefined();
    if (!example) {
      throw new Error("Expected a business-case example fixture.");
    }
    expect(findProjectExample(example.id)).toEqual(example);
    expect(findProjectExample("missing-example")).toBeUndefined();

    const blank = blankMarkdownFromExample(example, "2026-08-25");
    expect(blank).toContain(`template: ${example.templateType}`);
    expect(blank).toContain("2026-08-25 - Created project record.");
    expect(blank).not.toContain(example.summary);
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
    // An ask is not a field of the Project; it is read apart, as a draft.
    expect(parsed).not.toHaveProperty("currentAsk");
    expect(projectAsksFromMarkdown(markdown)).toEqual([
      {
        kind: "need",
        title: "Connect us with one block-club historian.",
        text: "Connect us with one block-club historian.",
        reach: null,
      },
    ]);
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

  it("returns useful line hints and appends into missing or populated sections", () => {
    const markdown = [
      "# Field note",
      "",
      "## Summary",
      "A summary.",
      "",
      "## Timeline",
      "- Existing update",
    ].join("\n");

    expect(projectMarkdownLineHint(markdown, "clarity")).toBe(3);
    expect(projectMarkdownLineHint(markdown, "recency")).toBe(6);
    expect(projectMarkdownLineHint("No headings", "evidence")).toBe(1);

    const withEvidence = appendEvidenceMarkdown(markdown, {
      source: "artifact.pdf",
      caption: "Interview notes",
      milestoneId: "milestone-1",
    });
    expect(withEvidence).toContain("## Evidence");
    expect(withEvidence).toContain(
      "artifact.pdf - Interview notes - milestone: milestone-1",
    );

    const withMilestone = appendMilestoneMarkdown(markdown, {
      date: "2026-08-25",
      title: "Second update",
    });
    expect(withMilestone).toContain("- Existing update");
    expect(withMilestone).toContain("- 2026-08-25 - Second update");
  });

  it("reads each titled ask in the owner's words, with who it hopes to reach", () => {
    const markdown = [
      "# Hamlin Park mural",
      "",
      "## Summary",
      "A mural on the rec center wall.",
      "",
      "## Asks",
      "### Need: A second pair of hands on the wall",
      "I need two people on Saturdays in April.",
      "Reach: Painters who live near Hamlin Park",
      "",
      "### Offer: Studio hours",
      "Tuesday nights, free.",
      "",
      "### Need: Add what you need",
      "",
      "## Evidence",
      "- https://example.com/wall",
    ].join("\n");

    expect(projectAsksFromMarkdown(markdown)).toEqual([
      {
        kind: "need",
        title: "A second pair of hands on the wall",
        text: "I need two people on Saturdays in April.",
        reach: "Painters who live near Hamlin Park",
      },
      { kind: "offer", title: "Studio hours", text: "Tuesday nights, free.", reach: null },
    ]);
    expect(projectToMarkdown(projectFromMarkdown(markdown))).not.toContain(
      "second pair of hands",
    );
  });

  it("drops an older file's placeholder ask and a template carries none", () => {
    expect(
      projectAsksFromMarkdown(
        "# A\n\n## Current ask\nAdd the next action you want from a reviewer.\n",
      ),
    ).toEqual([]);
    expect(projectAsksFromMarkdown(createProjectMarkdownTemplate())).toEqual(
      [],
    );
  });
});
