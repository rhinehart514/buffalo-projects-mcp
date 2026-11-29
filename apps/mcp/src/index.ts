import { fileURLToPath } from "node:url";
import { realpathSync } from "node:fs";

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

export {
  buffaloMcpPackage,
  buffaloResources,
  accountCapabilityBoundary,
  profileCardResourceUri,
} from "./constants.js";
export {
  type HostedRequestContext,
  withHostedRequestContext,
} from "./context.js";
export { buffaloPrompts, readBuffaloResource } from "./resources.js";
export { buffaloTools } from "./tools.js";
export { createBuffaloMcpServer } from "./server.js";

import { createBuffaloMcpServer } from "./server.js";

export async function runStdioServer(): Promise<void> {
  const server = createBuffaloMcpServer();
  const transport = new StdioServerTransport();

  await server.connect(transport);
}

function invokedAsBin(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return realpathSync(entry) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (invokedAsBin()) {
  const wantsHttp =
    process.env["MCP_TRANSPORT"]?.toLowerCase() === "http" ||
    process.argv.includes("--http");
  if (wantsHttp) {
    const { runHttpServer } = await import("./http.js");
    await runHttpServer();
  } else {
    await runStdioServer();
  }
}
