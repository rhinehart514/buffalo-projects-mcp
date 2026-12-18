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
    fork: z
      .boolean()
      .optional()
      .describe("True when it is a fork (gh's isFork). Set aside, not offered first."),
    archived: z
      .boolean()
      .optional()
      .describe("True when it is archived (gh's isArchived). Set aside."),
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
  /**
   * What the person picks from, by id (a candidate's clientId, a project's
   * id); the names are in candidates and projects, said once. The call's
   * selection stays empty until they pick.
   */
  readonly choices?: string[];
  readonly call:
    | {
        tool: "buffalo.start";
        arguments: { projects: never[] };
      }
    | {
        tool: "buffalo.team_ask";
        arguments: { kind: "put-in"; teamId: string; projectIds: string[] };
      }
    | null;
}

/** Newest push first; a candidate without one goes last, in the order sent. */
function byPushed<C extends { pushedAt?: string | undefined }>(
  candidates: readonly C[],
): C[] {
  const at = (c: C) =>
    c.pushedAt ? Date.parse(c.pushedAt) : Number.NEGATIVE_INFINITY;
  return candidates
    .map((candidate, index) => ({ candidate, index }))
    .sort((a, b) => at(b.candidate) - at(a.candidate) || a.index - b.index)
    .map(({ candidate }) => candidate);
}

/** owner and name of a repo as an agent wrote it: owner/name or a URL. */
function repoParts(
  repo: string | undefined,
): { owner: string; name: string } | null {
  if (!repo) {
    return null;
  }
  const match =
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s#?]+)/iu.exec(
      repo,
    ) ?? /^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/u.exec(repo);
  const [, owner, name] = match ?? [];
  return owner && name
    ? {
        owner: owner.toLowerCase(),
        name: name.toLowerCase().replace(/\.git$/u, ""),
      }
    : null;
}

/** Owners that two or more candidate repos share: maybe an organization, maybe a team. */
function sharedOwners(candidates: readonly PlannedCandidate[]): string[] {
  const counts = new Map<string, number>();
  for (const candidate of candidates) {
    const owner = repoParts(candidate.repo)?.owner;
    if (owner) {
      counts.set(owner, (counts.get(owner) ?? 0) + 1);
    }
  }
  return [...counts].filter(([, n]) => n > 1).map(([owner]) => owner);
}

/** A name with case, spaces and punctuation gone: "Buffalo Projects" is "buffalo-projects". */
const nameKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/gu, "");

/** Names a tool or a first try leaves behind; never a project someone is building. */
const PLACEHOLDERS = new Set(
  [
    "my project",
    "new project",
    "untitled",
    "unsorted activity",
    "test",
    "demo",
    "example",
    "hello world",
    "scratch",
    "sandbox",
    "playground",
    "temp",
    "tmp",
  ].map(nameKey),
);

/** How many new candidates are offered at once: a first pick, not an import. */
export const PICK_NOW = 5;

type Sent = Pick<Candidate, "clientId" | "fork" | "archived">;

/**
 * Why each new candidate is left out of the first pick, by clientId: a fork,
 * an archived repo, a profile repo, a placeholder name, or a name the person
 * already has here or sent twice. The person can still pick it; nothing is
 * decided for them, it is only not offered first.
 */
export function setAside(
  plan: Plan,
  sorted: readonly PlannedCandidate[],
  sent: readonly Sent[],
): Map<string, string> {
  const flags = new Map(sent.map((c) => [c.clientId, c]));
  const held = new Map(plan.projects.map((p) => [nameKey(p.name), p.name]));
  const seen = new Map<string, string>();
  const out = new Map<string, string>();
  for (const candidate of sorted) {
    if (candidate.status !== "new") {
      continue;
    }
    const key = nameKey(candidate.name);
    const repo = repoParts(candidate.repo);
    const same = held.get(key);
    const twin = seen.get(key);
    const why = flags.get(candidate.clientId)?.fork
      ? "A fork of someone else's repo."
      : flags.get(candidate.clientId)?.archived
        ? "Archived on GitHub."
        : repo && repo.name === repo.owner
          ? "A GitHub profile repo, not a project."
          : PLACEHOLDERS.has(key)
            ? "A placeholder name."
            : same
              ? `Same name as their project ${same}: it may be the same thing. If it is, buffalo.attach adds this to that project instead.`
              : twin
                ? `Same name as ${twin} in this list: it may be the same project (one start can take both its repo and its site).`
                : null;
    if (why) {
      out.set(candidate.clientId, why);
    } else if (key) {
      seen.set(key, candidate.clientId);
    }
  }
  return out;
}

/** Their own projects that look left over: a placeholder name, or a name two of them share. */
export function leftovers(
  projects: Plan["projects"],
): { ids: string[]; why: string }[] {
  const byName = new Map<string, Plan["projects"]>();
  for (const project of projects) {
    const key = nameKey(project.name);
    byName.set(key, [...(byName.get(key) ?? []), project]);
  }
  return [...byName].flatMap(([key, group]) =>
    PLACEHOLDERS.has(key)
      ? [{ ids: group.map((p) => p.id), why: "A placeholder name." }]
      : group.length > 1
        ? [
            {
              ids: group.map((p) => p.id),
              why: `${group.length} projects share the name ${group[0]?.name ?? ""}.`,
            },
          ]
        : [],
  );
}

export function onboardSteps(
  plan: Plan,
  candidates: readonly PlannedCandidate[],
  aside: ReadonlyMap<string, string> = new Map(),
): Step[] {
  const fresh = candidates.filter((c) => c.status === "new");
  const offered = fresh.filter((c) => !aside.has(c.clientId));
  const now = offered.slice(0, PICK_NOW);
  const waiting = offered.length - now.length;
  const projects: Step = fresh.length
    ? {
        id: "projects",
        done: false,
        says: [
          `${fresh.length} not on Buffalo Projects yet. Don't bring them all in: ask your person which one or two they are working on now, and never pick for them.`,
          now.length
            ? `choices holds the ${now.length} pushed most recently, by clientId; their names are in candidates.`
            : "None is offered first: each new candidate's setAside says why. Your person can still pick one.",
          aside.size && now.length
            ? `${aside.size} set aside (a fork, a profile repo, a placeholder or a second copy: each candidate's setAside says which); your person can still pick one.`
            : null,
          waiting ? `${waiting} older wait.` : null,
          "Whatever they leave stays where it is and can come in any time: call buffalo.onboard again with what they are building then.",
          `For each one they pick, copy its clientId, name, line, repo and site from candidates into the call's projects, which is empty until they do: sent as it is, it is refused. Up to ${START_MAX} per call. Then call buffalo.onboard again to see them as yours.`,
        ]
          .filter((line) => line !== null)
          .join(" "),
        choices: now.map((c) => c.clientId),
        call: {
          tool: "buffalo.start",
          arguments: { projects: [] },
        },
      }
    : candidates.length
      ? {
          id: "projects",
          done: true,
          says: "Nothing new to start: every candidate is already theirs, on someone else's project, or unreadable (each note says which).",
          call: null,
        }
      : plan.projects.length
        ? {
            id: "projects",
            done: true,
            says: `${plan.projects.length} here already (projects). Nothing new was sent to check. When your person starts on something new, send that repo or site as a candidate and it is offered; nothing else needs bringing in.`,
            call: null,
          }
        : {
            id: "projects",
            done: false,
            says: "Nothing here yet and no candidates sent. Ask your person what they are working on now, one or two things, and send those repos or sites as candidates (the repo you are in counts; gh repo list --json name,url,description,pushedAt,isFork,isArchived --limit 30 lists the rest). An idea with no repo starts with buffalo.start and a name alone.",
            call: null,
          };

  const onTeam = plan.teams.length > 0;
  const owners = sharedOwners(candidates);
  const ownerHint = owners.length
    ? ` Repos under ${owners.join(", ")} share an owner: if that isn't your person's own GitHub account, it may be an organization they build with, a hint to ask about a team, nothing more.`
    : "";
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

  const left = new Set(leftovers(plan.projects).flatMap((group) => group.ids));
  const unplaced = plan.projects.filter((project) => !project.team);
  const real = unplaced.filter((project) => !left.has(project.id));
  const first = plan.teams[0];
  const putIn: Step =
    onTeam && first
      ? unplaced.length
        ? {
            id: "put-in",
            done: false,
            says: [
              `${unplaced.length} of your person's projects in no team.`,
              real.length < unplaced.length
                ? `choices holds ${real.length} by id; the other ${unplaced.length - real.length} look left over (leftovers says why).`
                : "choices holds them by id.",
              `Their names are in projects. Ask which go in ${plan.teams.length > 1 ? "which team" : first.name}; a project can stay out, and never pick for them. Put only the ids they pick into the call's projectIds, which is empty until they do: sent as it is, it is refused. Up to 10 per call.`,
            ].join(" "),
            choices: real.map((p) => p.id),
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
            says: plan.projects.length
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

/**
 * Points at the open step; its own says and choices carry the detail, once.
 * A team is optional, so with a project and no team nothing is left to do.
 */
function nextOf(plan: Plan, steps: readonly Step[]): string {
  const at = steps.findIndex((step) => !step.done);
  const open = steps[at];
  if (!open) {
    return "Nothing left to set up. buffalo.now reads what needs them; a new repo or site comes in whenever you send it here.";
  }
  if (open.id === "team" && plan.projects.length > 0) {
    return "Set up: nothing more is needed. buffalo.now reads what needs them, and a new repo or site comes in whenever you send it here. A team is optional (steps[1] says how), only if they build with other people.";
  }
  return `Next: the ${open.id} step (steps[${at}]: its says${open.choices ? " and choices" : ""}). Nothing was written; every change waits for your person's pick.`;
}

const inputSchema = {
  candidates: z
    .array(candidateSchema)
    .max(ONBOARD_MAX)
    .optional()
    .describe(
      `Up to ${ONBOARD_MAX} repos or sites your person has; one is enough (the repo you are working in). Leave it out to read only their projects, teams and wants.`,
    ),
};

/** appUri: the card a host draws the list in, when it draws MCP Apps. */
export function registerOnboardTool(server: McpServer, appUri?: string): void {
  server.registerTool(
    "buffalo.onboard",
    {
      title: "Plan bringing projects in",
      description: `Read-only: writes nothing. Call it first when your person says to bring a project in or set up their team, and when you are working in a repo that buffalo.now does not show. Send the repos and sites your person really has (the repo you are in, the ones they name, gh repo list; never a sample or test project): candidates, each { clientId, name, line?, repo?, site?, pushedAt?, fork?, archived? }. Returns candidates newest push first, each with status new (not on Buffalo Projects), yours (already one of their projects: projectId), taken (on someone else's project; whose stays private) or invalid (the address can't be read; note says why), and setAside when a new one looks like a fork, a profile repo, a placeholder or a second copy of something they have; projects (their own, each with the team it is in), leftovers (their own projects that look like placeholders or share a name), teams (each with role and link), wants (what they said they want from Buffalo), and steps in order: projects (buffalo.start with the one or two they are working on now, never the whole list; choices offers the ${PICK_NOW} newest by clientId), team (start one or join one with a link, their choice), put-in (their projects into their team), each with done, says and the exact call. next names the open step. This is not a one-time import: call it again whenever your person starts on something new, with that one repo or site. Then apply with buffalo.start and buffalo.team_ask. You cannot publish or change a project's ownership or status.`,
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
          body: JSON.stringify({
            // fork and archived only decide what is offered first, here.
            candidates: candidates.map(
              ({ fork: _fork, archived: _archived, ...sent }) => sent,
            ),
          }),
          timeoutMs: 25_000,
        }),
      );
      const ordered = byPushed(plan.candidates);
      const aside = setAside(plan, ordered, candidates);
      const sorted = ordered.map((candidate) => {
        const why = aside.get(candidate.clientId);
        return candidate.status === "taken"
          ? {
              ...candidate,
              // The card shows note to the person; hint is for the agent.
              note: "Already on someone else’s project. If it’s a teammate’s, ask them for their team’s join link.",
              hint: TAKEN_HINT,
            }
          : why
            ? { ...candidate, note: why, setAside: why }
            : candidate;
      });
      const steps = onboardSteps(plan, sorted, aside);
      const next = nextOf(plan, steps);
      // The plain line first: a host that draws no card shows it, not JSON.
      return content(
        {
          ...plan,
          candidates: sorted,
          leftovers: leftovers(plan.projects),
          steps,
          next,
        },
        next,
      );
    },
  );
}
