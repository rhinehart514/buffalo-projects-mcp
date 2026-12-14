import { describe, expect, it } from "vitest";

import { agentKeyInputSchema, agentScopeSchema } from "./projectRecord";
import {
  TEAM_FORMULA_FIELDS,
  teamColumnInputSchema,
  teamGroupingInputSchema,
  teamKeySchema,
  teamValueInputSchema,
  teamValueSchema,
} from "./team";

describe("the team contract", () => {
  it("adds the team scope beside the old ones, so stored keys still parse", () => {
    expect(agentScopeSchema.options).toEqual([
      "read",
      "record",
      "loops",
      "sources",
      "manage",
      "team",
    ]);
    expect(
      agentKeyInputSchema.parse({ label: "Koda", scopes: ["team"] }).scopes,
    ).toEqual(["team"]);
    // A new key still defaults to read and record; team is asked for.
    expect(agentKeyInputSchema.parse({ label: "Koda" }).scopes).toEqual([
      "read",
      "record",
    ]);
  });

  it("takes a value column or a formula column, nothing else", () => {
    expect(
      teamColumnInputSchema.parse({
        name: "Demo",
        kind: "value",
        valueType: "text",
      }),
    ).toEqual({ name: "Demo", kind: "value", valueType: "text" });
    expect(
      teamColumnInputSchema.safeParse({
        name: "Run",
        kind: "code",
        formula: "1",
      }).success,
    ).toBe(false);
    expect(
      teamColumnInputSchema.safeParse({
        name: "Long",
        kind: "formula",
        formula: "1".repeat(201),
      }).success,
    ).toBe(false);
  });

  it("keys a view by a measure, a column or the name", () => {
    for (const key of ["daysWorked", "column:c1", "name"]) {
      expect(teamKeySchema.safeParse(key).success).toBe(true);
    }
    for (const key of ["salary", "column:../x", "__proto__"]) {
      expect(teamKeySchema.safeParse(key).success).toBe(false);
    }
    expect(teamGroupingInputSchema.parse({ name: "All" })).toEqual({
      name: "All",
      filter: null,
      sort: [],
      groupBy: null,
    });
  });

  it("measures projects, never people", () => {
    for (const field of Object.keys(TEAM_FORMULA_FIELDS)) {
      expect(field).not.toMatch(/person|people|member|builder|who/iu);
    }
  });

  it("keeps who wrote a value, and takes a null to clear one", () => {
    expect(
      teamValueSchema.safeParse({
        teamId: "t1",
        columnId: "c1",
        projectId: "p1",
        value: "Friday",
        by: { kind: "agent", uid: "bo", keyId: "k1", label: "Koda" },
        byUid: "bo",
        at: "2026-12-14T00:00:00.000Z",
      }).success,
    ).toBe(true);
    expect(
      teamValueInputSchema.parse({
        columnId: "c1",
        projectId: "p1",
        value: null,
      }).value,
    ).toBeNull();
    expect(
      teamValueInputSchema.safeParse({
        columnId: "c1",
        projectId: "p1",
        value: { nested: true },
      }).success,
    ).toBe(false);
  });
});
