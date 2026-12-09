import { assigneeSchema } from "@buffalo/schema";
import { hostedRequestError } from "@buffalo/project-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { projectIdInputSchema, loopIdInputSchema } from "./briefMemory.js";

import { content } from "./format.js";
import { hostedFetch } from "./hosted.js";

/**
 * Recipes and watches for agents: a fix that worked on one project offered
 * to every other with the same problem, and checks the record reruns every
 * night, reopening the work when they fail again.
 */

const jsonSchema = z.json();
type Json = z.infer<typeof jsonSchema>;

const idSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u);

export const RECIPE_TOOL_NAMES = [
  "buffalo.recipes",
  "buffalo.apply_recipe",
  "buffalo.watch",
  "buffalo.unwatch",
] as const;

async function call(
  path: string,
  action: string,
  init: { method?: "POST" | "DELETE"; body?: Json } = {},
): Promise<Json> {
  const request: RequestInit =
    init.body === undefined
      ? { method: init.method ?? "GET" }
      : {
          method: init.method ?? "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(init.body),
        };
  const response = await hostedFetch(path, request);
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw hostedRequestError(response, action, detail || undefined);
  }
  return jsonSchema.parse(await response.json());
}

const project = (projectId: string) =>
  `/api/projects/${encodeURIComponent(projectId)}`;

export function registerRecipeTools(server: McpServer): void {
  server.registerTool(
    "buffalo.recipes",
    {
      title: "Fixes that worked elsewhere",
      description:
        "Fixes that closed the same problem on another of your projects and fit open work here: what fixed it, who did, and where. Only recipes from projects you (and this key) can read now. Give a projectId for one project, or leave it out for every project you can reach. Read this before fixing a finding from scratch; apply one with buffalo.apply_recipe.",
      inputSchema: { projectId: projectIdInputSchema.optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ projectId }) =>
      content(
        await call(
          projectId
            ? `/api/projects/recipes?projectId=${encodeURIComponent(projectId)}`
            : "/api/projects/recipes",
          "read recipes",
        ),
      ),
  );
  server.registerTool(
    "buffalo.apply_recipe",
    {
      title: "Apply a fix from another project",
      description:
        "Turn a recipe into a task on this project's open item, saying what worked. Only the fix text crosses: not the other project's name, evidence or who fixed it. It's handed to `to` (a person or one of their agents on this project), or to whoever fixed it before when everyone here is on that project too. You must be on the project the fix came from, and when this project has people who aren't, a person applies it, not a key. Applying the same recipe to the same item twice is one task.",
      inputSchema: {
        recipeId: idSchema,
        projectId: projectIdInputSchema,
        loopId: loopIdInputSchema,
        to: assigneeSchema.optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ recipeId, projectId, loopId, to }) =>
      content(
        await call("/api/projects/recipes", "apply a recipe", {
          body: to
            ? { recipeId, projectId, loopId, to }
            : { recipeId, projectId, loopId },
        }),
      ),
  );
  server.registerTool(
    "buffalo.watch",
    {
      title: "Watch a check nightly",
      description:
        "Keep a check true. `site: true` has the record read the project's own linked site every night (it answers, security headers, no file listing, response time). `check` names a check an agent recorded: that agent's skill runs again every night. When a watched check fails after passing, a high-severity task opens once, handed to whoever fixed it last. With no check or site, lists what is watched and what could be.",
      inputSchema: {
        projectId: projectIdInputSchema,
        site: z.literal(true).optional(),
        check: z.string().trim().min(1).max(60).optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ projectId, site, check }) =>
      content(
        site
          ? await call(`${project(projectId)}/watches`, "watch the site", {
              body: { site: true },
            })
          : check
            ? await call(`${project(projectId)}/watches`, "watch a check", {
                body: { check },
              })
            : await call(`${project(projectId)}/watches`, "read watches"),
      ),
  );
  server.registerTool(
    "buffalo.unwatch",
    {
      title: "Stop watching a check",
      description:
        "Stop rerunning a check every night; a skill watch's nightly run stops too.",
      inputSchema: {
        projectId: projectIdInputSchema,
        name: z.string().trim().min(1).max(60),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ projectId, name }) =>
      content(
        await call(
          `${project(projectId)}/watches?name=${encodeURIComponent(name)}`,
          "stop watching",
          { method: "DELETE" },
        ),
      ),
  );
}
