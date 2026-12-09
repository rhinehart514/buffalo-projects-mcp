import {
  fanoutPrompt,
  fanoutRowSchema,
  fanoutSummary,
  groupNameSchema,
  recordStageSchema,
  runTargetSchema,
  type FanoutInput,
  type FanoutRow,
} from "@buffalo/schema";
import { hostedRequestError } from "@buffalo/project-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { projectIdInputSchema } from "./briefMemory.js";

import { content } from "./format.js";
import { hostedFetch } from "./hosted.js";

/**
 * One call across many projects, read back as one table, and what moved after
 * each ship. When the client lends its model (MCP sampling), it writes the
 * three-line summary; our servers never call a model. Outcomes are before
 * and after, never why.
 */

const jsonSchema = z.json();
type Json = z.infer<typeof jsonSchema>;

const idSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u);

export const FANOUT_TOOL_NAMES = [
  "buffalo.fanout",
  "buffalo.fanout_result",
  "buffalo.what_worked",
] as const;

/** How long the caller's model gets to write a summary before counts stand in. */
const SAMPLING_TIMEOUT_MS = 20_000;

async function call(
  path: string,
  action: string,
  body?: FanoutInput,
): Promise<Json> {
  const request: RequestInit =
    body === undefined
      ? { method: "GET" }
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        };
  const response = await hostedFetch(path, request);
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw hostedRequestError(response, action, detail || undefined);
  }
  return jsonSchema.parse(await response.json());
}

const tableSchema = z.looseObject({
  run: z.looseObject({ skill: z.string(), ask: z.string().optional() }),
  rows: z.array(fanoutRowSchema),
});

/** Ask the caller's own model for three lines; null when it can't or won't. */
async function summarizeOnCaller(
  server: McpServer,
  skill: string,
  rows: readonly FanoutRow[],
): Promise<string | null> {
  if (!server.server.getClientCapabilities()?.sampling || rows.length === 0) {
    return null;
  }
  try {
    const result = await server.server.createMessage(
      {
        messages: [
          {
            role: "user",
            content: { type: "text", text: fanoutPrompt(skill, rows) },
          },
        ],
        systemPrompt:
          "You summarize a table of results for a busy founder. Only restate what the table says.",
        maxTokens: 220,
      },
      { timeout: SAMPLING_TIMEOUT_MS },
    );
    return result.content.type === "text" && result.content.text.trim()
      ? result.content.text.trim()
      : null;
  } catch {
    return null;
  }
}

export function registerFanoutTools(server: McpServer): void {
  server.registerTool(
    "buffalo.fanout",
    {
      title: "Run one thing across many projects",
      description:
        "Send one skill, or one plain question, to every project in a target (all, a group, or project ids). Each project gets a task handed to the runner (you, unless you name one of a teammate's agents), who answers with a check named after the skill (a question's answers are filed as the check \"answer\"). Paused projects are left out. Read the answers as one table with buffalo.fanout_result. Reusing a clientId returns the same run.",
      inputSchema: {
        skill: z.string().trim().min(1).max(80).optional(),
        question: z.string().trim().min(1).max(500).optional(),
        target: runTargetSchema,
        runner: z
          .object({ holderId: idSchema, label: z.string().min(1).max(60) })
          .strict()
          .optional(),
        clientId: z.string().trim().min(1).max(200).optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async (input) => {
      // Unset fields drop out when sent: the record sees only what was given.
      const body: FanoutInput = {
        target: input.target,
        skill: input.skill,
        question: input.question,
        runner: input.runner,
        clientId: input.clientId,
      };
      return content(
        await call("/api/projects/fanout", "start a fan-out", body),
      );
    },
  );

  server.registerTool(
    "buffalo.fanout_result",
    {
      title: "Read a fan-out as one table",
      description:
        "One run across many projects as one table, failures first: each project's status, the result of the check named after the skill, the runner's one line, and who ran it. With a summary: written by your own model when this client allows sampling, otherwise counts by result with the failures named. Only what the runners recorded; nothing guessed.",
      inputSchema: { runId: idSchema },
      annotations: { readOnlyHint: true },
    },
    async ({ runId }) => {
      const read = tableSchema.parse(
        await call(
          `/api/projects/fanout/${encodeURIComponent(runId)}`,
          "read a fan-out",
        ),
      );
      const asked = read.run.ask ?? read.run.skill;
      const written = await summarizeOnCaller(server, asked, read.rows);
      return content(
        {
          rows: read.rows,
          summary: written ?? fanoutSummary(read.rows),
          summarizedBy: written ? "your model" : "counts",
        },
        written ?? fanoutSummary(read.rows),
      );
    },
  );

  server.registerTool(
    "buffalo.what_worked",
    {
      title: "What moved after a ship",
      description:
        'What moved after each ship (a deploy, a release, or work closed with a check) on your projects in the last 90 days: each measure\'s last value in the week before and the week after, checks whose result changed, and serious open work, biggest moves first. Filter by project, stage, group or measure name. These are before-and-after readings, not causes: say "after", never "because". With shared: true, the anonymous pool from other builders who share (stage, kind of ship, kind of number, median change); closed until the record opens it, and only to someone who shares their own.',
      inputSchema: {
        projectId: projectIdInputSchema.optional(),
        stage: recordStageSchema.optional(),
        group: groupNameSchema.optional(),
        measure: z.string().trim().min(1).max(60).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        shared: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      if (input.shared) {
        return content(
          await call("/api/projects/outcomes/shared", "read the shared pool"),
        );
      }
      const params = new URLSearchParams();
      for (const key of ["projectId", "stage", "group", "measure"] as const) {
        const value = input[key];
        if (value) {
          params.set(key, value);
        }
      }
      if (input.limit) {
        params.set("limit", String(input.limit));
      }
      const query = params.toString();
      return content(
        await call(
          `/api/projects/outcomes${query ? `?${query}` : ""}`,
          "read what moved",
        ),
      );
    },
  );
}
