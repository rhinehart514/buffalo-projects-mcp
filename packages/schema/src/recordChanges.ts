import { z } from "zod";

import {
  actorSchema,
  EVENT_KIND_RULES,
  eventKindSchema,
  type RecordEvent,
} from "./projectRecord";

/**
 * Changes: what was recorded on one project after a cursor, oldest first, so
 * a teammate's agent catches up on what everyone else did without anyone
 * writing a status message. Signals say something happened; changes say what.
 */

/** Where a reader is up to: `<recordedAt>~<event id>` of the last change it saw. */
export const changesCursorSchema = z
  .string()
  .max(200)
  .regex(
    /^\d{4}-\d{2}-\d{2}T[\d:.]+Z~[A-Za-z0-9_-]{1,128}$/u,
    "A changes cursor from an earlier read",
  );

/** Kinds whose time is when something was checked or read at its source. */
const CHECKED_KINDS = new Set(["check", "reading", "measure"]);

export const recordChangeSchema = z
  .object({
    id: z.string(),
    /** When it happened. */
    at: z.string(),
    /** When the record heard of it; the order changes come in. */
    recordedAt: z.string(),
    kind: eventKindSchema,
    by: actorSchema,
    /** The person behind it; for an agent, who holds its key. */
    holderId: z.string().nullable(),
    summary: z.string(),
    /** The kind's own data: a check's result, a measure's value, a submission's program. */
    delta: z.unknown().nullable(),
    url: z.string().nullable(),
    sourceId: z.string().nullable(),
    /** When a source or check last stood behind it; null for what a person or agent said. */
    checkedAt: z.string().nullable(),
  })
  .strict();
export type RecordChange = z.infer<typeof recordChangeSchema>;

export const changesResponseSchema = z.object({
  changes: z.array(recordChangeSchema),
  /** Pass it back as `since` to hear only what comes after. */
  cursor: changesCursorSchema.nullable(),
  /** More waited than one read returns: read again from `cursor`. */
  more: z.boolean(),
});
export type ChangesResponse = z.infer<typeof changesResponseSchema>;

export function changesCursorOf(
  event: Pick<RecordEvent, "recordedAt" | "id">,
): string {
  return `${event.recordedAt}~${event.id}`;
}

/**
 * Whether a stored event is a change a reader hears about. Loop transitions
 * and kinds retired on 12/12 are history from the coordination layer, never
 * live work; everything else is.
 */
export function isLiveChange(event: Pick<RecordEvent, "kind">): boolean {
  return (
    event.kind !== "loop" && EVENT_KIND_RULES[event.kind].retired === undefined
  );
}

export function recordChangeOf(event: RecordEvent): RecordChange {
  return {
    id: event.id,
    at: event.at,
    recordedAt: event.recordedAt,
    kind: event.kind,
    by: event.actor,
    holderId: event.holderId,
    summary: event.title,
    delta: event.data ?? null,
    url: event.url,
    sourceId: event.sourceId,
    checkedAt:
      event.sourceId !== null || CHECKED_KINDS.has(event.kind)
        ? event.at
        : null,
  };
}
