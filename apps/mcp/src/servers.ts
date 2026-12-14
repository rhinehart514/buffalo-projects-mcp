import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { registerRecordTools } from "./recordTools.js";

export {
  type HostedRequestContext,
  withHostedRequestContext,
} from "./context.js";
export { RECORD_TOOL_NAMES, registerRecordTools } from "./recordTools.js";
export { TEAM_TOOL_NAMES } from "./teamTools.js";

export const RECORD_INSTRUCTIONS = [
  "Buffalo Projects: your person's projects, kept true from evidence (commits, deploys, site checks, payments), and what is open to them in Western New York.",
  "",
  "First calls, in order:",
  "1. buffalo.project with no projectId: every project you can reach. projects[].project.id is the projectId the other tools take; its next field says what to call after it.",
  "2. buffalo.project { projectId }: the record, what moves its Stage next and the owners' notes.",
  "3. buffalo.funding { projectId }: the programs open to it, and one program's packet to draft from.",
  "4. buffalo.team: the teams your person is on; with a teamId, the team's table of projects and their measures. buffalo.column writes in a team's value column.",
  "",
  "Rules: everything you record is private and attributed to this key. Stage moves only on what a source shows, never on what is typed. Only a person publishes, changes a project's status, sends an application, or starts a team or changes who is on it.",
  "",
  "This connection keeps no session: to catch up on changes, pass buffalo.project the changesCursor from your last read as since.",
].join("\n");

/**
 * The project record, as the web app serves it on its hosted MCP route to
 * agent keys and account keys alike. The record APIs behind each tool still
 * enforce who may use it.
 */
export function createProjectRecordMcpServer(): McpServer {
  const server = new McpServer(
    { name: "buffalo-projects-record", version: "0.1.0" },
    { instructions: RECORD_INSTRUCTIONS },
  );
  registerRecordTools(server);
  return server;
}
