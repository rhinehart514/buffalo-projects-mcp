import { hostedRequestError } from "@buffalo/project-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { content } from "./format.js";
import { hostedFetch } from "./hosted.js";

/**
 * Asks and proof for agents. An agent drafts an ask for outside help from an
 * open item it can't unblock; a person publishes it, in person, and replies
 * come back to the project as work for its owner. An agent can also see what
 * the project's public proof shows, and what it leaves out.
 */

const jsonSchema = z.json();
type Json = z.infer<typeof jsonSchema>;

const idSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u);

export const ASK_TOOL_NAMES = ["buffalo.draft_ask", "buffalo.proof"] as const;

async function call(path: string, action: string, body?: Json): Promise<Json> {
  const response = await hostedFetch(
    path,
    body === undefined
      ? { method: "GET" }
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw hostedRequestError(response, action, detail || undefined);
  }
  return jsonSchema.parse(await response.json());
}

const project = (projectId: string) =>
  `/api/projects/${encodeURIComponent(projectId)}`;

export function registerAskTools(server: McpServer): void {
  server.registerTool(
    "buffalo.draft_ask",
    {
      title: "Draft an ask for outside help",
      description:
        "When an open item on a project needs someone outside it (a pilot customer, an engineer, a space, an introduction), draft an ask for help from it. The ask is a draft in the project owner's own words until a person reads it over and publishes it from the project's page; you can never publish it. Use it only for what an outsider can actually unblock, not for work you or the team can do. Drafting the same item again updates the draft. Replies come back to the project as work handed to its owner. Fails when the project has no page under the key holder's own account.",
      inputSchema: z
        .object({
          projectId: idSchema,
          loopId: idSchema.describe("The open task, question or finding"),
          title: z
            .string()
            .trim()
            .min(1)
            .max(160)
            .optional()
            .describe("Short, in plain words; defaults to the item's title"),
          text: z
            .string()
            .trim()
            .min(1)
            .max(2000)
            .optional()
            .describe("What is needed and why, as the owner would say it"),
          reach: z
            .string()
            .trim()
            .min(1)
            .max(200)
            .optional()
            .describe("Who it hopes to reach, in plain words"),
        })
        .strict().shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ projectId, ...draft }) =>
      content(
        await call(
          `${project(projectId)}/asks`,
          "draft an ask",
          // Unsaid fields stay out of the body rather than going as undefined.
          jsonSchema.parse(JSON.parse(JSON.stringify(draft))),
        ),
        "Drafted. A person publishes it from the project's page.",
      ),
  );
  server.registerTool(
    "buffalo.proof",
    {
      title: "What a project's public proof shows",
      description:
        "What anyone can verify about this project without an account (its Stage, each piece of evidence with its source and how to recheck it, and a hash over it), whether outsiders can read it now and why not, and what it leaves out: evidence from private sources, simulated checks, and lines nobody published. Read-only. Outsiders' agents read the same proof through the public verify_project tool.",
      inputSchema: z.object({ projectId: idSchema }).strict().shape,
      annotations: { readOnlyHint: true },
    },
    async ({ projectId }) =>
      content(
        await call(`${project(projectId)}/proof/preview`, "read the proof"),
      ),
  );
}
