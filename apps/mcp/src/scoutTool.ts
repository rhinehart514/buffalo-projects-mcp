import type { AgentToolName } from "@buffalo/schema";
import { recordRoutes } from "@buffalo/project-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { hintsFor } from "./annotations.js";
import { content } from "./format.js";
import { call, type Json, jsonSchema, projectIdInputSchema } from "./hosted.js";

/**
 * A project's scout for agents: say once what to look for, read what fits
 * today and the plan to a first sale, and keep who was asked and what came
 * back. The site checks both shapes and names what is wrong.
 */

export const SCOUT_TOOL_NAMES = [
  "buffalo.scout",
] as const satisfies readonly AgentToolName[];

const input = z.object({
  projectId: projectIdInputSchema,
  look: z
    .looseObject({})
    .describe(
      "{making, kinds: step|class|place|money|event|bid|buyer[], product: crafts|art|home-food|sauce|other-food|farm|service or null, by: YYYY-MM-DD or null, goods: food|farm|crafts|art or null, eventWords, buyerWords}. making: in your person's own words. product: what they sell, and it turns on the plan; home-food is bread, cookies, candy or dry mixes, sauce is sauce, salsa or pickles. by: the day they want to be selling, only if they gave one. goods: only without a product. eventWords and buyerWords: up to 8 short phrases a listing would really use, such as craft fair or mural. Replaces what it looks for now, so send all of it.",
    )
    .optional(),
  answer: z
    .looseObject({})
    .describe(
      "{key, askedOn, said: yes|no or null while they wait, answeredOn, note}. key: from openings, a plan step or a plan place. A step that is finished is a yes. note: what they were told, such as a price or a condition, in up to 280 characters; leave it out to keep the last one. Only what your person told you happened, with the days they gave. The reply is the plan as it now stands.",
    )
    .optional(),
});

const answerSchema = z.record(z.string(), jsonSchema);

const sourceSchema = z.object({ url: z.string(), checkedAt: z.string() });
/** Only what naming the next move needs; the site holds the whole shape. */
const planSchema = z.object({
  ways: z.array(
    z.object({
      barred: sourceSchema.nullable(),
      steps: z.array(
        z.object({
          key: z.string(),
          title: z.string(),
          state: z.string(),
          sources: z.array(sourceSchema),
        }),
      ),
    }),
  ),
  places: z.array(
    z.object({
      opening: z.object({
        key: z.string(),
        sourceUrl: z.string().nullable(),
        checkedAt: z.string().nullable(),
      }),
    }),
  ),
  next: z
    .object({ key: z.string(), title: z.string(), why: z.string() })
    .nullable(),
});
type Plan = z.infer<typeof planSchema>;

/** The pages a move's reason was read from: its own, and any step it names. */
function sourcesOf({ ways, places, next }: Plan): string[] {
  if (!next) {
    return [];
  }
  const place = places.find(({ opening }) => opening.key === next.key)?.opening;
  const steps = ways
    .flatMap((way) => way.steps)
    .filter(({ key, title }) => key === next.key || next.why.includes(title))
    .flatMap(({ sources }) => sources);
  const read = place
    ? [{ url: place.sourceUrl, checkedAt: place.checkedAt }]
    : steps.length
      ? steps
      : ways.flatMap(({ barred }) => barred ?? []);
  return [
    ...new Set(
      read.flatMap(({ url, checkedAt }) =>
        url ? [checkedAt ? `${url} (checked ${checkedAt})` : url] : [],
      ),
    ),
  ];
}

const openingsSchema = z.array(z.looseObject({ key: z.string() }));

/** What fits past what the plan already carries in full, so nothing is sent twice. */
function besides({ ways, places }: Plan, openings: Json | undefined) {
  const carried = new Set([
    ...ways.flatMap(({ steps }) => steps.map(({ key }) => key)),
    ...places.map(({ opening }) => opening.key),
  ]);
  const listed = openingsSchema.safeParse(openings);
  return listed.success
    ? listed.data.filter(({ key }) => !carried.has(key))
    : openings;
}

/** What to do now with the person here, or that there is nothing to do yet. */
function planNext(plan: Plan): string {
  const { next } = plan;
  if (!next) {
    const waits = plan.ways.some(({ steps }) =>
      steps.some(({ state }) => state === "waiting"),
    );
    return !waits
      ? "Nothing on the plan is left to start today. Show your person where it stands, and what fits in `openings`."
      : "Nothing on the plan can be started today: it waits on what was already sent. Ask your person whether anything came back, and keep it with answer. Openings that fit are in `openings`.";
  }
  const sources = sourcesOf(plan);
  return [
    `Next: ${next.title}. ${next.why}`,
    sources.length ? `Source: ${sources.join(", ")}.` : "",
    "Do what can be done now with your person: open the page, gather what it asks for, draft the words. They send it, sign it and pay for it, never you.",
    `Then keep only what your person says happened: answer with key ${next.key}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

export function registerScoutTool(server: McpServer): void {
  server.registerTool(
    "buffalo.scout",
    {
      title: "Look out for what a project could use",
      description:
        "The way to a first sale for one project in Buffalo, and what fits it today: what is asked for before selling, classes, places to sell, funding, events, public work open now, and public agencies that bought such things before. Without look or answer it reads: `look`, `plan` (once `product` is set: each way to make it, its steps with who asks, what it costs, `allowUntil` and `sendBy`, the places, and the one `next` move), `openings` (what else fits, each with `facts`, `closesOn` and its `sourceUrl` to name), `answers` (who they asked and what came back) and `others` (how long people who shared theirs waited). The plan changes when they say what came back. Set look once your person agrees what to look for; then the buffalo.scout event wakes you when something new fits, if your app supports MCP events. It never says they qualify or meet a rule, a way marked `barred` quotes the source that rules it out, `allowUntil` counts only times an office states, and a purchase already happened: it is not an open request. You never apply or write to anyone for them.",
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
      const plan = planSchema.safeParse(view["plan"]).data;
      return content({
        ...view,
        openings: plan ? besides(plan, view["openings"]) : view["openings"],
        next: plan
          ? planNext(plan)
          : view["look"]
            ? "Show your person what fits, each with its source and closing day, and ask which they want. If they want to sell something, ask what it is and by when, and send look with product and by to get their plan. Keep who they ask with answer."
            : "Nothing is being looked for yet. Ask your person what they're making, what would help and, if they want to sell it, by when. Then send look.",
      });
    },
  );
}
