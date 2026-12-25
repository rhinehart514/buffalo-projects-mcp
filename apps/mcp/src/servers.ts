export {
  type HostedRequestContext,
  withHostedRequestContext,
} from "./context.js";
export { RECORD_TOOL_NAMES, registerRecordTools } from "./recordTools.js";
export { TEAM_TOOL_NAMES } from "./teamTools.js";
export { FUNDING_TOOL_NAMES } from "./fundingTools.js";
export { SCOUT_TOOL_NAMES } from "./scoutTool.js";
export {
  compactHandoffList,
  HANDOFF_PROMPT_NAME,
  HANDOFF_TOOL_NAMES,
} from "./handoffTools.js";
export type { Json } from "./hosted.js";
export {
  ANSWER_BUDGET,
  busiestRow,
  leanAgents,
  leanPortfolio,
  leanRecord,
  RECENT_LIMIT,
} from "./lean.js";
export { ROLE_TOOL_NAMES } from "./roleTools.js";
export { WEEK_TOOL_NAMES } from "./weekTools.js";
export { briefingText } from "./briefing.js";
export { NOW_TOOL_NAMES, hereOf, nowAnswer, personSummary } from "./nowTool.js";
export { cardsOf, cardsSummary, nowOf } from "./nowRead.js";
export {
  ACCOUNT_TOOL_NAMES,
  accountAnswer,
  accountSummary,
} from "./accountTool.js";
export { doneOf, goalsOf, goalsSummary, GOAL_LIMIT } from "./goals.js";
export { yourMoveLine } from "./yourMove.js";

/**
 * Said first on every server an agent connects to: there is no sandbox, so
 * an agent that "tries a tool out" writes into a real person's record.
 */
export const LIVE_SERVICE =
  "This is the live service, not a test or sandbox: every project, record, handoff and report you write is real, attributed, and seen by the person and their teammates. Never write to try a tool out or check that it works; read instead (buffalo.project, search_jobs) and write only what the person asked for.";

export const RECORD_INSTRUCTIONS = [
  "Their work: buffalo.now says what is in play, whose turn it is and the next call; every answer's next does the same.",
  "- buffalo.project with no projectId lists the projects you can reach; projects[].project.id is the projectId other tools take. buffalo.project { projectId }: the record, and what moves its Stage next. Pass changesCursor back as since to catch up.",
  "- New here: buffalo.onboard with the repos and sites you found (writes nothing), then buffalo.start with only the ones your person picks.",
  "- buffalo.handoffs: what is your move, and what waits on your person (give them each link). buffalo.handoff hands work off or moves it.",
  "- buffalo.team: a standup in one call. buffalo.funding: programs open to a project. buffalo.week: their saved searches and applications. buffalo.share: one note on a link they send. buffalo.roles: when they hire.",
  "What you record is private and attributed to this key. Stage moves only on what a source shows. Only a person publishes, sends a link or an application, approves a step, posts a job, changes a project's status or changes who is on a team: give them the link in the answer.",
].join("\n");
