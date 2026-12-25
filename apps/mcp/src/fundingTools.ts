import type { AgentToolName } from "@buffalo/schema";
import { recordRoutes } from "@buffalo/project-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { hintsFor } from "./annotations.js";
import { content } from "./format.js";
import { call, projectIdInputSchema } from "./hosted.js";

/**
 * Funding from the record: one Project's confirmed company facts and evidence
 * against the programs on /funding, so any teammate's agent drafts an
 * application without anyone retyping what the record holds. Served only
 * with an agent's own key; the public MCP never reads a private record.
 */

export const FUNDING_TOOL_NAMES = ["buffalo.funding"] as const satisfies readonly AgentToolName[];

const programIdSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{1,80}$/u, "A /funding program id");

export function registerFundingTools(server: McpServer): void {
  server.registerTool(
    "buffalo.funding",
    {
      title: "Funding for a project, from its record",
      description:
        "Funding for one project, from its record. Without programId: every open program, ones its confirmed company facts fit first, which ones someone already applied to, and the questions still unanswered, asked once. With programId: that program's packet: each requirement quoted from the organizer's page and answered by a confirmed fact or marked missing, what the record shows with its sources, and any earlier submission. Draft from the packet only and never invent an answer; ask a person the missing ones once. A person sends the application; you never submit. After they do, record it with buffalo.record kind submission, data { programId, receiptUrl }. For programs in general, use search_funding.",
      inputSchema: {
        projectId: projectIdInputSchema,
        programId: programIdSchema.optional(),
      },
      annotations: hintsFor("buffalo.funding"),
    },
    async ({ projectId, programId }) =>
      content(
        await call(
          recordRoutes.funding(projectId, { program: programId }),
          "read funding",
        ),
      ),
  );
}
