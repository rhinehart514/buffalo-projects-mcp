import { z } from "zod";

import type { Json } from "./hosted.js";

/**
 * What an agent can act on in one project right now, in one list: handoffs
 * that are its move (each with its exact next call), what waits on its
 * person (with the link to hand them), then what holds the project back (a
 * missing source with the call that connects it). The health score orders
 * those facts and stays underneath: an agent gets the fact, never the score
 * or the points. Facts and calls only, never advice: what to make of a fact
 * is the agent's and its person's.
 */

const urgentRead = z.looseObject({
  why: z.string(),
  fact: z.string(),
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
   * unread: a repo nothing was read from; urgent: what holds the project back
   * most; open: what Buffalo has open for this project.
   */
  kind: z.enum(["your-move", "your-person", "unread", "urgent", "open"]),
  what: z.string(),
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

/** Facts that count progress, which an unread repo can't speak to. */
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
        what: `Nothing has been read from ${source.label} in twelve weeks: it has no commits, or it is private. Attach it again with buffalo.attach: when the answer carries install, your person installs the Buffalo Projects GitHub app at that link and a private repo is read from then on. Until then, if you can read it, report its commits and they count for your person, marked as reported.`,
        call: `buffalo.record { projectId: "${projectId}", events: [{ clientId: <the commit's sha>, kind: "commit", title: <its first line>, at: <when it was made>, sourceId: "${source.id}" }] }`,
      }),
    ),
    ...urgent.map(
      (item): NowItem => ({
        kind: "urgent",
        what: item.fact,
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
    return "Now: nothing waits on you or your person here.";
  }
  const lines = now.map((item, index) => {
    const n = `${index + 1}.`;
    if (item.kind === "your-move") {
      return `${n} Your move: "${item.what}"${item.call ? `: ${item.call}` : ""}`;
    }
    if (item.kind === "your-person") {
      return `${n} Waiting on your person: "${item.what}"${item.link ? `; give them ${item.link}` : ""}`;
    }
    // A bare fact such as "Went live in 5 of the last 12 weeks" says nothing
    // without what it is: something holding the project back.
    const lead = item.kind === "urgent" ? "Holds it back: " : "";
    return `${n} ${lead}${item.what}${item.call ? `: ${item.call}` : ""}`;
  });
  return [`Now, in order (${now.length}):`, ...lines].join("\n");
}

/* ---------- the cards their person sees ---------- */

const cardRead = z.looseObject({
  key: z.string(),
  projectId: z.string(),
  projectName: z.string(),
  holder: z.discriminatedUnion("kind", [
    z.looseObject({ kind: z.literal("you") }),
    z.looseObject({ kind: z.literal("person"), name: z.string() }),
    z.looseObject({
      kind: z.literal("agent"),
      label: z.string(),
      whose: z.string(),
    }),
  ]),
  fact: z.string(),
  ageDays: z.number().nullable().default(null),
  button: z.string(),
  link: z.string(),
  closesOn: z.string().nullish(),
  act: z.discriminatedUnion("kind", [
    z.looseObject({ kind: z.literal("handoff"), handoffId: z.string() }),
    z.looseObject({ kind: z.literal("look") }),
    z.looseObject({
      kind: z.literal("source"),
      fills: z.array(z.string()).default([]),
    }),
  ]),
});

const queueRead = z.looseObject({ items: z.array(z.json()).default([]) });

/** Cards named in the first answer; the rest are counted. */
export const CARD_LIMIT = 5;

/**
 * One card from Needs you, the list at the top of their person's Projects
 * screen: the same item, in the same place in the order, with the same key.
 */
export interface NowCard {
  readonly key: string;
  readonly projectId: string;
  readonly project: string;
  /** The fact on the card, in the record's own words. */
  readonly what: string;
  /** Whose move the screen says it is. */
  readonly turn: "your-person" | "someone-else" | "an-agent";
  /** Who that is, as the card names them. */
  readonly who: string;
  /** Whole days it has waited there; null when its start isn't known. */
  readonly days: number | null;
  /** The word on the card's button, and the page it opens for a person. */
  readonly button: string;
  readonly link: string;
  /** The evidence that takes it off the list; null when only a person closes it. */
  readonly closes: string | null;
  /** The call that reads or acts on what the card is about. */
  readonly call: string | null;
}

export interface NowCards {
  readonly cards: readonly NowCard[];
  /** Cards on the screen past the ones listed. */
  readonly more: number;
}

function cardOf(raw: z.infer<typeof cardRead>): NowCard {
  const { holder, act } = raw;
  return {
    key: raw.key,
    projectId: raw.projectId,
    project: raw.projectName,
    what: raw.fact,
    turn:
      holder.kind === "you"
        ? "your-person"
        : holder.kind === "agent"
          ? "an-agent"
          : "someone-else",
    who:
      holder.kind === "you"
        ? "your person"
        : holder.kind === "agent"
          ? `${holder.label} (${holder.whose === "you" ? "your person's" : `${holder.whose}'s`})`
          : holder.name,
    days: raw.ageDays,
    button: raw.button,
    link: raw.link,
    closes: raw.closesOn ?? null,
    call:
      act.kind === "handoff"
        ? `buffalo.handoffs { handoffId: "${act.handoffId}" }`
        : act.kind === "look"
          ? `buffalo.project { projectId: "${raw.projectId}" }`
          : connectCall(raw.projectId, act.fills),
  };
}

/** GET /api/queue as cards; null when the read failed, so its part is left out. */
export function cardsOf(raw: Json | null): NowCards | null {
  const read = queueRead.safeParse(raw).data;
  if (!read) {
    return null;
  }
  const cards = read.items.flatMap((item) => {
    const card = cardRead.safeParse(item).data;
    return card ? [cardOf(card)] : [];
  });
  return {
    cards: cards.slice(0, CARD_LIMIT),
    more: Math.max(0, cards.length - CARD_LIMIT),
  };
}

/** The cards as lines, in the screen's order, so both read the same list. */
export function cardsSummary(read: NowCards | null): string | null {
  if (!read) {
    return null;
  }
  if (!read.cards.length) {
    return "Their Projects screen shows no card: nothing needs them there.";
  }
  const lines = read.cards.map((card, index) => {
    const waited =
      card.days === null
        ? ""
        : card.days === 0
          ? ", since today"
          : `, ${card.days} ${card.days === 1 ? "day" : "days"}`;
    const closes = card.closes ? ` Leaves on ${card.closes}.` : "";
    const call = card.call ? ` ${card.call}` : "";
    return `${index + 1}. ${card.project}: ${card.what} (${card.who}'s move${waited}; their button says "${card.button}": ${card.link}).${closes}${call}`;
  });
  return [
    "The cards on their Projects screen, in the order they see them. Act on one only when they say so:",
    ...lines,
    ...(read.more > 0 ? [`${read.more} more cards follow these.`] : []),
  ].join("\n");
}
