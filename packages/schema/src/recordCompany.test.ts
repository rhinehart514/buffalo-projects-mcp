import { describe, expect, it } from "vitest";

import type { BriefLine, RecordBrief } from "./projectRecord";
import { companyFactsOf, parseCompanyLine } from "./recordCompany";

const person = { kind: "person", id: "jo" } as const;

function line(
  id: string,
  text: string,
  at: string,
  state: BriefLine["state"] = "kept",
): BriefLine {
  return { id, section: "company", text, by: person, at, state };
}

describe("company facts", () => {
  it("reads each key into what a program rule decides on", () => {
    expect(parseCompanyLine("place: Buffalo-City")).toEqual({
      ok: true,
      key: "place",
      facts: { place: "buffalo-city" },
    });
    expect(parseCompanyLine("founded: 2025-03")).toMatchObject({
      facts: { founded: { year: 2025, month: 3 } },
    });
    expect(parseCompanyLine("founded: 2024")).toMatchObject({
      facts: { founded: { year: 2024, month: null } },
    });
    expect(parseCompanyLine("team_size: 4")).toMatchObject({
      facts: { teamSize: 4 },
    });
    expect(parseCompanyLine("raised: $250,000")).toMatchObject({
      facts: { raised: 250_000 },
    });
    expect(parseCompanyLine("certifications: mwbe, sdvob")).toMatchObject({
      facts: { certifications: ["mwbe", "sdvob"] },
    });
  });

  it("refuses what it can't read, naming the fix", () => {
    expect(parseCompanyLine("we are in Buffalo")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/key: value/u),
    });
    expect(parseCompanyLine("place: buffalo")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/^place takes one of buffalo-city/u),
    });
    expect(parseCompanyLine("founded: 2025-13")).toMatchObject({ ok: false });
    expect(parseCompanyLine("team_size: 0")).toMatchObject({ ok: false });
    expect(parseCompanyLine("certifications: none, mwbe")).toMatchObject({
      ok: false,
    });
  });

  it("counts only kept lines, the newest per key", () => {
    const brief: RecordBrief = {
      version: 3,
      boundaries: {},
      lines: [
        line("a", "team_size: 3", "2026-12-01T00:00:00.000Z"),
        line("b", "team_size: 5", "2026-12-02T00:00:00.000Z"),
        line("c", "place: erie", "2026-12-02T00:00:00.000Z", "proposed"),
        line("d", "not a fact", "2026-12-02T00:00:00.000Z"),
      ],
    };
    const { facts, lines } = companyFactsOf(brief);
    expect(facts).toEqual({ teamSize: 5 });
    expect(lines.map((entry) => entry.line.id)).toEqual(["b"]);
  });
});
