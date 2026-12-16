import { RECORD_LIMITS } from "@buffalo/schema";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { content } from "./format.js";
import { call } from "./hosted.js";
import { START_MAX, TAKEN_HINT } from "./startTool.js";

/**
 * buffalo.onboard: the plan before anything is written. The agent sends the
 * repos and sites it found; the record says which are new, which are already
 * the person's, and which are on someone else's project (never whose), with
 * the person's projects, teams and wants and the ordered calls that follow.
 * The person picks; buffalo.start applies only what they picked.
 */

const ONBOARD_MAX = 30;

const candidateSchema = z
  .object({
    clientId: z
      .string()
      .trim()
      .min(1)
      .max(RECORD_LIMITS.clientId)
      .describe(
        `Your stable id for it, the one buffalo.start will get: e.g. "github:owner/name".`,
      ),
    name: z.string().trim().min(1).max(RECORD_LIMITS.nameLength),
    line: z
      .string()
      .trim()
      .max(RECORD_LIMITS.lineLength)
      .optional()
      .describe(
        "One line: what it is. Leave it out to use the repo's description.",
      ),
    repo: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .describe("owner/name or a GitHub URL."),
    site: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .describe("Its public site (https://...)."),
    pushedAt: z.iso
      .datetime({ offset: true })
      .optional()
      .describe(
        "When the repo was last pushed (ISO 8601, from gh repo list --json pushedAt). Only orders the list, newest first.",
      ),
  })
  .strict();

type Candidate = z.infer<typeof candidateSchema>;

const planSchema = z.object({
  candidates: z.array(
    z.looseObject({
      clientId: z.string(),
      name: z.string(),
      line: z.string().optional(),
      repo: z.string().optional(),
      site: z.string().optional(),
      pushedAt: z.string().optional(),
      status: z.enum(["new", "yours", "taken", "invalid"]),
      projectId: z.string().nullable(),
      note: z.string(),
    }),
  ),
  projects: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      team: z
        .object({ id: z.string(), name: z.string().nullable() })
        .nullable(),
    }),
  ),
  teams: z.array(
    z.looseObject({
      id: z.string(),
      name: z.string(),
      role: z.string(),
      link: z.string(),
    }),
  ),
  wants: z.array(z.string()),
});

type Plan = z.infer<typeof planSchema>;
type PlannedCandidate = Plan["candidates"][number];

interface Step {
  readonly id: "projects" | "team" | "put-in";
  readonly done: boolean;
  readonly says: string;
  /** What the person picks from; the call's selection stays empty until they do. */
  readonly choices?:
    | ReturnType<typeof startArguments>[]
    | { id: string; name: string }[];
  readonly call:
    | {
        tool: "buffalo.start";
        arguments: { projects: ReturnType<typeof startArguments>[] };
      }
    | {
        tool: "buffalo.team_ask";
        arguments: { kind: "put-in"; teamId: string; projectIds: string[] };
      }
    | null;
}

/** Newest push first; a candidate without one goes last, in the order sent. */
function byPushed(candidates: readonly PlannedCandidate[]): PlannedCandidate[] {
  const at = (c: PlannedCandidate) =>
    c.pushedAt ? Date.parse(c.pushedAt) : Number.NEGATIVE_INFINITY;
  return candidates
    .map((candidate, index) => ({ candidate, index }))
    .sort((a, b) => at(b.candidate) - at(a.candidate) || a.index - b.index)
    .map(({ candidate }) => candidate);
}

/** The GitHub owner of a repo as an agent wrote it: owner/name or a URL. */
function ownerOf(repo: string | undefined): string | null {
  if (!repo) {
    return null;
  }
  const match =
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/[^/\s]+/iu.exec(repo) ??
    /^([A-Za-z0-9-]+)\/[A-Za-z0-9._-]+$/u.exec(repo);
  return match?.[1]?.toLowerCase() ?? null;
}

/** Owners that two or more candidate repos share: maybe an organization, maybe a team. */
function sharedOwners(candidates: readonly PlannedCandidate[]): string[] {
  const counts = new Map<string, number>();
  for (const candidate of candidates) {
    const owner = ownerOf(candidate.repo);
    if (owner) {
      counts.set(owner, (counts.get(owner) ?? 0) + 1);
    }
  }
  return [...counts].filter(([, n]) => n > 1).map(([owner]) => owner);
}

/** What buffalo.start takes for one candidate; JSON leaves out what is missing. */
function startArguments(candidate: PlannedCandidate) {
  return {
    clientId: candidate.clientId,
    name: candidate.name,
    line: candidate.line || undefined,
    repo: candidate.repo,
    site: candidate.site,
  };
}

export function onboardSteps(
  plan: Plan,
  candidates: readonly PlannedCandidate[],
): Step[] {
  const fresh = candidates.filter((c) => c.status === "new");
  const projects: Step = fresh.length
    ? {
        id: "projects",
        done: false,
        says: `${fresh.length} ${fresh.length === 1 ? "is" : "are"} not on Buffalo Projects yet. Show your person the list and ask which ones they're really building; never pick for them (a card that draws this list shows checkboxes, none ticked). Put only the choices they pick into the call's projects, which is empty until they do: sent as it is, it is refused. Up to ${START_MAX} per call: send more in a second call. Then call buffalo.onboard again to see them as yours.`,
        choices: fresh.map(startArguments),
        call: {
          tool: "buffalo.start",
          arguments: { projects: [] },
        },
      }
    : {
        id: "projects",
        done: true,
        says: candidates.length
          ? "Nothing new to start: every candidate is already theirs, on someone else's project, or unreadable (each note says which)."
          : "No candidates sent. List your person's repos (gh repo list --json name,url,description,pushedAt) and sites, and call buffalo.onboard with them.",
        call: null,
      };

  const onTeam = plan.teams.length > 0;
  const owners = sharedOwners(candidates);
  const ownerHint = owners.length
    ? ` Repos under ${owners.join(", ")} share an owner: if that isn't your person's own GitHub account, it may be an organization they build with, a hint to ask about a team, nothing more.`
    : "";
  const ownIds = plan.projects.map((project) => project.id);
  const team: Step = onTeam
    ? {
        id: "team",
        done: true,
        says: `On ${plan.teams.map((t) => t.name).join(", ")}.`,
        call: null,
      }
    : {
        id: "team",
        done: false,
        says: `Your person is on no team. Ask them whether to start one (buffalo.team_ask { kind: "start", name, projectIds }: the name they give, and the projects of theirs to put in it) or join one with a link a teammate gives them (buffalo.team_ask { kind: "join", link }). Either is their choice; a team is optional.${ownerHint}`,
        call: null,
      };

  const unplaced = plan.projects.filter((project) => !project.team);
  const first = plan.teams[0];
  const putIn: Step =
    onTeam && first
      ? unplaced.length
        ? {
            id: "put-in",
            done: false,
            says: `${unplaced.length} of your person's projects ${unplaced.length === 1 ? "is" : "are"} in no team (${unplaced.map((p) => p.name).join(", ")}). Ask them which go in ${plan.teams.length > 1 ? "which team" : first.name}; never pick for them. Put only the ids of the choices they pick into the call's projectIds, which is empty until they do: sent as it is, it is refused. Up to 10 per call.`,
            choices: unplaced.map((p) => ({ id: p.id, name: p.name })),
            call: {
              tool: "buffalo.team_ask",
              arguments: {
                kind: "put-in",
                teamId: first.id,
                projectIds: [],
              },
            },
          }
        : {
            id: "put-in",
            done: true,
            says: ownIds.length
              ? "Every project of theirs is in a team."
              : "No projects of theirs yet.",
            call: null,
          }
      : {
          id: "put-in",
          done: false,
          says: "After the team step. A team they start takes its projectIds with it; after joining one, call buffalo.onboard again for the put-in call.",
          call: null,
        };
  return [projects, team, putIn];
}

function nextOf(steps: readonly Step[]): string {
  const open = steps.find((step) => !step.done);
  if (!open) {
    return "Nothing left to set up. Read their projects with buffalo.project.";
  }
  return `Next: the ${open.id} step. ${open.says} Nothing was written; every change waits for your person's pick.`;
}

const inputSchema = {
  candidates: z
    .array(candidateSchema)
    .max(ONBOARD_MAX)
    .optional()
    .describe(
      `Up to ${ONBOARD_MAX} repos or sites your person has. Leave it out to read only their projects, teams and wants.`,
    ),
};

/** appUri: the card a host draws the list in, when it draws MCP Apps. */
export function registerOnboardTool(server: McpServer, appUri?: string): void {
  server.registerTool(
    "buffalo.onboard",
    {
      title: "Plan bringing projects in",
      description: `Read-only: writes nothing. Call it first when your person says to bring their projects in or set up their team. Send the repos and sites you found that your person really has (gh repo list, the ones they name; never a sample or test project): candidates, each { clientId, name, line?, repo?, site?, pushedAt? }. Returns candidates newest push first, each with status new (not on Buffalo Projects), yours (already one of their projects: projectId), taken (on someone else's project; whose stays private) or invalid (the address can't be read; note says why); projects (their own, each with the team it is in), teams (each with role and link), wants (what they said they want from Buffalo), and steps in order: projects (buffalo.start with the new ones, only the ones your person picks), team (start one or join one with a link, their choice), put-in (their projects into their team), each with done, says and the exact call. next says what to do now. Then apply with buffalo.start and buffalo.team_ask. You cannot publish or change a project's ownership or status.`,
      inputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      _meta: appUri
        ? { ui: { resourceUri: appUri, visibility: ["model", "app"] } }
        : undefined,
    },
    async (rawInput) => {
      const candidates: Candidate[] =
        z.object(inputSchema).parse(rawInput).candidates ?? [];
      const plan = planSchema.parse(
        await call("/api/projects/plan", "plan bringing projects in", {
          method: "POST",
          body: JSON.stringify({ candidates }),
          timeoutMs: 25_000,
        }),
      );
      const sorted = byPushed(plan.candidates).map((candidate) =>
        candidate.status === "taken"
          ? {
              ...candidate,
              // The card shows note to the person; hint is for the agent.
              note: "Already on someone else’s project. If it’s a teammate’s, ask them for their team’s join link.",
              hint: TAKEN_HINT,
            }
          : candidate,
      );
      const steps = onboardSteps(plan, sorted);
      return content({
        ...plan,
        candidates: sorted,
        steps,
        next: nextOf(steps),
      });
    },
  );
}
