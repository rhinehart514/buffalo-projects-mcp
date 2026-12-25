/** "Tue, Oct 13, 2026" for a calendar day; null for a day no calendar has. */
function dayLabel(day: string): string | null {
  // Noon, so no reader's time zone moves it to another day.
  const date = new Date(`${day}T12:00:00Z`);
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== day
  ) {
    return null;
  }
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

const RUN =
  /\b(\d{4}-\d{2}-\d{2})(?:\s+\d{1,2}(?::\d{2})?\s*(?:AM|PM))?\s+to\s+(\d{4}-\d{2}-\d{2})\b/iu;
const OPENS_WITH_A_DAY = /^(\d{4}-\d{2}-\d{2})(?:\s+(.+))?$/u;

/**
 * An event's schedule as published, with its dates written out: both ends of
 * a run of days, or the day it opens on and the rest in the host's words.
 * Words that name no real day are left as they came.
 */
export function eventScheduleLabel(dateOrCadence: string): string {
  const run = RUN.exec(dateOrCadence);
  const [first, last] = [run?.[1], run?.[2]].map((day) => day && dayLabel(day));
  if (first && last) {
    return `${first} to ${last}`;
  }
  const opens = OPENS_WITH_A_DAY.exec(dateOrCadence);
  const day = opens?.[1] && dayLabel(opens[1]);
  if (!day) {
    return dateOrCadence;
  }
  return opens[2] ? `${day} · ${opens[2]}` : day;
}
