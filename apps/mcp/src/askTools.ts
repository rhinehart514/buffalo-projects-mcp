import { hostedRequestError } from "@buffalo/project-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { content } from "./format.js";
import { hostedFetch } from "./hosted.js";

/** What a project's public proof shows an agent, and what it leaves out. */

const jsonSchema = z.json();
type Json = z.infer<typeof jsonSchema>;

const idSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u);

export const ASK_TOOL_NAMES = ["buffalo.proof"] as const;

async function call(path: string, action: string): Promise<Json> {
  const response = await hostedFetch(path, { method: "GET" });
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
