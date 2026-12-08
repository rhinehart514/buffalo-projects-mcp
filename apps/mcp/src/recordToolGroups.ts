import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { registerAskTools } from "./askTools.js";
import { registerBoardApp } from "./boardApp.js";
import { registerFanoutTools } from "./fanoutTools.js";
import { registerFundingTools } from "./fundingTools.js";
import { registerPipelineTools } from "./pipelineTools.js";
import { registerSignalTools } from "./signalTools.js";
import { registerRecipeTools } from "./recipeTools.js";

/**
 * The record's tools beyond the core ones in recordTools.ts, one register
 * function per capability, each in its own file. Add a line per capability.
 */
const GROUPS: readonly ((server: McpServer, stateless: boolean) => void)[] = [
  registerAskTools,
  registerFanoutTools,
  registerRecipeTools,
  registerBoardApp,
  registerSignalTools,
  registerPipelineTools,
  registerFundingTools,
];

/** `stateless`: the hosted route, where nothing survives between requests. */
export function registerRecordToolGroups(
  server: McpServer,
  stateless: boolean,
): void {
  for (const register of GROUPS) {
    register(server, stateless);
  }
}
