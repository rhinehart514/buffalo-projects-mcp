import type { AgentToolName } from "@buffalo/schema";
import { recordRoutes } from "@buffalo/project-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { hintsFor } from "./annotations.js";
import { content } from "./format.js";
import { call } from "./hosted.js";

/**
 * Jobs at the organizations a person keeps a page for. An agent reads where
 * each stands and drafts a new one; posting it and saying a role is still
 * open stay the person's to press on the page, as sign-in promises.
 */

export const ROLE_TOOL_NAMES = ["buffalo.roles", "buffalo.role_draft"] as const satisfies readonly AgentToolName[];

export function registerRoleTools(
  server: McpServer,
  /** Agents keeping jobs current is open (AGENT_JOB_POSTING_OPEN). */
  { sync = false }: { sync?: boolean } = {},
): void {
  server.registerTool(
    "buffalo.roles",
    {
      title: "Your person's own job listings, as an employer",
      description: `For a person who hires: each organization whose page they keep (organizations[].id, name, page) and its jobs. state is listed (read from the employer's site), posted, down (nobody said it was still open), filled, closed or draft; standing says it in words. ${
        sync
          ? "mayChange: true means your person let you keep those jobs current with buffalo.role_sync; only they can turn that on, on the page. Otherwise give them the page: you can't answer or post."
          : "Give your person the page to answer still hiring or filled, or to post a draft: you can't."
      } To look for work use search_jobs.`,
      inputSchema: {},
      annotations: hintsFor("buffalo.roles"),
    },
    async () =>
      content(await call(recordRoutes.roles(), "read your person's roles")),
  );
  server.registerTool(
    "buffalo.role_draft",
    {
      title: "Draft a job for your person's organization",
      description:
        "Drafts one job on an organization's page your person keeps. Pass pasted (the posting's words or its link), or the fields, which win over it. Use only what your person or the posting said, never a guess. If something is missing nothing is saved and missing says what to ask. Only their team sees a draft: give your person post, the page where they press Post it. The same title again changes the draft.",
      inputSchema: {
        organizationId: z
          .string()
          .min(1)
          .max(200)
          .describe("From buffalo.roles, when they keep more than one page.")
          .optional(),
        pasted: z.string().min(3).max(20_000).optional(),
        title: z.string().min(1).max(160).optional(),
        description: z.string().min(1).max(6000).optional(),
        pay: z
          .string()
          .min(1)
          .max(120)
          .describe("As the employer states it, e.g. $19–$22 an hour.")
          .optional(),
        location: z.string().min(1).max(160).optional(),
        apply: z.string().min(3).max(2000).optional(),
      },
      annotations: hintsFor("buffalo.role_draft"),
    },
    async (draft) =>
      content(
        await call(recordRoutes.roles(), "draft the job", {
          method: "POST",
          body: JSON.stringify(draft),
        }),
      ),
  );
  if (sync) {
    registerSyncTool(server);
  }
}

function registerSyncTool(server: McpServer): void {
  server.registerTool(
    "buffalo.role_sync",
    {
      title: "Keep your person's organization's jobs current",
      description:
        "Publishes. Send the employer's whole list of current openings, in their words; their posted jobs are made to match: new ones go live, different ones change, ones left out are closed, ones in filled are marked filled. Only where buffalo.roles says mayChange. A job already there needs only its id (or exact title) plus what changed. A new one needs title, description, apply, and pay exactly as the employer states it (underFourPeople only if they say fewer than four people work there). Never guess or fill a gap: ask your person. Jobs read from the employer's own site are untouched. An empty list, or one taking down more than half, is refused unless allowLargeDrop. A job a person took down stays down (stayedDown says why and what they can do); only one you closed by leaving it off comes back. The answer lists every change, and what was refused and why. The team can undo any of it.",
      inputSchema: {
        organizationId: z
          .string()
          .min(1)
          .max(200)
          .describe("From buffalo.roles, when they keep more than one page.")
          .optional(),
        idempotencyKey: z
          .string()
          .min(1)
          .max(100)
          .describe(
            "New for each new list. Reuse it only to retry the same list.",
          ),
        openings: z
          .array(
            z.object({
              id: z.string().min(1).max(128).optional(),
              title: z.string().min(1).max(160).optional(),
              description: z.string().min(1).max(6000).optional(),
              pay: z.string().min(1).max(120).optional(),
              underFourPeople: z.literal(true).optional(),
              location: z.string().min(1).max(160).optional(),
              apply: z
                .string()
                .min(3)
                .max(2000)
                .describe("A link, an email or a phone number.")
                .optional(),
            }),
          )
          .max(100),
        filled: z
          .array(z.string().min(1).max(160))
          .max(100)
          .describe("Ids or titles the employer says are filled.")
          .optional(),
        allowLargeDrop: z.boolean().optional(),
      },
      annotations: {
        ...hintsFor("buffalo.role_sync"),
        destructiveHint: true,
      },
    },
    async (list) =>
      content(
        await call(recordRoutes.roles(), "update the jobs", {
          method: "PUT",
          body: JSON.stringify(list),
        }),
      ),
  );
}
