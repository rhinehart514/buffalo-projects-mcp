import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { registerRecordTools } from "./recordTools.js";

export { createBuffaloMcpServer } from "./server.js";
export {
  type HostedRequestContext,
  withHostedRequestContext,
} from "./context.js";
export { RECORD_TOOL_NAMES } from "./recordTools.js";

const RECORD_INSTRUCTIONS = [
  "Buffalo Projects: the project record, acting as this agent key.",
  "",
  "Start with buffalo.portfolio to see every project you can reach, and buffalo.inbox for work handed to you. Read buffalo.project before working on a project: its brief says what you may touch, and your writes carry its version.",
  "",
  "Everything you record is private and attributed to this key. A person publishes, changes a project's status and answers requests; you never do.",
  "",
  "This connection keeps no session. Every write sends the briefVersion buffalo.project returned. To hear about changes, call buffalo.wait and pass its last cursor back as since, instead of subscribing to resources.",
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
