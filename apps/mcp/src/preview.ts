import { projectAnswerSchema } from "@buffalo/schema";
import { recordRoutes } from "@buffalo/project-client";
import type {
  McpServer,
  ToolCallback,
} from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { content } from "./format.js";
import { call, type Json } from "./hosted.js";

/**
 * Preview: the live service has no sandbox, so every buffalo.* tool
 * that writes takes `preview: true` and answers what it would send and who
 * would see it, writing nothing. It lets an agent show its person a write
 * before making it, and lets anyone try a tool without leaving a mark.
 * A preview checks the input's shape and that the project is reachable; the
 * record's own rules run only on the real call.
 */

const PREVIEW_HELP = "true: writes nothing, shows what would happen.";

const inputFields = z.record(z.string(), z.instanceof(z.ZodType));
const argsSchema = z.record(z.string(), z.json());
export interface Preview {
  readonly preview: true;
  readonly wrote: false;
  readonly tool: string;
  /** The input this call would send, as given. */
  readonly would: Json;
  /** Who would see what it writes. */
  readonly seenBy: string;
}

/** Who sees a write: the project's people by name when it names a project. */
export async function seenBy(projectId: Json | undefined): Promise<string> {
  const id = z.string().safeParse(projectId).data;
  if (!id) {
    return "Your person, and the people on whatever project or team it lands on, with their agents. Attributed to this key. Nothing here is public.";
  }
  const read = projectAnswerSchema.parse(
    await call(recordRoutes.project(id), "read the project"),
  );
  const names = Object.values(read.people).flatMap((person) =>
    person.name ? [person.name] : [],
  );
  const who = names.length ? names.join(", ") : "the people on the project";
  return `On ${read.project?.name ?? id}: ${who}, and their agents. Attributed to this key. Nothing here is public.`;
}

export function previewText(preview: Preview): string {
  return `Preview only, nothing was written. ${preview.tool} would send what is in \`would\`. Seen by: ${preview.seenBy} Call again without preview to write it.`;
}

/** Adds `preview` to every writing buffalo.* tool registered after this on `server`. */
export function withPreview(server: McpServer): void {
  const register = server.registerTool.bind(server);
  const wrapped: McpServer["registerTool"] = (name, config, callback) => {
    // A capability hands over its whole schema; the older tools, its fields.
    const whole =
      config.inputSchema instanceof z.ZodObject ? config.inputSchema : null;
    const fields = inputFields.safeParse(
      whole?.shape ?? config.inputSchema,
    ).data;
    if (
      !name.startsWith("buffalo.") ||
      config.annotations?.readOnlyHint !== false ||
      !fields
    ) {
      return register(name, config, callback);
    }
    const input = z.object(fields).strict();
    const forward: ToolCallback<z.ZodObject> = async (rawArgs, extra) => {
      const { preview, ...args } = argsSchema.parse(rawArgs);
      if (preview !== true) {
        // SAFETY: the SDK calls a tool that takes input with (args, extra);
        // `args` is that input without the preview flag the tool never sees.
        return (callback as ToolCallback<z.ZodObject>)(args, extra);
      }
      const checked = input.safeParse(args);
      if (!checked.success) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Preview: this input would be refused. ${z.prettifyError(checked.error)}`,
            },
          ],
        } satisfies CallToolResult;
      }
      const answer: Preview = {
        preview: true,
        wrote: false,
        tool: name,
        would: args,
        seenBy:
          name === "buffalo.role_sync"
            ? "Anyone: these jobs go public on Buffalo Projects at once, and ones missing from the list come down. The organization’s team can undo each change."
            : name === "buffalo.save_to_list"
              ? "Only your person, on their own list, where they can change it or take it off. Attributed to this key. Nothing here is public."
              : args["steps"]
                ? "Each person sees only their own steps; nobody else on the project sees one until they accept it. Attributed to this key. Nothing here is public."
                : await seenBy(args["projectId"]),
      };
      return content(answer, previewText(answer));
    };
    // SAFETY: `forward` takes and returns exactly what `callback` does.
    const handler = forward as typeof callback;
    // The same config with one more optional input field.
    const flag = { preview: z.boolean().optional().describe(PREVIEW_HELP) };
    const withFlag = Object.assign({}, config, {
      inputSchema: whole?.extend(flag) ?? { ...fields, ...flag },
      // A preview answers something else, so neither is promised.
      outputSchema: undefined,
    });
    return register(name, withFlag, handler);
  };
  server.registerTool = wrapped;
}
