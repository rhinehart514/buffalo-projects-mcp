import { describe, expect, it } from "vitest";

import {
  approvals,
  names,
  outsideTeam,
  pickable,
  readOnboard,
  readStart,
  rereadArgs,
  startBatches,
  type Candidate,
} from "./onboard-view";

const candidate = (over: Partial<Candidate>): Candidate => ({
  clientId: "c1",
  name: "Tidepool",
  line: "Tide charts for Lake Erie anglers",
  repo: "maya/tidepool",
  site: null,
  pushedAt: "2026-12-14T00:00:00.000Z",
  status: "new",
  projectId: null,
  note: null,
  ...over,
});

const onboard = {
  candidates: [
    candidate({}),
    candidate({ clientId: "c2", name: "Rink", repo: "maya/rink", site: "https://rink.dev", line: null }),
    candidate({ clientId: "c3", name: "Old", status: "yours", projectId: "p3" }),
    candidate({ clientId: "c4", name: "Fork", status: "taken", note: "On someone else's project" }),
    candidate({ clientId: "c5", name: "Bad", status: "invalid", note: "Not a repo" }),
  ],
  projects: [
    { id: "p3", name: "Old", team: null },
    { id: "p9", name: "Teamed", team: { id: "t1", name: "Crew" } },
  ],
  teams: [],
  wants: [],
  steps: [{ id: "projects", done: false, says: "Pick which to bring in.", call: null }],
  next: "Ask which to bring in.",
};

describe("bringing projects in", () => {
  it("reads buffalo.onboard and nothing else", () => {
    expect(readOnboard(JSON.stringify(onboard))?.candidates).toHaveLength(5);
    expect(readOnboard(JSON.stringify({ teams: [] }))).toBeNull();
    expect(readOnboard(JSON.stringify({ projects: [] }))).toBeNull();
    expect(readOnboard("not json")).toBeNull();
  });

  it("lets the person pick only repos nobody has yet", () => {
    const data = readOnboard(JSON.stringify(onboard))!;
    expect(data.candidates.filter(pickable).map((c) => c.clientId)).toEqual(["c1", "c2"]);
  });

  it("starts only what was picked, in the agent's order, without empty fields", () => {
    const data = readOnboard(JSON.stringify(onboard))!;
    expect(startBatches(data.candidates, new Set())).toEqual([]);
    // A yours or taken id in the pick is never sent.
    expect(startBatches(data.candidates, new Set(["c2", "c1", "c3", "c4"]))).toEqual([
      [
        {
          clientId: "c1",
          name: "Tidepool",
          line: "Tide charts for Lake Erie anglers",
          repo: "maya/tidepool",
        },
        { clientId: "c2", name: "Rink", repo: "maya/rink", site: "https://rink.dev" },
      ],
    ]);
  });

  it("sends ten to a call", () => {
    const many = Array.from({ length: 23 }, (_, i) => candidate({ clientId: `c${i}` }));
    const batches = startBatches(many, new Set(many.map((c) => c.clientId)));
    expect(batches.map((batch) => batch.length)).toEqual([10, 10, 3]);
  });

  it("reads each start as started, already yours or its error, and what's left", () => {
    const read = readStart(
      JSON.stringify({
        results: [
          { clientId: "c1", projectId: "p1", name: "Tidepool", line: "", started: true, sources: [] },
          { clientId: "c2", projectId: "p2", name: "Rink", line: "", started: false, sources: [] },
          { clientId: "c5", error: "That repo is on someone else's project." },
        ],
        remaining: ["c6"],
        next: "Call again with the rest.",
      }),
    )!;
    expect(read.outcomes.get("c1")).toMatchObject({ ok: true, said: "Started", projectId: "p1" });
    expect(read.outcomes.get("c2")).toMatchObject({ ok: true, said: "Already yours" });
    expect(read.outcomes.get("c5")).toEqual({
      ok: false,
      said: "That repo is on someone else's project.",
    });
    expect(read.remaining).toEqual(["c6"]);
  });

  it("offers own projects outside a team, including ones just started", () => {
    const data = readOnboard(JSON.stringify(onboard))!;
    const outcomes = new Map([
      ["c1", { ok: true, said: "Started", projectId: "p1", name: "Tidepool" }],
      ["c5", { ok: false, said: "No" }],
    ]);
    expect(outsideTeam(data, outcomes).map((p) => p.name)).toEqual(["Old", "Tidepool"]);
  });

  it("reads buffalo.onboard again with the same candidates", () => {
    const data = readOnboard(JSON.stringify(onboard))!;
    const args = rereadArgs(data);
    expect(args.candidates).toHaveLength(5);
    expect(args.candidates?.[1]).toEqual({
      clientId: "c2",
      name: "Rink",
      repo: "maya/rink",
      site: "https://rink.dev",
      pushedAt: "2026-12-14T00:00:00.000Z",
    });
    expect(rereadArgs({ ...data, candidates: [] })).toEqual({});
  });

  it("gives one approval link per page", () => {
    const nameOf = (id: string) => ({ p1: "Tidepool", p2: "Rink" })[id] ?? id;
    const one = "https://buffaloprojects.com/teams/t1/asks";
    expect(
      approvals(
        [
          { projectId: "p1", status: "asked", link: one },
          { projectId: "p2", status: "asked", link: one },
        ],
        null,
        nameOf,
      ),
    ).toEqual([{ label: "Approve on Buffalo Projects", url: one }]);
    expect(
      approvals(
        [
          { projectId: "p1", status: "asked", link: "https://b/h/1" },
          { projectId: "p2", status: "asked", link: "https://b/h/2" },
        ],
        null,
        nameOf,
      ).map((a) => a.label),
    ).toEqual(["Approve Tidepool on Buffalo Projects", "Approve Rink on Buffalo Projects"]);
    expect(approvals([], one, nameOf)).toEqual([{ label: "Approve on Buffalo Projects", url: one }]);
  });

  it("names teams the way a person says them", () => {
    expect(names(["Crew"])).toBe("Crew");
    expect(names(["Crew", "Lab"])).toBe("Crew and Lab");
    expect(names(["Crew", "Lab", "Den"])).toBe("Crew, Lab and Den");
  });
});
