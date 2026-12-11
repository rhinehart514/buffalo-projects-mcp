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
