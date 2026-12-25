import { agentToolActs, type AgentToolName } from "@buffalo/schema";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";

/**
 * What each kind of buffalo.* tool does, in the hints clients read. Every
 * hint is stated: a client that finds one missing assumes the worst (a tool
 * that may destroy things and reach anywhere) and asks the person about a
 * plain read.
 */

/** Reads the person's own record and nothing else. */
const READS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

/** Writes to the record; sending the same thing twice changes nothing more. */
const WRITES = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

/** Writes, and reaches outside it: reads an address, or makes a link anyone can open. */
const WRITES_OUTSIDE = { ...WRITES, openWorldHint: true } as const;

const HINTS = {
  reads: READS,
  writes: WRITES,
  "writes-outside": WRITES_OUTSIDE,
} as const;

/** Ties a tool to the card (an MCP App) a host draws its answer in, when there is one. */
export function cardMeta(appUri: string | undefined) {
  return appUri
    ? { ui: { resourceUri: appUri, visibility: ["model", "app"] } }
    : undefined;
}

export function hintsFor(tool: AgentToolName): ToolAnnotations {
  return HINTS[agentToolActs(tool)];
}
