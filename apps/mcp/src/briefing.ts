import {
  fundingAnswerSchema,
  handoffsAnswerSchema,
  projectAnswerSchema,
} from "@buffalo/schema";
import type { z } from "zod";

import {
  addedOf,
  addedWords,
  buffaloDay,
  buffaloDayAfter,
  DAY_MS,
  dayWord,
  programIdOf,
  type DatedItem,
} from "./added.js";
import type { Json } from "./hosted.js";

/**
 * buffalo.now { brief: true }: a check-in short enough to sit in a morning
 * brief. An assistant that runs in the background spends its person's own
 * plan on every character it reads, so the picking happens here: one change,
 * one date (what the project's people added to it, before a program nobody
 * picked), one thing only they can answer, and nothing about a project for
 * being quiet. A part that could not be read says so, never "nothing".
 */

/** How far back a change is still news. */
const CHANGED_DAYS = 7;
/** How far ahead a deadline is worth a line. */
const DEADLINE_DAYS = 30;

/** What moved, most telling first; a site check or a note is not a change. */
const CHANGE_KINDS = ["release", "deploy", "done", "commit"];

type Funding = z.infer<typeof fundingAnswerSchema>;

function changedLine(raw: Json | null, now: Date): string {
  const read = projectAnswerSchema.safeParse(raw).data;
  if (!read) {
    return "Changed: could not be read just now.";
  }
  const after = now.getTime() - CHANGED_DAYS * DAY_MS;
  const change = read.recent
    .filter(
      (event) =>
        CHANGE_KINDS.includes(event.kind) && Date.parse(event.at) >= after,
    )
    .sort(
      (a, b) =>
        CHANGE_KINDS.indexOf(a.kind) - CHANGE_KINDS.indexOf(b.kind) ||
        Date.parse(b.at) - Date.parse(a.at),
    )
    .at(0);
  return change
    ? `Changed: ${change.kind} "${change.title}", ${buffaloDay(new Date(change.at))}${change.url ? ` (${change.url})` : ""}`
    : `Changed: no commit, deploy or release read in the last ${CHANGED_DAYS} days.`;
}

function nextDeadline(funding: Funding, now: Date) {
  const today = buffaloDay(now);
  const last = buffaloDayAfter(now, DEADLINE_DAYS);
  return funding.programs
    .flatMap((program) =>
      program.deadline !== null &&
      program.status === "deadline" &&
      program.fit !== "not-for-you" &&
      !program.submitted &&
      program.deadline >= today &&
      program.deadline <= last
        ? [{ ...program, deadline: program.deadline }]
        : [],
    )
    .sort((a, b) => a.deadline.localeCompare(b.deadline))
    .at(0);
}

/** The soonest thing the project's people added to it, within the same days. */
function nextAdded(
  record: Json | null,
  funding: Json | null,
  now: Date,
): DatedItem | undefined {
  const last = buffaloDayAfter(now, DEADLINE_DAYS);
  return addedOf(record, funding, now).dated.find((item) => item.date <= last);
}

function dateLine(
  added: DatedItem | undefined,
  funding: Funding | undefined,
  now: Date,
  site: string,
): string {
  if (added) {
    return `Next: ${addedWords(added)}, ${dayWord(added.kind)} ${added.date} (${site}${added.path})`;
  }
  if (!funding) {
    return "Deadline: could not be read just now.";
  }
  const program = nextDeadline(funding, now);
  if (!program) {
    return `Deadline: no funding deadline in the next ${DEADLINE_DAYS} days.`;
  }
  const fit =
    program.fit === "open"
      ? "the project's facts meet its stated rules"
      : program.fit === "check"
        ? "we can't tell from its page whether it takes this project, so read it first"
        : "whether its stated rules admit this project waits on a company fact";
  return `Deadline: ${program.name} closes ${program.deadline}; ${fit}. Source: ${program.sourceUrl}, checked ${program.checkedAt.slice(0, 10)}`;
}

/** A handoff waiting on them comes first; then the fact the date above turns on. */
function questionLine(
  handoffs: Json | null,
  added: DatedItem | undefined,
  funding: Funding | undefined,
  now: Date,
  site: string,
): string | null {
  const read = handoffsAnswerSchema.safeParse(handoffs).data;
  const waiting = read?.forYourPerson.at(0);
  if (waiting) {
    return `Needs you: "${waiting.ask}" (${waiting.link})`;
  }
  if (!read) {
    return "Needs you: what waits on you could not be read just now.";
  }
  const addedId = added && programIdOf(added);
  const program = added
    ? funding?.programs.find((each) => each.id === addedId)
    : funding && nextDeadline(funding, now);
  const missing = funding?.missing.find(
    (fact) => program !== undefined && fact.programs.includes(program.id),
  );
  return program && missing
    ? `Needs you: ${missing.question} ${program.name} asks. Answer on the project: ${site}/projects`
    : null;
}

/** The whole check-in as text. Pure: reads answers other tools already return. */
export function briefingText(input: {
  readonly site: string;
  readonly handoffs: Json | null;
  readonly focus: {
    readonly name: string;
    readonly record: Json | null;
    readonly funding: Json | null;
  } | null;
  readonly at: Date;
}): string {
  const { focus, handoffs, at, site } = input;
  const funding = focus
    ? fundingAnswerSchema.safeParse(focus.funding).data
    : undefined;
  const added = focus ? nextAdded(focus.record, focus.funding, at) : undefined;
  return [
    focus
      ? `Buffalo Projects, ${focus.name}:`
      : `Buffalo Projects: no project yet. Start one at ${site}/projects`,
    ...(focus
      ? [changedLine(focus.record, at), dateLine(added, funding, at, site)]
      : []),
    questionLine(handoffs, added, funding, at, site),
  ]
    .filter((line) => line !== null)
    .join("\n");
}
