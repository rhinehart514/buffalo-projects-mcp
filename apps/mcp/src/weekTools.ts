import type { AgentToolName } from "@buffalo/schema";
import { recordRoutes } from "@buffalo/project-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { hintsFor } from "./annotations.js";
import { content } from "./format.js";
import { call } from "./hosted.js";

/**
 * Your week for agents: the same read the person sees at /saved, so their
 * own agent starts from what is new for their saved searches and where
 * their applications stand instead of asking. Served only with the
 * person's own key (or sign-in) that may read; the public MCP never reads it.
 */

export const WEEK_TOOL_NAMES = ["buffalo.week"] as const satisfies readonly AgentToolName[];

export function registerWeekTools(server: McpServer): void {
  server.registerTool(
    "buffalo.week",
    {
      title: "Your person's week: new jobs and events, and their applications",
      description:
        "What is new for the jobs and events searches your person saved, the same as their /saved page. `searches`: each with its rows from the last two weeks, newest first (title, employer or host, place, pay as published, `path`, `firstSeenAt`). `since`: their last look; a later `firstSeenAt` is new to them. `days`: new matches a day for twelve weeks. `savedChanges`: saved things whose listing changed or came down (`change`: changed, gone), and ones we can't check right now (`unchecked`, with `seenAt` when known): never tell your person one of those closed. `applications`: jobs whose apply link they opened, `answer` (opened, applied) and `posting.state` (open, closed, reposted, pay-posted, pay-changed, or unchecked when we can't tell). `wants`: what they want from Buffalo: build, funding, mentors, jobs. Read-only: you never apply, answer or hide anything for them. Quote rows with their `path`.",
      inputSchema: {},
      annotations: hintsFor("buffalo.week"),
    },
    async () => content(await call(recordRoutes.week(), "read your person's week")),
  );
}
