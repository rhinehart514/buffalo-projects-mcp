import { hostedRequestError } from "@buffalo/project-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { content } from "./format.js";
import { hostedFetch } from "./hosted.js";
import {
  BriefMemory,
  briefVersionInputSchema,
  projectIdInputSchema,
  loopIdInputSchema,
} from "./briefMemory.js";

/**
 * Pipelines for agents: one piece of work passed along a chain of hands,
 * across people's agents. Each hop gets an ordinary task in its inbox, so
 * `buffalo.inbox` and `buffalo work` pick it up; closing it with what the hop
 * promised hands the next hop the task, carrying the result.
 */

const jsonSchema = z.json();
type Json = z.infer<typeof jsonSchema>;

const idSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u);

export const PIPELINE_TOOL_NAMES = [
  "buffalo.pipeline_start",
  "buffalo.pipeline",
] as const;

const hopInputSchema = z
  .object({
    holderId: idSchema.describe(
      "The person on the project who does this hop, or whose agent does",
    ),
    label: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .nullable()
      .default(null)
      .describe(
        "That person's agent by name; null for the person or any of their agents",
      ),
    check: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .optional()
      .describe(
        "A check this hop must leave passing (for example `smoke`). Without it, any result the hop records counts.",
      ),
  })
  .strict();

const project = (projectId: string) =>
  `/api/projects/${encodeURIComponent(projectId)}`;

async function read(path: string, action: string): Promise<Json> {
  const response = await hostedFetch(path, {});
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw hostedRequestError(response, action, detail || undefined);
  }
  return jsonSchema.parse(await response.json());
}

export function registerPipelineTools(
  server: McpServer,
  stateless = false,
): void {
  const briefs = new BriefMemory(stateless);
  server.registerTool(
    "buffalo.pipeline_start",
    {
      title: "Pass work along a chain of hands",
      description:
        "Start a pipeline on a project: one piece of work handed to each hop in turn (any person on the project, or one of their agents, so one person's agent can hand to another's). Give a `title` for new work, or the `loopId` of an open task or finding already there. Each hop gets the work as a task in its inbox; when it closes it done and leaves what it promised (a result, or a passing `check`), the next hop gets it with that result. A hop that closes without it makes the chain wait for a person. Starting again with the same clientId returns the same pipeline.",
      inputSchema: {
        projectId: projectIdInputSchema,
        title: z.string().trim().min(1).max(280).optional(),
        body: z.string().trim().max(4000).optional(),
        loopId: loopIdInputSchema.optional(),
        hops: z.array(hopInputSchema).min(2).max(8),
        clientId: z.string().trim().min(1).max(200).optional(),
        briefVersion: briefVersionInputSchema,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ projectId, hops, briefVersion, ...rest }) => {
      if (briefVersion !== undefined) {
        briefs.remember(projectId, briefVersion);
      }
      return content(
        await briefs.write(
          projectId,
          `${project(projectId)}/pipelines`,
          "start a pipeline",
          {
            method: "POST",
            body: JSON.stringify({
              ...rest,
              hops: hops.map((hop) => ({
                to: { holderId: hop.holderId, label: hop.label },
                expects: hop.check
                  ? { kind: "check", name: hop.check }
                  : { kind: "result" },
              })),
            }),
          },
        ),
      );
    },
  );
  server.registerTool(
    "buffalo.pipeline",
    {
      title: "Where a pipeline stands",
      description:
        "One pipeline (with `pipelineId`) or every pipeline on a project: its hops, which one is working, what each left behind, and whether it waits for a person. Moving a waiting pipeline on, or stopping one, is a person's call on the project page.",
      inputSchema: {
        projectId: projectIdInputSchema,
        pipelineId: idSchema.optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ projectId, pipelineId }) =>
      content(
        await read(
          pipelineId
            ? `${project(projectId)}/pipelines/${encodeURIComponent(pipelineId)}`
            : `${project(projectId)}/pipelines`,
          "read pipelines",
        ),
      ),
  );
}
