import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { content } from "./format.js";
import { call } from "./hosted.js";

/**
 * Your week for agents: the same read the person sees at /saved, so their
 * own agent starts from what is new for their saved searches and where
 * their applications stand instead of asking. Served only with the
 * person's own key (or sign-in) that may read; the public MCP never reads it.
 */

export const WEEK_TOOL_NAMES = ["buffalo.week"] as const;

export function registerWeekTools(server: McpServer): void {
  server.registerTool(
    "buffalo.week",
    {
      title: "Your person's week: new jobs and events, and their applications",
      description:
        "What is new for the jobs and events searches your person saved on Buffalo Projects, read from the published listings, the same as their /saved page. `searches`: each saved search with its rows from the last two weeks, newest first (title, employer or host, place and pay as the source published them, `path` on the site, `firstSeenAt`); rows they marked not for them are left out. `since`: their last look; a row with `firstSeenAt` after it is new to them. `days`: new matches a day for twelve weeks. `savedChanges`: things they saved whose listing changed or came down. `applications`: jobs whose apply link they opened, `answer` (opened, applied) and `posting.state` from the jobs record: open, closed (taken down, `at` when), reposted, pay-posted or pay-changed (`pay` now). `wants`: what they said they want from Buffalo, any of build (building their product), funding, mentors and jobs; empty until they say. Read-only: you never apply, answer or hide anything for them; quote rows with their `path` so they can open them.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => content(await call("/api/week", "read your person's week")),
  );
}
