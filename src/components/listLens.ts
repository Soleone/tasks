import { addDays, localToday } from "@/backend/dueDate";
import { formatCompletedTime, formatDueDate } from "@/backend/taskDates";
import type { TaskStatus } from "@/backend/taskModel";
import { doneTodaySince, startOfDay } from "@/goals";
import type { AgentChange } from "@/platform/backendClient";
import { readSharedSettings } from "@/platform/sharedSettings";

/**
 * How far back the done lens looks. Day is today, like the header count (doneTodaySince), and
 * yesterday is the day before it.
 */
export type DoneWindow = "day" | "yesterday" | "week" | "month";

/**
 * A lens turns the list itself into one question, such as what was done
 * today or what is due now, and the same key or count goes back. It is never
 * remembered between launches.
 */
export type ListLens =
  | {
      kind: "done";
      window: DoneWindow;
      goal?: GoalLens;
      /** One day, `YYYY-MM-DD`, opened from the goal report (`goals.report-day`). */
      day?: string;
    }
  | { kind: "due" }
  /** The tasks you lined up to work off next, front first. */
  | { kind: "queue" }
  /** The tasks in a milestone, grouped by milestone in the list's own order. */
  | { kind: "milestones" }
  /** The tasks agents changed that you haven't looked at yet (useAgentChanges). */
  | { kind: "agents"; taskIds: readonly string[] };

/** The done lens narrowed to one goal: a category's, or everything outside the goal categories. */
export type GoalLens = { category: string } | { excludeCategories: string[] };

/** The tasks a lens shows, on top of the list's other filters. Its statuses replace the status filter. */
export type LensFilter = {
  statuses: TaskStatus[];
  closedSince?: string;
  closedBefore?: string;
  dueBefore?: string;
  ids?: readonly string[];
  queued?: true;
  milestones?: true;
  category?: string;
  excludeCategories?: string[];
};

const DAY_MS = 24 * 60 * 60 * 1000;
const DONE_WINDOW_DAYS = { week: 7, month: 30 };

export function lensFilter(lens: ListLens, now = new Date()): LensFilter {
  if (lens.kind === "done") {
    const done = { statuses: ["done"] as TaskStatus[], ...lens.goal };
    if (lens.day !== undefined) {
      const settings = readSharedSettings();
      return {
        ...done,
        closedSince: startOfDay(settings, lens.day).toISOString(),
        closedBefore: startOfDay(settings, addDays(lens.day, 1)).toISOString(),
      };
    }
    if (lens.window === "week" || lens.window === "month") {
      const since = new Date(now.getTime() - DONE_WINDOW_DAYS[lens.window] * DAY_MS);
      return { ...done, closedSince: since.toISOString() };
    }
    const today = doneTodaySince(readSharedSettings(), now);
    if (lens.window === "day") return { ...done, closedSince: today.toISOString() };
    // Calendar days, not 24-hour steps, so a daylight saving change keeps the hour.
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    return { ...done, closedSince: yesterday.toISOString(), closedBefore: today.toISOString() };
  }
  if (lens.kind === "agents")
    return { statuses: ["open", "in_progress", "paused", "done", "canceled"], ids: lens.taskIds };
  if (lens.kind === "queue") return { statuses: ["open", "in_progress", "paused"], queued: true };
  if (lens.kind === "milestones")
    return { statuses: ["open", "in_progress", "paused"], milestones: true };
  // Due now is due today or earlier, matching the red dates on rows.
  return { statuses: ["open", "in_progress", "paused"], dueBefore: addDays(localToday(now), 1) };
}

/** Lenses whose rows gather into place rather than the list turning (useCategoryPush). */
export function gathers(kind: ListLens["kind"] | null): boolean {
  return kind === "queue" || kind === "milestones";
}

const DONE_WINDOWS: DoneWindow[] = ["day", "yesterday", "week", "month"];

/** The next window Shift+D shows, wrapping from month back to day, or the previous one going backward. */
export function nextDoneWindow(doneWindow: DoneWindow, backward = false): DoneWindow {
  const step = backward ? DONE_WINDOWS.length - 1 : 1;
  return DONE_WINDOWS[(DONE_WINDOWS.indexOf(doneWindow) + step) % DONE_WINDOWS.length];
}

/** What the lens shows, after a count: "done today", "done in the last 7 days", "due now". */
export function lensPhrase(lens: ListLens): string {
  if (lens.kind === "due") return "due now";
  if (lens.kind === "agents") return "changed by agents";
  if (lens.kind === "queue") return "queued";
  if (lens.kind === "milestones") return "in milestones";
  if (lens.day !== undefined) return `done on ${formatDueDate(lens.day, localToday())}`;
  if (lens.window === "day") return "done today";
  if (lens.window === "yesterday") return "done yesterday";
  return `done in the last ${DONE_WINDOW_DAYS[lens.window]} days`;
}

const AGENT_VERBS: Record<string, string> = {
  "task.create": "Added",
  "task.update": "Edited",
  "task.complete": "Completed",
  "task.start": "Started",
  "task.pause": "Paused",
  "task.reopen": "Reopened",
  "task.cancel": "Canceled",
  "task.move": "Moved",
  "task.reorder": "Reordered",
};

/** Who last changed a row in the agents lens, and when: "Completed by claude · 14:32". */
export function agentChangeNote(change: AgentChange): string {
  return `${AGENT_VERBS[change.command] ?? "Changed"} by ${change.agent} · ${formatCompletedTime(change.at)}`;
}
