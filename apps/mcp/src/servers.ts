export {
  type HostedRequestContext,
  withHostedRequestContext,
} from "./context.js";
export { RECORD_TOOL_NAMES, registerRecordTools } from "./recordTools.js";
export { TEAM_TOOL_NAMES } from "./teamTools.js";
export { FUNDING_TOOL_NAMES } from "./fundingTools.js";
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
  "This is the live Buffalo Projects service, not a test or sandbox, and there is no test mode: what an agent reads is the real record, and every project, record, handoff and report it writes is real, attributed, and seen by the person and their teammates. Never start a project, record an event, hand off work or file a report to try a tool out or check that it works; read instead (buffalo.project, search_jobs) and write only what the person asked for.";

export const RECORD_INSTRUCTIONS = [
  "Buffalo Projects: your person's own projects and account, kept true from evidence (commits, deploys, site checks, payments), and what is open to them in Western New York.",
  "",
  "Start every session with buffalo.now: the goals in play (open handoffs, the next Stage, program deadlines, tracked applications), whose turn each is and what closes it. Work the ones that are yours. Goals are read from the record, never typed in, and most close themselves when a source shows the work.",
  "",
  "Then, as you need them:",
  "1. buffalo.project with no projectId: every project you can reach. projects[].project.id is the projectId the other tools take; its next field says what to call after it.",
  "   To bring your person's projects in or set up their team, call buffalo.onboard first with the repos and sites you found: it writes nothing and says which are new. Show your person the new ones, call buffalo.start with only the ones they pick (each private to them, its repo's twelve weeks read now), then the team step it names (buffalo.team_ask: start a team, join one with a link, or put their projects in theirs).",
  "2. buffalo.project { projectId }: the record, what moves its Stage next and the owners' notes.",
  "3. buffalo.funding { projectId }: the programs open to it, and one program's packet to draft from.",
  "4. buffalo.team: the teams your person is on; with a teamId, the team's table of projects with each one's stage and what holds it back. buffalo.column writes in a team's value column. A standup or catch-up is buffalo.team plus buffalo.handoffs. To bring someone onto a team your person owns, buffalo.team_ask kind invite makes a one-use link your person sends.",
  "5. buffalo.handoffs: what is your move, oldest first, and what waits on your person (give them each link). buffalo.handoffs { projectId } lists who you can hand work to; buffalo.handoff hands it off, and with a handoffId and state moves one. Each answer's next says the call to make. The hand_off_work prompt walks through it.",
  "6. buffalo.share { projectId, text }: one note about a project (an update, a milestone) on an unlisted link your person sends, without sharing the project.",
  "7. buffalo.week: what is new for the jobs and events searches your person saved since they last looked, and where each job they applied to stands at its source.",
  "8. buffalo.roles, when your person hires: the jobs at the organizations whose page they keep and which need an answer. buffalo.role_draft drafts a new one from their posting; your person posts it.",
  "",
  "Rules: everything you record is private and attributed to this key. Stage moves only on what a source shows, never on what is typed. Only a person publishes a project or sends a link (a shared note or invite reaches only whoever your person sends it to), changes a project's status, sends an application, approves a step an agent asks to take, posts a job or says one is still open, or starts a team or changes who is on it. Renaming a project or changing its one line needs the manage scope (buffalo.update is listed only then); without it, your person edits them on the project's page at https://buffaloprojects.com/projects.",
  "",
  "This connection keeps no session: to catch up on changes, pass buffalo.project the changesCursor from your last read as since.",
].join("\n");
