/*
 * Where each part of the record is read and written, once: the MCP server and
 * the CLI build every address here. Paths only; the session holds the origin.
 */

type Query = Readonly<Record<string, string | undefined>>;

/** The path with the values that were given; none leaves it bare. */
function withQuery(path: string, query: Query): string {
  const given = Object.entries(query)
    .filter((pair): pair is [string, string] => Boolean(pair[1]))
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`);
  return given.length ? `${path}?${given.join("&")}` : path;
}

const PROJECTS = "/api/projects";
const TEAMS = "/api/teams";
const HANDOFFS = "/api/handoffs";

const inProject = (projectId: string, part = "") =>
  `${PROJECTS}/${encodeURIComponent(projectId)}${part}`;
const inTeam = (teamId: string, part = "") =>
  `${TEAMS}/${encodeURIComponent(teamId)}${part}`;

export const recordRoutes = {
  projects: (query: { teamId?: string | undefined } = {}) =>
    withQuery(PROJECTS, query),
  /** What bringing repos and sites in would do; writes nothing. */
  plan: () => `${PROJECTS}/plan`,
  /** What is kept about the person, counted in full. */
  kept: () => `${PROJECTS}/kept`,
  /** The project a source belongs to. */
  lookup: (query: { kind: string; ref: string }) =>
    withQuery(`${PROJECTS}/lookup`, query),

  project: (projectId: string) => inProject(projectId),
  brief: (projectId: string, query: { format?: "md" } = {}) =>
    withQuery(inProject(projectId, "/brief"), query),
  changes: (projectId: string, query: { since?: string | undefined } = {}) =>
    withQuery(inProject(projectId, "/changes"), query),
  events: (projectId: string, query: { limit?: number } = {}) =>
    withQuery(inProject(projectId, "/events"), {
      limit: query.limit?.toString(),
    }),
  sources: (projectId: string) => inProject(projectId, "/sources"),
  connections: (projectId: string) => inProject(projectId, "/connections"),
  agentHelp: (projectId: string) => inProject(projectId, "/agent-help"),
  sharedNotes: (projectId: string, query: { token?: string } = {}) =>
    withQuery(inProject(projectId, "/shared-notes"), query),
  orderPage: (projectId: string) => inProject(projectId, "/order-page"),
  scout: (projectId: string) => inProject(projectId, "/scout"),
  funding: (projectId: string, query: { program?: string | undefined } = {}) =>
    withQuery(inProject(projectId, "/funding"), query),
  projectHandoffs: (projectId: string, query: { state?: "all" } = {}) =>
    withQuery(inProject(projectId, "/handoffs"), query),
  projectHandoff: (projectId: string, handoffId: string) =>
    inProject(projectId, `/handoffs/${encodeURIComponent(handoffId)}`),
  handoffRules: (projectId: string) => inProject(projectId, "/handoff-rules"),

  handoffs: (query: { since?: string | undefined } = {}) =>
    withQuery(HANDOFFS, query),
  handoff: (handoffId: string) =>
    `${HANDOFFS}/${encodeURIComponent(handoffId)}`,

  teams: () => TEAMS,
  /** Asks that name no team yet: starting one, reading a join link. */
  newTeamAsks: () => `${TEAMS}/asks`,
  team: (teamId: string, query: { grouping?: string | undefined } = {}) =>
    withQuery(inTeam(teamId), query),
  teamChanges: (teamId: string, query: { since?: string | undefined } = {}) =>
    withQuery(inTeam(teamId, "/changes"), query),
  teamAsks: (teamId: string) => inTeam(teamId, "/asks"),
  teamValues: (teamId: string) => inTeam(teamId, "/values"),

  agents: () => "/api/agents",
  person: () => "/api/agents/person",
  roles: () => "/api/agents/roles",
  week: (query: { cursor?: string | undefined } = {}) =>
    withQuery("/api/week", query),
  queue: () => "/api/queue",

  /** Trades the code a terminal sign-in ends with for its key. */
  cliKeyExchange: () => "/api/builder/api-key/exchange",
} as const;
