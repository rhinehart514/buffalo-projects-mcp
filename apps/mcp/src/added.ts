import {
  addedAnswerSchema,
  fundingAnswerSchema,
  projectAnswerSchema,
} from "@buffalo/schema";
import type { z } from "zod";

import type { Json } from "./hosted.js";

/**
 * What a project's people added to it from Buffalo's own pages, as its record
 * read answers it (`added`): their choice, so buffalo.now says it before any
 * program nobody picked. Who added a thing is not kept, so no line here says
 * it was the person being spoken to.
 */

export const DAY_MS = 86_400_000;

/** YYYY-MM-DD in Buffalo, the day events and deadlines are stated in. */
export function buffaloDay(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
  }).format(at);
}

/** The Buffalo day this many days on. */
export function buffaloDayAfter(at: Date, days: number): string {
  return buffaloDay(new Date(at.getTime() + days * DAY_MS));
}

export type AddedItem = z.infer<typeof addedAnswerSchema>;
export type DatedItem = AddedItem & { readonly date: string };

/** The funding program an added page is about; null for a job or an event. */
export function programIdOf(item: AddedItem): string | null {
  return item.kind === "funding" ? (item.path.split("/").at(-1) ?? null) : null;
}

export interface Added {
  /** Listed, with a day still ahead, soonest first. */
  readonly dated: readonly DatedItem[];
  /** Listed, with no date its source states. */
  readonly undated: number;
  /** Not on Buffalo Projects now; that alone never says it closed. */
  readonly unlisted: readonly AddedItem[];
}

/** What is still ahead of the project; a program someone already applied to is done. */
export function addedOf(
  record: Json | null,
  funding: Json | null,
  now: Date,
): Added {
  const applied = new Set(
    (fundingAnswerSchema.safeParse(funding).data?.programs ?? [])
      .filter((program) => program.submitted)
      .map((program) => program.id),
  );
  const today = buffaloDay(now);
  const items = (projectAnswerSchema.safeParse(record).data?.added ?? [])
    .flatMap((raw) => addedAnswerSchema.safeParse(raw).data ?? [])
    .filter((item) => !applied.has(programIdOf(item) ?? ""));
  const listed = items.filter((item) => item.state !== "gone");
  return {
    dated: listed
      .flatMap((item) =>
        item.date !== null && item.date >= today
          ? [{ ...item, date: item.date }]
          : [],
      )
      .sort((a, b) => a.date.localeCompare(b.date)),
    undated: listed.filter((item) => item.date === null).length,
    unlisted: items.filter((item) => item.state === "gone"),
  };
}

const KIND_WORD: Record<AddedItem["kind"], string> = {
  event: "Event",
  job: "Job",
  funding: "Funding",
};

/** An event happens on its day; a job or a program closes on it. */
export function dayWord(kind: AddedItem["kind"]): "on" | "closes" {
  return kind === "event" ? "on" : "closes";
}

/** The thing itself, in its source's own words, as something already chosen. */
export function addedWords(item: AddedItem): string {
  return [
    `${KIND_WORD[item.kind]} added to it: ${item.title}`,
    item.organization || null,
    item.opensAt ? `applications open ${item.opensAt}` : null,
    item.state === "moved" ? "its date changed since" : null,
    item.state === "unchecked" ? "we can't check it right now" : null,
  ]
    .filter((part) => part !== null)
    .join(", ");
}
