import { describe, expect, it } from "vitest";
import { renderProjectPreviewHtml } from "./index";
import type { Project } from "@buffalo/schema";

const project: Project = {
  id: "project-1",
  builderId: "builder-1",
  title: "<Signal Lantern>",
  description: "A private project preview.",
  privacy: "private",
  order: 0,
  primarySkills: ["TypeScript"],
  proofStatements: ["A useful result was reviewed."],
  evidence: [
    { type: "demo", source: "https://example.com/demo", caption: "Demo" },
  ],
  createdAt: new Date("2026-08-01"),
  lastActiveAt: new Date("2026-08-25"),
};

describe("renderProjectPreviewHtml", () => {
  it("escapes document values while preserving inspectable links", () => {
    const html = renderProjectPreviewHtml({
      project,
      markdown: "# local markdown",
      generatedAt: new Date("2026-08-25T00:00:00Z"),
    });

    expect(html).toContain("&lt;Signal Lantern&gt;");
    expect(html).not.toContain("<Signal Lantern>");
    expect(html).toContain('href="https://example.com/demo"');
    expect(html).toContain("Generated locally by Buffalo preview on 2026-08-25T00:00:00.000Z.");
  });

  it("renders meaningful empty states instead of dropping sections", () => {
    const html = renderProjectPreviewHtml({
      project: {
        ...project,
        proofStatements: undefined,
        evidence: undefined,
        primarySkills: undefined,
        category: "small-business",
        templateType: undefined,
      },
      markdown: "",
    });

    expect(html).toContain("Add concrete outcomes or proof statements.");
    expect(html).toContain("No evidence attached yet.");
    expect(html).toContain("No milestones logged yet.");
    expect(html).toContain("No skills named yet.");
    expect(html).toContain("small-business");
  });

  it("renders every optional project signal without turning local evidence into a link", () => {
    const html = renderProjectPreviewHtml({
      project: {
        ...project,
        category: "small-business",
        currentAsk: "Review the neighborhood interview guide.",
        description: "",
        evidence: [
          { type: "demo", source: "local-demo.mov", caption: "" },
        ],
        githubRepoUrl: "https://github.com/example/signal-lantern",
        milestones: [
          {
            id: "milestone-1",
            date: "2026-08-20",
            title: "Interview guide drafted",
            note: "Reviewed with two block-club organizers.",
          },
          {
            id: "milestone-2",
            date: "2026-08-24",
            title: "First interview recorded",
          },
        ],
        metricLabel: "Interviews",
        metricValue: "12",
        primarySkills: ["TypeScript", "", "Facilitation"],
        projectUrl: "https://example.com/signal-lantern",
        templateType: "business-case",
      },
      markdown: "# Signal Lantern",
      generatedAt: new Date("2026-08-25T12:00:00Z"),
    });

    expect(html).toContain("business case");
    expect(html).toContain("No summary written yet.");
    expect(html).toContain("Review the neighborhood interview guide.");
    expect(html).toContain("Interviews");
    expect(html).toContain("12");
    expect(html).toContain("Reviewed with two block-club organizers.");
    expect(html).toContain("local-demo.mov");
    expect(html).not.toContain('href="local-demo.mov"');
    expect(html).toContain(
      'href="https://github.com/example/signal-lantern"',
    );
    expect(html).toContain('href="https://example.com/signal-lantern"');
  });

  it("escapes ampersands and quotes in the document title", () => {
    const html = renderProjectPreviewHtml({
      project: { ...project, title: 'Make & Share "Buffalo"' },
      markdown: "",
      generatedAt: new Date("2026-08-25T12:00:00Z"),
    });

    expect(html).toContain(
      "<title>Make &amp; Share &quot;Buffalo&quot; - Buffalo Preview</title>",
    );
  });
});
