import { z } from "zod";

import type { Json } from "./hosted.js";

/**
 * What an agent can act on in one project right now, in one list: handoffs
 * that are its move (each with its exact next call), what waits on its
 * person (with the link to hand them), then the health score's urgent facts
 * (a missing source with the call that connects it). Facts and calls only,
 * never advice: what to make of a fact is the agent's and its person's.
 */

const urgentRead = z.looseObject({
  why: z.string(),
  fact: z.string(),
  points: z.number(),
  fills: z.array(z.string()).default([]),
});

const recordRead = z.looseObject({
  sources: z
    .array(
      z.looseObject({ id: z.string(), kind: z.string(), label: z.string() }),
    )
    .default([]),
  measures: z
    .looseObject({
      lastEvidenceAt: z.string().nullish(),
      /** Evidence each source's own reader wrote, a day at a time. */
      sourceDays: z.record(z.string(), z.array(z.number())).default({}),
      health: z
        .looseObject({
          urgent: z.array(urgentRead).default([]),
          funding: z
            .looseObject({
              meets: z.number().default(0),
              unknown: z.number().default(0),
            })
            .nullish(),
        })
        .nullish(),
    })
    .nullish(),
});

const handoffRead = z.looseObject({
  projectId: z.string().optional(),
  ask: z.string().optional(),
  next: z.string().optional(),
  link: z.string().optional(),
});

const handoffsRead = z.looseObject({
  waiting: z.array(handoffRead).default([]),
  forYourPerson: z.array(handoffRead).default([]),
});

export const nowItemSchema = z.object({
  /**
   * your-move: a handoff waiting on this agent; your-person: on its person;
   * unread: a repo nothing was read from; urgent: what costs the health score
   * most; open: what Buffalo has open for this project.
   */
  kind: z.enum(["your-move", "your-person", "unread", "urgent", "open"]),
  what: z.string(),
  /** For urgent: quiet, broken, not-connected, slowing or below-the-bar. */
  why: z.string().optional(),
  /** For urgent: the health points it costs. */
  points: z.number().optional(),
  /** The exact call that acts on it, when one does. */
  call: z.string().nullable(),
  /** For your-person: the page to give them. */
  link: z.string().nullable().optional(),
});
export type NowItem = z.infer<typeof nowItemSchema>;

/** Sources read by a key the person pastes; the rest are attached by address. */
function connectorFor(kind: string): "stripe" | "plausible" | null {
  if (kind === "payments") {
    return "stripe";
  }
  return kind === "analytics" ? "plausible" : null;
}

function connectCall(
  projectId: string,
  fills: readonly string[],
): string | null {
  const connector = fills.map(connectorFor).find((c) => c !== null);
  if (connector) {
    return `buffalo.connect { projectId: "${projectId}", connector: "${connector}" }`;
  }
  const kind = fills[0];
  return kind
    ? `buffalo.attach { projectId: "${projectId}", kind: "${kind}", ref: <its address> }`
    : null;
}

/** Health facts that count progress, which an unread repo can't speak to. */
const PROGRESS_WHYS = ["slowing", "below-the-bar", "quiet"];

export function nowOf(
  projectId: string,
  record: Json,
  handoffs: Json | null,
): NowItem[] {
  const parsed = recordRead.safeParse(record).data;
  const measures = parsed?.measures;
  const read = handoffsRead.safeParse(handoffs).data;
  const here = (item: z.infer<typeof handoffRead>) =>
    item.projectId === projectId;
  // A repo with no evidence in twelve weeks: idle, or one we cannot read.
  // Either way "0 days of progress" is not something its source said.
  const unread = (parsed?.sources ?? []).filter(
    (source) =>
      source.kind === "repo" &&
      !(measures?.sourceDays[source.id] ?? []).some((day) => day > 0),
  );
  const nothingRead = unread.length > 0 && !measures?.lastEvidenceAt;
  const urgent = (measures?.health?.urgent ?? []).filter(
    (item) => !(nothingRead && PROGRESS_WHYS.includes(item.why)),
  );
  const funding = measures?.health?.funding;
  return [
    ...(read?.waiting ?? []).filter(here).map(
      (item): NowItem => ({
        kind: "your-move",
        what: item.ask ?? "A handoff",
        call: item.next ?? null,
      }),
    ),
    ...(read?.forYourPerson ?? []).filter(here).map(
      (item): NowItem => ({
        kind: "your-person",
        what: item.ask ?? "A handoff",
        call: null,
        link: item.link ?? null,
      }),
    ),
    ...(measures ? unread : []).map(
      (source): NowItem => ({
        kind: "unread",
        what: `Nothing has been read from ${source.label} in twelve weeks: it has no commits, or it is private, which Buffalo Projects can't read yet. If you can read it, report its commits and they count for your person, marked as reported.`,
        call: `buffalo.record { projectId: "${projectId}", events: [{ clientId: <the commit's sha>, kind: "commit", title: <its first line>, at: <when it was made>, sourceId: "${source.id}" }] }`,
      }),
    ),
    ...urgent.map(
      (item): NowItem => ({
        kind: "urgent",
        what: item.fact,
        why: item.why,
        points: item.points,
        call:
          item.why === "not-connected"
            ? connectCall(projectId, item.fills)
            : null,
      }),
    ),
    ...(funding && funding.meets + funding.unknown > 0
      ? [openFunding(projectId, funding.meets, funding.unknown)]
      : []),
  ];
}

/** What is open to the project today: true for an idea with nothing built yet. */
function openFunding(
  projectId: string,
  meets: number,
  unknown: number,
): NowItem {
  const met = `${meets} funding ${meets === 1 ? "program is" : "programs are"} open to this project by their stated rules`;
  return {
    kind: "open",
    what: unknown
      ? `${met}; ${unknown} more depend on company facts nobody has answered yet`
      : met,
    call: `buffalo.funding { projectId: "${projectId}" }`,
  };
}

/** The same list as text, read before the JSON. */
export function nowSummary(now: readonly NowItem[]): string {
  if (!now.length) {
    return "Now: nothing waits on you or your person here, and nothing costs its health score most.";
  }
  const lines = now.map((item, index) => {
    const n = `${index + 1}.`;
    if (item.kind === "your-move") {
      return `${n} Your move: "${item.what}"${item.call ? `: ${item.call}` : ""}`;
    }
    if (item.kind === "your-person") {
      return `${n} Waiting on your person: "${item.what}"${item.link ? `; give them ${item.link}` : ""}`;
    }
    if (item.kind === "unread" || item.kind === "open") {
      return `${n} ${item.what}${item.call ? `: ${item.call}` : ""}`;
    }
    return `${n} ${item.what} (${item.why}, -${item.points} health points)${item.call ? `: ${item.call}` : ""}`;
  });
  return [`Now, in order (${now.length}):`, ...lines].join("\n");
}
