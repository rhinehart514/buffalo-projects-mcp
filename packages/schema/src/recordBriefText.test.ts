import { describe, expect, it } from "vitest";

import { recordBriefSchema, type RecordBrief } from "./projectRecord";
import { boundaryRows, briefMarkdown } from "./recordBriefText";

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
  boundaries: { money: "ask" },
});

describe("the brief in words", () => {
  it("reads this stage's sections first, then other kept ones, with the rules and what's left", () => {
    const markdown = briefMarkdown({
      name: "Koda",
      line: "Reminders for families",
      status: "active",
      stage: "building",
      brief,
      nextStage: {
        to: "live",
        items: [
          { label: "A public URL", done: false, who: "you" },
          { label: "A first deploy", done: true, who: "agents" },
        ],
      },
    });

    expect(markdown).toContain("Brief v3 · Building");
    expect(markdown.indexOf("## What we're making")).toBeLessThan(
      markdown.indexOf("## Price"),
    );
    expect(markdown).toContain("- A dose reminder app");
    // A proposed line is never a rule.
    expect(markdown).not.toContain("An agent's guess");
    expect(markdown).toContain(
      "## In scope\n- (not written yet: propose a line, don't assume)",
    );
    expect(markdown).toContain("- Money: Ask first.");
    expect(markdown).toContain(
      "## To Live\n- A public URL (a person writes this)",
    );
    expect(markdown).not.toContain("A first deploy");
    expect(markdown).toContain("x-buffalo-brief: 3");
  });

  it("lets nothing be touched on a paused project, whatever the owner chose", () => {
    const rows = boundaryRows("live", "paused", brief);

    expect(rows.every((row) => row.setting === "never")).toBe(true);
    expect(rows.some((row) => row.chosen)).toBe(false);
    const markdown = briefMarkdown({
      name: "Koda",
      line: "",
      status: "paused",
      stage: "live",
      brief,
      nextStage: { to: "used", items: [] },
    });
    expect(markdown).toContain("Brief v3 · Live · paused");
    expect(markdown).toContain("## Why it's paused");
    expect(markdown).toContain("## To Used\n- Nothing left");
  });

  it("marks the surfaces an owner chose against the stage's defaults", () => {
    const money = boundaryRows("idea", "active", brief).find(
      (row) => row.surface === "money",
    );

    expect(money).toEqual({
      surface: "money",
      setting: "ask",
      stageDefault: "never",
      chosen: true,
    });
    expect(
      boundaryRows("paid", "active", brief).find(
        (row) => row.surface === "repo",
      ),
    ).toMatchObject({ setting: "undo", chosen: false });
  });
});
