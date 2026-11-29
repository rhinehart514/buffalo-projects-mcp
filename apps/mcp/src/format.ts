import { projectSchema } from "@buffalo/schema";
import { z } from "zod";

import { suggestEvidenceInputSchema } from "./schemas.js";

export function jsonText<T>(value: T): string {
  return JSON.stringify(value, null, 2);
}

export function content<T>(value: T, summary?: string) {
  const blocks: { type: "text"; text: string }[] = [];
  if (summary) {
    blocks.push({ type: "text", text: summary });
  }
  blocks.push({ type: "text", text: jsonText(value) });
  return { content: blocks };
}

export function resourceContents<T>(uri: string, value: T) {
  return {
    contents: [
      {
        uri,
        mimeType: "application/json",
        text: jsonText(value),
      },
    ],
  };
}

export function evidenceInput(
  input: z.infer<typeof suggestEvidenceInputSchema>,
) {
  return {
    markdown: input.markdown,
    context: input.context,
    project: input.project ? projectSchema.parse(input.project) : undefined,
  };
}
