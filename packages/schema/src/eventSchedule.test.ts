import { describe, expect, it } from "vitest";

import { eventScheduleLabel } from "./eventSchedule";

describe("an event's schedule in words", () => {
  it.each([
    ["2026-10-13 6:00 PM to 9:00 PM", "Tue, Oct 13, 2026 · 6:00 PM to 9:00 PM"],
    ["2026-10-13", "Tue, Oct 13, 2026"],
    ["2025-11-08 to 2025-11-09", "Sat, Nov 8, 2025 to Sun, Nov 9, 2025"],
    [
      "2026-10-13 7:00 PM to 2026-10-15 7:00 PM",
      "Tue, Oct 13, 2026 to Thu, Oct 15, 2026",
    ],
    ["First Tuesday monthly", "First Tuesday monthly"],
    ["2026-02-30 9:00 AM", "2026-02-30 9:00 AM"],
    ["", ""],
  ])("says %j as %j", (published, label) => {
    expect(eventScheduleLabel(published)).toBe(label);
  });
});
