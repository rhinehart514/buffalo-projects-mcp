import { describe, expect, it } from "vitest";

import { recordRoutes } from "./routes";

describe("record routes", () => {
  it("encodes every id and value, and leaves out what wasn't given", () => {
    expect(recordRoutes.projects()).toBe("/api/projects");
    expect(recordRoutes.projects({ teamId: "t1" })).toBe(
      "/api/projects?teamId=t1",
    );
    expect(recordRoutes.project("p 1/x")).toBe("/api/projects/p%201%2Fx");
    expect(
      recordRoutes.lookup({ kind: "repo", ref: "git@github.com:ada/koda.git" }),
    ).toBe(
      "/api/projects/lookup?kind=repo&ref=git%40github.com%3Aada%2Fkoda.git",
    );
    expect(recordRoutes.brief("p1", { format: "md" })).toBe(
      "/api/projects/p1/brief?format=md",
    );
    expect(recordRoutes.changes("p1", { since: undefined })).toBe(
      "/api/projects/p1/changes",
    );
  });

  it("names each part of a project, a team and a person's own reads", () => {
    const paths = [
      recordRoutes.plan(),
      recordRoutes.events("p1"),
      recordRoutes.events("p1", { limit: 200 }),
      recordRoutes.sources("p1"),
      recordRoutes.connections("p1"),
      recordRoutes.agentHelp("p1"),
      recordRoutes.sharedNotes("p1", { token: "a" }),
      recordRoutes.orderPage("p1"),
      recordRoutes.scout("p1"),
      recordRoutes.funding("p1", { program: "x" }),
      recordRoutes.projectHandoffs("p1", { state: "all" }),
      recordRoutes.projectHandoff("p1", "h1"),
      recordRoutes.handoffRules("p1"),
      recordRoutes.handoffs({ since: "2026-12-01T00:00:00Z" }),
      recordRoutes.handoff("h1"),
      recordRoutes.teams(),
      recordRoutes.newTeamAsks(),
      recordRoutes.team("t1", { grouping: "g" }),
      recordRoutes.teamChanges("t1"),
      recordRoutes.teamAsks("t1"),
      recordRoutes.teamValues("t1"),
      recordRoutes.agents(),
      recordRoutes.person(),
      recordRoutes.roles(),
      recordRoutes.week(),
      recordRoutes.week({ cursor: "c1" }),
      recordRoutes.queue(),
      recordRoutes.cliKeyExchange(),
    ];
    expect(paths).toEqual([
      "/api/projects/plan",
      "/api/projects/p1/events",
      "/api/projects/p1/events?limit=200",
      "/api/projects/p1/sources",
      "/api/projects/p1/connections",
      "/api/projects/p1/agent-help",
      "/api/projects/p1/shared-notes?token=a",
      "/api/projects/p1/order-page",
      "/api/projects/p1/scout",
      "/api/projects/p1/funding?program=x",
      "/api/projects/p1/handoffs?state=all",
      "/api/projects/p1/handoffs/h1",
      "/api/projects/p1/handoff-rules",
      "/api/handoffs?since=2026-12-01T00%3A00%3A00Z",
      "/api/handoffs/h1",
      "/api/teams",
      "/api/teams/asks",
      "/api/teams/t1?grouping=g",
      "/api/teams/t1/changes",
      "/api/teams/t1/asks",
      "/api/teams/t1/values",
      "/api/agents",
      "/api/agents/person",
      "/api/agents/roles",
      "/api/week",
      "/api/week?cursor=c1",
      "/api/queue",
      "/api/builder/api-key/exchange",
    ]);
  });
});
