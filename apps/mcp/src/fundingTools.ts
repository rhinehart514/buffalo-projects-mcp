import { hostedRequestError } from "@buffalo/project-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { content } from "./format.js";
import { hostedFetch } from "./hosted.js";

/**
 * Funding from the record: one Project's confirmed company facts and evidence
 * against the programs on /funding, so any teammate's agent drafts an
 * application without anyone retyping what the record holds. Served only
 * with an agent's own key; the public MCP never reads a private record.
 */

export const FUNDING_TOOL_NAMES = ["buffalo.funding"] as const;

const jsonSchema = z.json();

const projectIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u);
const programIdSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{1,80}$/u, "A /funding program id");

export function registerFundingTools(server: McpServer): void {
  server.registerTool(
    "buffalo.funding",
    {
      title: "Funding for a project, from its record",
      description:
        "Without programId: every program open on /funding for this project, open to it first by its confirmed company facts, which ones someone on the project already applied to, and the questions still unanswered, asked once across all of them. With programId: that program's packet: each stated requirement quoted from the organizer's page and answered by a confirmed company fact (who confirmed it, when) or marked missing; what the page says; what the project's record shows, each line with its source and when it was checked; and any earlier submission. Draft from the packet only and never invent an answer. Get the missing answers from a person once (propose each with buffalo.propose section company). A person reviews the draft and sends it to the program themselves; you never submit. After they do, record it with buffalo.record kind submission, data { programId, receiptUrl }, so teammates' agents see it.",
      inputSchema: {
        projectId: projectIdSchema,
        programId: programIdSchema.optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ projectId, programId }) => {
      const path = `/api/projects/${encodeURIComponent(projectId)}/funding${
        programId ? `?program=${encodeURIComponent(programId)}` : ""
      }`;
      const response = await hostedFetch(path);
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw hostedRequestError(response, "read funding", detail || undefined);
      }
      return content(jsonSchema.parse(await response.json()));
    },
  );
}
