import type { AgentToolName } from "@buffalo/schema";
import { recordRoutes } from "@buffalo/project-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { hintsFor } from "./annotations.js";
import { content } from "./format.js";
import { call, jsonSchema, projectIdInputSchema } from "./hosted.js";

/**
 * A project's scout for agents: say once what to look for, read what fits
 * today, and keep who was asked and what came back. The site checks both
 * shapes and names what is wrong.
 */

export const SCOUT_TOOL_NAMES = [
  "buffalo.scout",
] as const satisfies readonly AgentToolName[];

const input = z.object({
  projectId: projectIdInputSchema,
  look: z
    .looseObject({})
    .describe(
      "{making, kinds: money|place|event|buyer[], goods: food|farm|crafts|art or null, eventWords, buyerWords}. making: in your person's own words. eventWords and buyerWords: up to 8 short phrases a listing would really use, such as craft fair or mural. Replaces what it looks for now.",
    )
    .optional(),
  answer: z
    .looseObject({})
    .describe(
      "{key: openings[].key, askedOn, said: yes|no or null while they wait, answeredOn}. Only what your person told you happened, with the days they gave.",
    )
    .optional(),
});

const answerSchema = z.record(z.string(), jsonSchema);

export function registerScoutTool(server: McpServer): void {
  server.registerTool(
    "buffalo.scout",
    {
      title: "Look out for what a project could use",
      description:
        "What fits one project in Buffalo today: funding, places to sell, events, and public agencies that bought such things before. Without look or answer it reads: `look`, `openings` (each with `facts`, `closesOn` and its `sourceUrl` to name), `answers` (who they asked and what came back) and `others` (how long people who shared theirs waited). Set look once your person agrees what to look for; then the buffalo.scout event wakes you when something new fits, if your app supports MCP events. It never says they qualify, and a purchase already happened: it is not an open request. You never apply or write to anyone for them.",
      inputSchema: input.shape,
      annotations: hintsFor("buffalo.scout"),
    },
    async (raw) => {
      const { projectId, look, answer } = input.parse(raw);
      const path = recordRoutes.scout(projectId);
      if (look && answer) {
        throw new Error("Pass look or answer, not both.");
      }
      const read = look
        ? await call(path, "save what to look for", {
            method: "PUT",
            body: JSON.stringify(look),
          })
        : answer
          ? await call(path, "keep what came back", {
              method: "POST",
              body: JSON.stringify(answer),
            })
          : await call(path, "read what fits");
      const view = answerSchema.parse(read);
      return content({
        ...view,
        next: view["look"]
          ? "Show your person what fits, each with its source and closing day, and ask which they want. Keep who they ask with answer."
          : "Nothing is being looked for yet. Ask your person what they're making and what would help, then send look.",
      });
    },
  );
}
