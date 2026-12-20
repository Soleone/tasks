import { expect, test } from "vite-plus/test";
import {
  clampDay,
  currentStreak,
  judgeDays,
  monthWeeks,
  rangeStats,
  reportSpan,
  shiftDay,
  standouts,
  usualDone,
  yearWeeks,
} from "./goalReport";
import type { SharedSettings } from "@/platform/sharedSettings";

const settings: SharedSettings = {
  colors: {},
  // The weekly goal never holds a day back: days are judged by daily goals.
  goals: { app: { count: 2, per: "day" }, launch: { count: 3, per: "week" } },
  otherGoal: null,
  dayEndsAt: "04:00",
  weekStartsOn: "monday",
  tally: {},
  milestones: {},
};
const at = (day: number, hour = 10) => new Date(2026, 10, day, hour).toISOString();
const app = (day: number) => ({ category: { slug: "app" }, closedAt: at(day) });

test("goals.report-month: rows start on the week's first day and cover the whole month", () => {
  const weeks = monthWeeks(settings, "2026-11-15");
  expect(weeks[0][0]).toBe("2026-10-26");
  expect(weeks.at(-1)!.at(-1)).toBe("2026-12-06");
  expect(weeks).toHaveLength(6);
  expect(monthWeeks({ ...settings, weekStartsOn: "sunday" }, "2026-11-15")[0][0]).toBe(
    "2026-11-01",
  );
  const year = yearWeeks(settings, "2026-11-15");
  expect(year[0][0]).toBe("2025-12-29");
  expect(year.at(-1)!.at(-1)).toBe("2027-01-03");
});

test("goals.report-month: met days, streaks and what got done, up to today", () => {
  // Met on the 10th to 12th and the 14th; the 13th has one task; today, the 15th, is still open.
  const done = [10, 10, 11, 11, 12, 12, 13, 14, 14, 15].map(app);
  const span = reportSpan(settings, done, new Date(2026, 10, 15, 12));
  expect(span).toEqual({ first: "2026-11-10", today: "2026-11-15" });
  const judged = judgeDays(settings, done, monthWeeks(settings, "2026-11-15").flat(), span);
  expect(judged.get("2026-11-09")).toBeNull();
  expect(judged.get("2026-11-16")).toBeNull();
  expect(rangeStats(judged)).toEqual({ met: 4, days: 6, done: 10, best: 3 });
  // Today is still open, so the streak counts up to yesterday.
  expect(currentStreak(settings, done, span)).toBe(1);
  expect(currentStreak(settings, [...done, app(15)], span)).toBe(2);
});

test("goals.report-keys: a month or year away keeps the day of the month, within what can be shown", () => {
  expect(shiftDay("2026-03-31", "month", -1)).toBe("2026-02-28");
  expect(shiftDay("2026-11-15", "year", -1)).toBe("2025-11-15");
  const span = { first: "2026-10-03", today: "2026-11-15" };
  expect(clampDay("2026-12-15", span)).toBe("2026-11-15");
  expect(clampDay("2026-09-15", span)).toBe("2026-10-03");
});

test("goals.report-standout: met days well past a usual one stand out, the month's most as its best", () => {
  const on = (month: number, day: number) => ({
    category: { slug: "app" },
    closedAt: new Date(2026, month, day, 10).toISOString(),
  });
  const times = (count: number, task: ReturnType<typeof on>) =>
    Array.from({ length: count }, () => task);
  // A usual day is 4, from 2, 4 and 6 done in October; 9 done in early September is too long ago.
  const before = [
    ...times(9, on(8, 1)),
    ...times(2, on(9, 5)),
    ...times(4, on(9, 6)),
    ...times(6, on(9, 7)),
  ];
  expect(usualDone(settings, before, "2026-11-15")).toBe(4);
  expect(usualDone(settings, [], "2026-11-15")).toBe(0);
  // Six done is half again of 4; two past the target of 2 would be only 4.
  const done = [...before, ...times(5, app(10)), ...times(6, app(11)), ...times(7, app(12))];
  const span = reportSpan(settings, done, new Date(2026, 10, 15, 12));
  const judged = judgeDays(settings, done, monthWeeks(settings, "2026-11-15").flat(), span);
  expect(standouts(judged, 4, "2026-11")).toEqual(
    new Map([
      ["2026-11-11", false],
      ["2026-11-12", true],
    ]),
  );
  // A small usual day still asks for two past the target.
  expect([...standouts(judged, 1, "2026-11").keys()]).toEqual([
    "2026-11-10",
    "2026-11-11",
    "2026-11-12",
  ]);
});
