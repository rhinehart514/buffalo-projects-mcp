import type {
  McpServer,
  ToolCallback,
} from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { z } from "zod";

/**
 * In-band wake (12/17): nothing is ever sent to an agent, so every buffalo.*
 * answer starts with one line when handoffs wait on its key or its person.
 * The count is read after the tool's own work, so it includes what that call
 * just did; the host caches it for a few seconds. A count that fails is left
 * out, never in the way of the answer.
 */

export function yourMoveLine(count: number): string {
  return `Waiting on you or your person: ${count} ${count === 1 ? "handoff" : "handoffs"} (buffalo.handoffs)`;
}

function withLine(result: CallToolResult, waiting: number): CallToolResult {
  if (waiting <= 0 || result.isError) {
    return result;
  }
  return {
    ...result,
    content: [
      { type: "text", text: yourMoveLine(waiting) },
      ...result.content,
    ],
  };
}

/** Wraps every buffalo.* tool registered after this on `server`. */
export function withYourMove(
  server: McpServer,
  count: () => Promise<number>,
): void {
  const register = server.registerTool.bind(server);
  const wrapped: McpServer["registerTool"] = (name, config, callback) => {
    if (!name.startsWith("buffalo.")) {
      return register(name, config, callback);
    }
    const forward: ToolCallback<z.ZodObject> = async (args, extra) => {
      // SAFETY: the SDK calls a tool with (args, extra), or (extra) alone
      // when it takes no input; forwarding both as given covers either.
      const result = await (callback as ToolCallback<z.ZodObject>)(args, extra);
      const waiting = await count().catch(() => 0);
      return withLine(result, waiting);
    };
    // SAFETY: `forward` takes and returns exactly what `callback` does.
    const handler = forward as typeof callback;
    return register(name, config, handler);
  };
  server.registerTool = wrapped;
}
