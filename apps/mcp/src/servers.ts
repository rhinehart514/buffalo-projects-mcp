import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { registerRecordTools } from "./recordTools.js";

export { createBuffaloMcpServer } from "./server.js";
export {
  type HostedRequestContext,
  withHostedRequestContext,
} from "./context.js";
export { RECORD_TOOL_NAMES } from "./recordTools.js";

const RECORD_INSTRUCTIONS = [
  "Buffalo Projects: your person's projects and what happens on them, read and written as this agent key.",
  "",
  "First calls, in order:",
  "1. buffalo.portfolio: every project you can reach. projects[].project.id is the projectId the other tools take; its next field says what to call after it.",
  "2. buffalo.project { projectId }: the brief (what it is, what you may touch, what's left to the next Stage) and its briefVersion. Every write must send that briefVersion.",
  "3. buffalo.inbox: work handed to you. Claim an item with buffalo.loop before working on it; record what you did with buffalo.record.",
  "",
  "Rules: everything you record is private and attributed to this key. Each surface in the brief (repo, site, users, money, outreach, public) is Free, Free with undo, Ask first or Never. For Ask first, call buffalo.ask and wait for a person; never do a Never. Only a person publishes, changes a project's status or answers requests.",
  "",
  "This connection keeps no session: pass briefVersion on writes, and to hear about changes call buffalo.wait with its last cursor as since.",
].join("\n");

/**
 * What the web app serves on its hosted MCP route. Kept to this one module so
 * the web bundle imports the servers without the stdio entry point.
 *
 * The project record alone, for the hosted route the web app serves to agent
 * keys. Unlike createBuffaloMcpServer it never reads BUFFALO_PROJECT_RECORD:
 * the caller decided to serve the record, and the record APIs behind each
 * tool still enforce who may use it. Account tools are left out because they
 * call routes that take an account key, not an agent key.
 */
export function createProjectRecordMcpServer(): McpServer {
  const server = new McpServer(
    { name: "buffalo-projects-record", version: "0.1.0" },
    { instructions: RECORD_INSTRUCTIONS },
  );
  registerRecordTools(server, true);
  return server;
}
