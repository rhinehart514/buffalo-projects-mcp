import {
  accountKeptSchema,
  agentsAnswerSchema,
  handoffsAnswerSchema,
  personAnswerSchema,
  portfolioAnswerSchema,
  teamsAnswerSchema,
  weekAnswerSchema,
  type AccountKept,
  type Answer,
  type AgentToolName,
} from "@buffalo/schema";
import { recordRoutes } from "@buffalo/project-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { resolveBaseUrl } from "./context.js";
import { hintsFor } from "./annotations.js";
import { content } from "./format.js";
import { call, type Json } from "./hosted.js";

/**
 * buffalo.account: what Buffalo Projects holds about this agent's
 * person, counted, with the tool that reads each part and the page where
 * they change or delete it. It composes reads other tools already make and
 * writes nothing. A person can ask "what do you know about me?" and get the
 * whole answer; only they delete, on the site.
 */

/**
 * A list in an answer, read only to count it: a row this version can't read
 * still counts. Undefined when the answer wasn't read. Only a list its read
 * never shortens may be counted this way; the rest is in `accountKeptSchema`.
 */
function listed<Schema extends z.ZodType>(
  answer: Json | null | undefined,
  key: keyof Answer<Schema> & string,
): readonly unknown[] | undefined {
  const read = z.record(z.string(), z.unknown()).safeParse(answer).data;
  return read && z.array(z.unknown()).default([]).safeParse(read[key]).data;
}

export const ACCOUNT_TOOL_NAMES = [
  "buffalo.account",
] as const satisfies readonly AgentToolName[];

export interface Held {
  readonly what: string;
  readonly count: number;
  /** The tool that reads it; null when only the page shows it. */
  readonly read: string | null;
  /** The page where their person sees and changes it. */
  readonly page: string;
}

/** Each line of the answer, in its order. */
const LINES = {
  projects: {
    what: "Projects, each with its sources, recorded events and owners' notes",
    read: "buffalo.project",
    page: "/projects",
  },
  teams: { what: "Teams they are on", read: "buffalo.team", page: "/projects" },
  yourMove: {
    what: "Open handoffs that are theirs or their agents' move",
    read: "buffalo.handoffs",
    page: "/projects",
  },
  asked: {
    what: "Open handoffs they asked of someone else",
    read: "buffalo.handoffs",
    page: "/projects",
  },
  finished: {
    what: "Finished handoffs kept as their own private lines",
    read: "buffalo.handoffs",
    page: "/projects",
  },
  photos: {
    what: "Dated photos they added to projects, seen by each project's own people",
    read: "buffalo.project",
    page: "/projects",
  },
  saved: {
    what: "Jobs, events and funding programs they saved",
    read: null,
    page: "/saved",
  },
  searches: {
    what: "Saved jobs and events searches",
    read: "buffalo.week",
    page: "/saved",
  },
  applications: {
    what: "Jobs whose apply link they opened",
    read: "buffalo.week",
    page: "/saved",
  },
  nights: {
    what: "Nights they said they're going to or went to (others see a count, never their name)",
    read: "buffalo.now",
    page: "/events",
  },
  follows: {
    what: "Organizations they follow and jobs or events they asked to hear about, each active for 90 days",
    read: "buffalo.now",
    page: "/app/settings",
  },
  calls: {
    what: "Record tools their agents called lately, from a log kept 30 days",
    read: "buffalo.project { agents: true }",
    page: "/agents",
  },
  shareLinks: {
    what: "Links they made to share a project",
    read: null,
    page: "/projects",
  },
  orders: {
    what: "Orders people sent to an order page they opened",
    read: "buffalo.share",
    page: "/projects",
  },
  scoutAnswers: {
    what: "Notes of who they asked for money, a stall or work, and what came back",
    read: "buffalo.scout",
    page: "/projects",
  },
  requests: {
    what: "Requests to keep an Organization's page",
    read: null,
    page: "/app/settings",
  },
  emails: {
    what: "Email sign-ups and unused sign-in links kept by their address",
    read: null,
    page: "/app/settings",
  },
} as const satisfies Readonly<Record<string, Omit<Held, "count">>>;
type Line = keyof typeof LINES;

/** The line each count belongs to; null when `agents` lists every one. */
const LINE_OF: Readonly<Record<keyof AccountKept, Line | null>> = {
  projectsDeleted: "projects",
  projectsLeft: "projects",
  teamsDeleted: "teams",
  teamsLeft: "teams",
  agentKeys: null,
  agentCalls: "calls",
  finishedHandoffs: "finished",
  photos: "photos",
  savedItems: "saved",
  savedSearches: "searches",
  applications: "applications",
  nights: "nights",
  follows: "follows",
  organizationRequests: "requests",
  shareLinks: "shareLinks",
  orders: "orders",
  scoutAnswers: "scoutAnswers",
  emailSignups: "emails",
  signInLinks: "emails",
};

/** Each line's count, added up from what is kept. */
function countsOf(kept: AccountKept): Partial<Record<Line, number>> {
  const counts: Partial<Record<Line, number>> = {};
  for (const key of accountKeptSchema.keyof().options) {
    const line = LINE_OF[key];
    if (line) {
      counts[line] = (counts[line] ?? 0) + kept[key];
    }
  }
  return counts;
}

export interface AccountAnswer {
  /** Who they are here: name, handle, their one line and their page. Null when unread or not set up. */
  readonly you: z.infer<typeof personAnswerSchema>["profile"];
  readonly holds: readonly Held[];
  /** What they told Buffalo Projects they want from it; empty until they say. */
  readonly wants: readonly string[];
  /** Every agent connected to their account, and what each may do. Null when unread. */
  readonly agents:
    | readonly {
        readonly name: string;
        readonly via: string | null;
        readonly may: readonly string[];
        readonly lastUsedAt: string | null;
        readonly you: boolean;
      }[]
    | null;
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
  /**
   * GET /api/projects/kept, the true counts; null when it couldn't be read.
   * Without the read, each list in the answers above is counted as it came.
   */
  readonly kept?: Json | null;
}): AccountAnswer {
  const { site } = input;
  const projects = listed<typeof portfolioAnswerSchema>(
    input.portfolio,
    "projects",
  );
  const teams = listed<typeof teamsAnswerSchema>(input.teams, "teams");
  const handoffs = (key: keyof Answer<typeof handoffsAnswerSchema>) =>
    listed<typeof handoffsAnswerSchema>(input.handoffs, key);
  const waiting = handoffs("waiting");
  const forYourPerson = handoffs("forYourPerson");
  const searches = listed<typeof weekAnswerSchema>(input.week, "searches");
  const agents = agentsAnswerSchema.safeParse(input.agents).data;
  const person = personAnswerSchema
    .pick({ profile: true })
    .safeParse(input.person).data;
  const kept = accountKeptSchema.safeParse(input.kept).data;
  const rows: Partial<Record<Line, readonly unknown[] | undefined>> = {
    projects,
    teams,
    yourMove: waiting && forYourPerson && [...waiting, ...forYourPerson],
    asked: handoffs("asked"),
    searches,
  };
  const counts = kept ? countsOf(kept) : {};
  const holds = (Object.keys(LINES) as Line[]).flatMap((line): Held[] => {
    const count = counts[line] ?? rows[line]?.length;
    const { what, read, page } = LINES[line];
    // These may not be open: with none kept, nothing names them.
    return count === undefined ||
      ((line === "orders" || line === "scoutAnswers") && count === 0)
      ? []
      : [{ what, count, read, page: `${site}${page}` }];
  });
  return {
    you: person?.profile ?? null,
    holds,
    wants:
      weekAnswerSchema.pick({ wants: true }).safeParse(input.week).data
        ?.wants ?? [],
    agents:
      agents?.agents.map((agent) => ({
        name: agent.name,
        via: agent.via ?? null,
        may: agent.scopes,
        lastUsedAt: agent.lastUsedAt ?? null,
        you: agent.you,
      })) ?? null,
    notRead: [
      projects ? null : "projects",
      teams ? null : "teams",
      waiting ? null : "handoffs",
      searches ? null : "their week",
      agents ? null : "their agents",
      person ? null : "their profile, nights and interests",
      !kept
        ? "how much is kept of what they saved, followed, shared, opened, finished and signed up for"
        : null,
    ].filter((part) => part !== null),
    publicly:
      "Nothing about a person is public on Buffalo Projects. A project is private to its people until one of them publishes it.",
    change: `Only your person removes an agent (${site}/agents), deletes a project (${site}/projects) or deletes their account and everything above (${site}/app/settings). You never do it for them.`,
  };
}

export function accountSummary(answer: AccountAnswer): string {
  const lines = answer.holds.map(
    (held) =>
      `- ${held.count} · ${held.what} (${held.read ? `${held.read}; ` : ""}${held.page})`,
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
    ...(answer.agents
      ? [
          `- ${answer.agents.length} connected ${answer.agents.length === 1 ? "agent" : "agents"}`,
        ]
      : []),
    ...(answer.notRead.length
      ? [
          `Not read just now, so not counted: ${answer.notRead.join(", ")}. This key may not read them, or the read failed.`,
        ]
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
        "What Buffalo Projects knows about your person, who can see it and how to remove it. `you`: their name, handle, line and page. `holds`: each kind of thing kept for them, counted in full, with the tool that reads it (null when only the page shows it) and the page where they change it. `wants`: what they said they want. `agents`: every agent connected to their account, what each may do and when it was last used (you: true is you). `notRead`: parts not read this time; never say those are empty. `publicly` says what is public and `change` where only they remove an agent, a project or their account. Reads only; you never delete for them.",
      inputSchema: {},
      annotations: hintsFor("buffalo.account"),
    },
    async () => {
      const read = (path: string, action: string) =>
        call(path, action).catch(() => null);
      const [portfolio, teams, handoffs, week, agents, person, kept] =
        await Promise.all([
          read(recordRoutes.projects(), "read your projects"),
          read(recordRoutes.teams(), "read your teams"),
          read(recordRoutes.handoffs(), "read your handoffs"),
          read(recordRoutes.week(), "read your person's week"),
          read(recordRoutes.agents(), "read your agents"),
          read(recordRoutes.person(), "read your person"),
          read(recordRoutes.kept(), "count what is kept"),
        ]);
      const answer = accountAnswer({
        site: resolveBaseUrl(),
        portfolio,
        teams,
        handoffs,
        week,
        agents,
        person,
        kept,
      });
      return content(answer, accountSummary(answer));
    },
  );
}
