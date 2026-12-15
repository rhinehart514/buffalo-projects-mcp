/**
 * What the in-chat card's views share: reading a tool's JSON and drawing
 * plain elements. No state here; the card holds that.
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

export const SITE = "https://buffaloprojects.com";

/** The tool's JSON is the last text block; a summary line may come first. */
export function lastText(result: CallToolResult): string {
  const texts = (result.content ?? []).flatMap((block) =>
    block.type === "text" ? [block.text] : [],
  );
  return texts[texts.length - 1] ?? "";
}

/** Text that holds JSON, parsed; anything else fails the parse. */
export const JsonText = z.string().transform((value, context) => {
  try {
    return JSON.parse(value);
  } catch {
    context.addIssue({ code: "custom", message: "Not JSON" });
    return z.NEVER;
  }
});

export function node<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  content = "",
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content) element.textContent = content;
  return element;
}

export const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

export function shortDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** How long ago, in the largest whole unit: "just now", "5m", "3h", "2d", then a date. */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const at = new Date(iso).getTime();
  if (Number.isNaN(at)) return "";
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return days < 7 ? `${days}d ago` : (shortDate(iso) ?? "");
}

/** Where Back goes: a label and how to draw that view again. */
export interface Place {
  readonly label: string;
  readonly draw: () => void;
}
