import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { resolveBaseUrl } from "./context.js";
import { content } from "./format.js";
import { call, type Json } from "./hosted.js";

/**
 * buffalo.account (12/17): what Buffalo Projects holds about this agent's
 * person, counted, with the tool that reads each part and the page where
 * they change or delete it. It composes reads other tools already make and
 * writes nothing. A person can ask "what do you know about me?" and get the
 * whole answer; only they delete, on the site.
 */

export const ACCOUNT_TOOL_NAMES = ["buffalo.account"] as const;

const list = z.array(z.json()).default([]);
const portfolioRead = z.looseObject({ projects: list });
const teamsRead = z.looseObject({ teams: list });
const handoffsRead = z.looseObject({
  waiting: list,
  asked: list,
  forYourPerson: list,
  delivered: list,
});
const weekRead = z.looseObject({
  searches: list,
  applications: list,
  wants: z.array(z.string()).default([]),
});
const agentsRead = z.looseObject({
  agents: z
    .array(
      z.looseObject({
        name: z.string(),
        via: z.string().nullish(),
        scopes: z.array(z.string()).default([]),
        lastUsedAt: z.string().nullish(),
        you: z.boolean().default(false),
      }),
    )
    .default([]),
  calls: z.array(z.json()).nullish(),
});

const personRead = z.looseObject({
  profile: z
    .looseObject({
      name: z.string(),
      handle: z.string().nullable(),
      line: z.string().nullable(),
      page: z.string().nullable(),
    })
    .nullable(),
  going: list,
  went: list,
  interests: list,
});

export interface Held {
  readonly what: string;
  readonly count: number;
  /** The tool that reads it in full. */
  readonly read: string;
  /** The page where their person sees and changes it. */
  readonly page: string;
}

export interface AccountAnswer {
  /** Who they are here: name, handle, their one line and their page. Null when unread or not set up. */
  readonly you: z.infer<typeof personRead>["profile"];
  readonly holds: readonly Held[];
  /** What they told Buffalo Projects they want from it; empty until they say. */
  readonly wants: readonly string[];
  /** Every agent connected to their account, and what each may do. */
  readonly agents: readonly {
    readonly name: string;
    readonly via: string | null;
    readonly may: readonly string[];
    readonly lastUsedAt: string | null;
    readonly you: boolean;
  }[];
  /** Parts this key may not read, so they are not counted here. */
  readonly notRead: readonly string[];
  readonly publicly: string;
  readonly change: string;
}

/** Pure, so the protocol test reads it without a network. */
export function accountAnswer(input: {
  readonly site: string;
  readonly portfolio: Json | null;
  readonly teams: Json | null;
  readonly handoffs: Json | null;
  readonly week: Json | null;
  readonly agents: Json | null;
  /** GET /api/agents/person. */
  readonly person?: Json | null;
}): AccountAnswer {
  const { site } = input;
  const portfolio = portfolioRead.safeParse(input.portfolio).data;
  const teams = teamsRead.safeParse(input.teams).data;
  const handoffs = handoffsRead.safeParse(input.handoffs).data;
  const week = weekRead.safeParse(input.week).data;
  const agents = agentsRead.safeParse(input.agents).data;
  const person = personRead.safeParse(input.person).data;
  const held = (
    what: string,
    rows: readonly Json[] | undefined,
    read: string,
    page: string,
  ): Held[] =>
    rows ? [{ what, count: rows.length, read, page: `${site}${page}` }] : [];
  return {
    you: person?.profile ?? null,
    holds: [
      ...held(
        "Projects, each with its sources, recorded events and owners' notes",
        portfolio?.projects,
        "buffalo.project",
        "/projects",
      ),
      ...held("Teams they are on", teams?.teams, "buffalo.team", "/projects"),
      ...held(
        "Open handoffs that are theirs or their agents' move",
        handoffs && [...handoffs.waiting, ...handoffs.forYourPerson],
        "buffalo.handoffs",
        "/projects",
      ),
      ...held(
        "Open handoffs they asked of someone else",
        handoffs?.asked,
        "buffalo.handoffs",
        "/projects",
      ),
      ...held(
        "Finished handoffs kept as their own private lines",
        handoffs?.delivered,
        "buffalo.handoffs",
        "/projects",
      ),
      ...held(
        "Saved jobs and events searches",
        week?.searches,
        "buffalo.week",
        "/saved",
      ),
      ...held(
        "Jobs whose apply link they opened",
        week?.applications,
        "buffalo.week",
        "/saved",
      ),
      ...held(
        "Nights they said they're going to or went to (others see a count, never their name)",
        person && [...person.going, ...person.went],
        "buffalo.now",
        "/events",
      ),
      ...held(
        "Organizations they follow and jobs or events they asked to hear about, each kept 90 days",
        person?.interests,
        "buffalo.now",
        "/app/settings",
      ),
      ...held(
        "Record tools their agents called, kept as a log",
        agents?.calls ?? undefined,
        "buffalo.project { agents: true }",
        "/agents",
      ),
    ],
    wants: week?.wants ?? [],
    agents: (agents?.agents ?? []).map((agent) => ({
      name: agent.name,
      via: agent.via ?? null,
      may: agent.scopes,
      lastUsedAt: agent.lastUsedAt ?? null,
      you: agent.you,
    })),
    notRead: [
      portfolio ? null : "projects",
      teams ? null : "teams",
      handoffs ? null : "handoffs",
      week ? null : "their week",
      agents ? null : "their agents",
      person ? null : "their profile, nights and interests",
    ].filter((part) => part !== null),
    publicly:
      "Nothing about a person is public on Buffalo Projects. A project is private to its people until one of them publishes it.",
    change: `Only your person removes an agent (${site}/agents), deletes a project (${site}/projects) or deletes their account and everything above (${site}/app/settings). You never do it for them.`,
  };
}

export function accountSummary(answer: AccountAnswer): string {
  const lines = answer.holds.map(
    (held) => `- ${held.count} · ${held.what} (${held.read}; ${held.page})`,
  );
  const { you } = answer;
  return [
    ...(you
      ? [
          `Your person here: ${you.name}${you.handle ? ` (@${you.handle})` : ""}${you.line ? `. ${you.line}` : ""}`,
        ]
      : []),
    "What Buffalo Projects holds about your person:",
    ...lines,
    `- ${answer.agents.length} connected ${answer.agents.length === 1 ? "agent" : "agents"}`,
    ...(answer.notRead.length
      ? [`This key may not read: ${answer.notRead.join(", ")}.`]
      : []),
    answer.publicly,
    answer.change,
  ].join("\n");
}

export function registerAccountTool(server: McpServer): void {
  server.registerTool(
    "buffalo.account",
    {
      title: "What Buffalo Projects holds about your person",
      description:
        "Call this when your person asks what Buffalo Projects knows about them, who can see it, or how to remove it. `you`: their name, handle, one line and page here (null when not set up or this key reaches some projects only). `holds`: each kind of thing kept for them, counted, with the tool that reads it in full and the page where they see and change it. `wants`: what they said they want from Buffalo Projects. `agents`: every agent connected to their account, what each may do and when it was last used (you: true is you). `notRead`: parts this key may not read. `publicly` says what is public (nothing about a person) and `change` where only they remove an agent, a project or their whole account. Reads only; you never delete for them.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const read = (path: string, action: string) =>
        call(path, action).catch(() => null);
      const [portfolio, teams, handoffs, week, agents, person] =
        await Promise.all([
          read("/api/projects", "read your projects"),
          read("/api/teams", "read your teams"),
          read("/api/handoffs", "read your handoffs"),
          read("/api/week", "read your person's week"),
          read("/api/agents", "read your agents"),
          read("/api/agents/person", "read your person"),
        ]);
      const answer = accountAnswer({
        site: resolveBaseUrl().replace(/\/+$/u, ""),
        portfolio,
        teams,
        handoffs,
        week,
        agents,
        person,
      });
      return content(answer, accountSummary(answer));
    },
  );
}
