/**
 * Compact JSON: agents parse it, and indentation was over half of every
 * answer (a project read went from 47K to 19K characters without it).
 */
export function jsonText<T>(value: T): string {
  return JSON.stringify(value);
}

export function content<T>(value: T, summary?: string) {
  const blocks: { type: "text"; text: string }[] = [];
  if (summary) {
    blocks.push({ type: "text", text: summary });
  }
  blocks.push({ type: "text", text: jsonText(value) });
  return { content: blocks };
}
