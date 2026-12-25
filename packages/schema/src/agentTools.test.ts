import { describe, expect, it } from "vitest";
import type { z } from "zod";

import {
  agentCallArgsSchema,
  agentCallDetail,
  agentCallDetailSchema,
  agentCallDid,
  agentCallWords,
  agentToolActs,
  agentToolNameSchema,
} from "./agentTools";

const said = (
  tool: string,
  detail: Parameters<typeof agentCallWords>[0]["detail"] = {},
  ok = true,
) => agentCallWords({ tool, projectName: "ky", named: true, detail, ok });

const kept = (tool: string, args: z.input<typeof agentCallArgsSchema>) =>
  agentCallDetail(tool, agentCallArgsSchema.parse(args));

const words = (
  tool: string,
  projectName: string | null,
  named: boolean,
  detail: Parameters<typeof agentCallWords>[0]["detail"],
) => agentCallWords({ tool, projectName, named, detail, ok: true });

describe("agent tools", () => {
  it("has a plain line for every tool, done or refused", () => {
    for (const tool of agentToolNameSchema.options) {
      expect(said(tool)).not.toContain("buffalo.");
      expect(said(tool, {}, false)).toMatch(/^Tried to [a-z]/u);
      expect(agentCallDid(tool)).toBe(
        agentToolActs(tool) === "reads" ? "read" : "changed",
      );
    }
  });

  it("says what each call did in one plain line", () => {
    expect(words("buffalo.project", "zod", true, {})).toBe("Read zod’s page");
    expect(words("buffalo.project", null, false, {})).toBe(
      "Read your projects",
    );
    expect(words("buffalo.attach", "ky", true, { kind: "site" })).toBe(
      "Attached a site to ky",
    );
    expect(words("buffalo.team_ask", null, false, { kind: "start" })).toBe(
      "Asked you to start a team",
    );
    expect(words("buffalo.team_ask", null, false, { kind: "join" })).toBe(
      "Read a team’s join link",
    );
    expect(words("buffalo.team_ask", null, false, { kind: "put-in" })).toBe(
      "Asked you to change a team",
    );
    expect(words("buffalo.record", "zod", true, { count: 1 })).toBe(
      "Added 1 update to zod",
    );
    expect(
      words("buffalo.connect", "ky", true, {
        connector: "stripe",
        withKey: false,
      }),
    ).toBe("Asked for a link to connect Stripe to ky");
    expect(words("buffalo.onboard", null, false, { count: 3 })).toBe(
      "Checked 3 repos and sites to bring in",
    );
    expect(words("buffalo.onboard", null, false, { count: 0 })).toBe(
      "Read what to bring in",
    );
    expect(words("buffalo.project", null, true, {})).toBe(
      "Read a project’s page",
    );
  });

  it("says what each kind of call did", () => {
    expect(said("buffalo.update", { fields: ["name"] })).toBe("Renamed ky");
    expect(said("buffalo.update", { fields: ["line"] })).toBe(
      "Changed ky’s line",
    );
    expect(said("buffalo.handoff", { kind: "move" })).toBe(
      "Moved a handoff on ky",
    );
    expect(said("buffalo.handoff")).toBe("Handed off work on ky");
    expect(said("buffalo.share", { kind: "off" })).toBe(
      "Turned off a note shared from ky",
    );
    expect(said("buffalo.share", { kind: "order-page" })).toBe(
      "Drafted ky’s order page",
    );
    expect(said("buffalo.share", { kind: "orders" })).toBe(
      "Read ky’s order page and orders",
    );
    expect(said("buffalo.share", { kind: "note" }, false)).toBe(
      "Tried to share a note about ky by link",
    );
    expect(said("buffalo.team_ask", { kind: "invite" })).toBe(
      "Made an invite to a team",
    );
    expect(
      said("buffalo.connect", { connector: "stripe", withKey: true }),
    ).toBe("Connected Stripe to ky");
    expect(said("buffalo.handoff_rules")).toBe("Used the handoff rules on ky");
  });

  it("still reads calls to a tool that is gone, and names one it never had", () => {
    expect(said("buffalo.handoff_state")).toBe("Moved a handoff on ky");
    expect(said("buffalo.unheard_of")).toBe("Used buffalo.unheard_of");
    expect(agentCallDid("buffalo.unheard_of")).toBe("changed");
    expect(kept("buffalo.unheard_of", { kind: "x" })).toEqual({});
  });

  it("keeps ids, counts and kinds from the arguments, and drops what isn't one", () => {
    expect(
      kept("buffalo.connect", {
        projectId: "p1",
        connector: "stripe",
        key: "rk_live_secret",
      }),
    ).toEqual({ connector: "stripe", withKey: true });
    expect(
      kept("buffalo.update", { projectId: "p1", line: "a secret plan" }),
    ).toEqual({ fields: ["line"] });
    expect(
      agentCallArgsSchema.parse({ projectId: "bad id!", events: [1, 2] }),
    ).toEqual({ projectId: undefined, events: [1, 2] });
    expect(kept("buffalo.record", { events: [1, 2] })).toEqual({ count: 2 });
    expect(
      kept("buffalo.onboard", {
        candidates: [{ repo: "ana/live" }, { repo: "ana/tool" }],
      }),
    ).toEqual({ count: 2 });
    expect(
      agentCallDetail(
        "buffalo.project",
        agentCallArgsSchema.parse("nonsense"),
      ),
    ).toEqual({});
  });

  it("keeps counts and kinds, never what was sent", () => {
    expect(kept("buffalo.start", { projects: [{}, {}] })).toEqual({ count: 2 });
    expect(kept("buffalo.share", { text: "a secret plan" })).toEqual({
      kind: "note",
    });
    expect(kept("buffalo.share", { off: "token" })).toEqual({ kind: "off" });
    expect(kept("buffalo.share", {})).toEqual({ kind: "list" });
    expect(kept("buffalo.share", { orderPage: {} })).toEqual({
      kind: "orders",
    });
    expect(
      kept("buffalo.share", { orderPage: { title: "Secret candles" } }),
    ).toEqual({ kind: "order-page" });
    expect(kept("buffalo.handoff", { handoffId: "h1" })).toEqual({
      kind: "move",
    });
    expect(
      kept("buffalo.connect", { connector: "stripe", key: "rk_live_x" }),
    ).toEqual({ connector: "stripe", withKey: true });
    const every = agentToolNameSchema.options.map((tool) =>
      kept(tool, { kind: "site", name: "n", line: "l" }),
    );
    for (const detail of every) {
      expect(agentCallDetailSchema.safeParse(detail).success).toBe(true);
    }
  });
});
