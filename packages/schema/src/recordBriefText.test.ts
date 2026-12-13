import { describe, expect, it } from "vitest";

import { recordBriefSchema, type RecordBrief } from "./projectRecord";
import { briefMarkdown } from "./recordBriefText";

const brief: RecordBrief = recordBriefSchema.parse({
  version: 3,
  lines: [
    {
      id: "l1",
      section: "making",
      text: "A dose reminder app",
      by: { kind: "person", id: "maya" },
      at: "2026-12-01T00:00:00.000Z",
      state: "kept",
    },
    {
      id: "l2",
      section: "price",
      text: "$9 a month",
      by: { kind: "person", id: "maya" },
      at: "2026-12-01T00:00:00.000Z",
      state: "kept",
    },
    {
      id: "l3",
      section: "scope",
      text: "An agent's guess",
      by: { kind: "person", id: "maya" },
      at: "2026-12-01T00:00:00.000Z",
      state: "proposed",
    },
  ],
  // An owner's setting from before 12/12, still stored.
  boundaries: { money: "ask" },
});

describe("the brief in words", () => {
  it("reads this stage's sections first, then other kept ones, and what's left", () => {
    const markdown = briefMarkdown({
      name: "Koda",
      line: "Reminders for families",
      status: "active",
      stage: "building",
      brief,
      nextStage: {
        to: "live",
        items: [
          { label: "A site linked", done: false },
          { label: "A first deploy", done: true },
        ],
      },
    });

    expect(markdown).toContain("Stage: Building");
    expect(markdown.indexOf("## What we're making")).toBeLessThan(
      markdown.indexOf("## Price"),
    );
    expect(markdown).toContain("- A dose reminder app");
    // A stored proposed line is never read.
    expect(markdown).not.toContain("An agent's guess");
    expect(markdown).toContain(
      "## In scope\n- (not written yet: don't assume)",
    );
    expect(markdown).toContain("## To Live\n- A site linked");
    expect(markdown).not.toContain("A first deploy");
  });

  it("says nothing about boundaries, versions or headers, whatever is stored", () => {
    const markdown = briefMarkdown({
      name: "Koda",
      line: "",
      status: "paused",
      stage: "live",
      brief,
      nextStage: { to: "used", items: [] },
    });
    expect(markdown).toContain("Stage: Live · paused");
    expect(markdown).toContain("## Why it's paused");
    expect(markdown).toContain("## To Used\n- Nothing left");
    for (const gone of [
      "What you may touch",
      "Ask first",
      "x-buffalo-brief",
      "Brief v",
      "propose",
    ]) {
      expect(markdown).not.toContain(gone);
    }
  });
});
