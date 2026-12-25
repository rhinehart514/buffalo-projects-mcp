import type { AccountKept } from "@buffalo/schema";
import { describe, expect, it } from "vitest";

import { accountAnswer, accountSummary } from "./accountTool.js";

const kept: AccountKept = {
  projectsDeleted: 2,
  projectsLeft: 1,
  teamsDeleted: 0,
  teamsLeft: 1,
  agentKeys: 2,
  agentCalls: 140,
  finishedHandoffs: 25,
  photos: 6,
  savedItems: 9,
  savedSearches: 3,
  applications: 120,
  nights: 12,
  follows: 4,
  organizationRequests: 1,
  shareLinks: 2,
  orders: 0,
  scoutAnswers: 0,
  emailSignups: 1,
  signInLinks: 1,
};

const reads = {
  site: "https://buffaloprojects.com",
  portfolio: { projects: [{}, {}, {}] },
  teams: { teams: [{}] },
  // The list shows the newest 20 of the 25 kept.
  handoffs: {
    waiting: [],
    forYourPerson: [{}],
    asked: [],
    delivered: Array.from({ length: 20 }, () => ({})),
  },
  week: {
    searches: [{}, {}, {}],
    applications: Array.from({ length: 100 }, () => ({})),
    wants: [],
  },
  agents: null,
  person: {
    profile: null,
    going: [],
    went: Array.from({ length: 5 }, () => ({})),
    interests: [{}, {}, {}, {}],
  },
};

const counted = (answer: ReturnType<typeof accountAnswer>) =>
  Object.fromEntries(answer.holds.map((held) => [held.what, held.count]));

describe("what buffalo.account counts", () => {
  it("is everything kept, never the length of a shortened list", () => {
    const answer = accountAnswer({ ...reads, kept });
    expect(counted(answer)).toEqual({
      "Projects, each with its sources, recorded events and owners' notes": 3,
      "Teams they are on": 1,
      "Open handoffs that are theirs or their agents' move": 1,
      "Open handoffs they asked of someone else": 0,
      "Finished handoffs kept as their own private lines": 25,
      "Dated photos they added to projects, seen by each project's own people": 6,
      "Jobs, events and funding programs they saved": 9,
      "Saved jobs and events searches": 3,
      "Jobs whose apply link they opened": 120,
      "Nights they said they're going to or went to (others see a count, never their name)": 12,
      "Organizations they follow and jobs or events they asked to hear about, each active for 90 days": 4,
      "Record tools their agents called lately, from a log kept 30 days": 140,
      "Links they made to share a project": 2,
      "Requests to keep an Organization's page": 1,
      "Email sign-ups and unused sign-in links kept by their address": 2,
    });
    expect(answer.notRead).toEqual(["their agents"]);
    expect(accountSummary(answer)).toContain(
      "- 9 · Jobs, events and funding programs they saved (https://buffaloprojects.com/saved)",
    );
  });

  it("leaves out what it couldn't count and says so, rather than counting too few", () => {
    const answer = accountAnswer({ ...reads, kept: null });
    expect(counted(answer)).toEqual({
      "Projects, each with its sources, recorded events and owners' notes": 3,
      "Teams they are on": 1,
      "Open handoffs that are theirs or their agents' move": 1,
      "Open handoffs they asked of someone else": 0,
      "Saved jobs and events searches": 3,
    });
    expect(answer.notRead).toHaveLength(2);
    expect(answer.notRead.at(-1)).toMatch(/^how much is kept/u);
  });
});
