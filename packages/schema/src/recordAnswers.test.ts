import { describe, expect, expectTypeOf, it } from "vitest";

import {
  handoffsAnswerSchema,
  portfolioAnswerSchema,
  projectAnswerSchema,
  queueCardAnswerSchema,
  type Answer,
} from "./recordAnswers";

describe("the record's answers", () => {
  it("reads an answer an older server sent, with what it left out as null", () => {
    expect(
      handoffsAnswerSchema.parse({ waiting: [{ id: "h1", ask: "Look" }] }),
    ).toMatchObject({
      waiting: [{ id: "h1", ask: "Look", link: null, projectId: null }],
      forYourPerson: [],
      changed: null,
      delivered: [],
    });
    expect(projectAnswerSchema.parse({})).toMatchObject({
      project: null,
      recent: [],
      measures: null,
      added: [],
      photos: [],
    });
  });

  it("keeps what it doesn't name", () => {
    expect(
      portfolioAnswerSchema.parse({
        projects: [{ project: { id: "p1", name: "Pump", line: "Pumps" } }],
      }).projects[0]?.project,
    ).toEqual({ id: "p1", name: "Pump", line: "Pumps" });
  });

  it("refuses a card with a holder it doesn't know", () => {
    expect(
      queueCardAnswerSchema.safeParse({
        key: "k",
        projectId: "p1",
        projectName: "Pump",
        holder: { kind: "robot" },
        fact: "Waiting",
        button: "Open",
        link: "https://example.com",
        act: { kind: "look" },
      }).success,
    ).toBe(false);
  });

  it("types what a route must send without the loose rest", () => {
    type Row = Answer<typeof portfolioAnswerSchema>["projects"][number];
    expectTypeOf<Row["project"]>().toEqualTypeOf<{
      readonly id: string;
      readonly name: string;
    }>();
  });
});
