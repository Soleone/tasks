import { useEffect, useRef, useState } from "react";
import type { TaskView } from "@/components/taskView";
import { lensFilter, type ListLens } from "@/components/listLens";
import { dayOf, goalsOn, goalsToday, hasGoals, weekStart, type GoalsToday } from "@/goals";
import { thisWeek } from "@/goalReport";
import { listTasksTogether, type TaskListQuery } from "@/platform/backendClient";
import { useSharedSettings, type SharedSettings } from "@/platform/sharedSettings";

/** Tasks age out of the window, and days turn, without any write, so the counts also recheck on their own. */
const RECHECK_MS = 60 * 1000;

/** A day of this week and how it went, or null for one still to come. */
export type WeekDay = { day: string; goals: GoalsToday | null };

type HeaderCounts = {
  doneToday: number;
  dueNow: number;
  /** The queued tasks' ids, front first. */
  queue: string[];
  goals: GoalsToday | null;
  /** With goals set, this week day by day, for the done lens's week (`goals.report-open`). */
  week: WeekDay[] | null;
  /** Under a category filter, the open tasks left in its milestone 1 and that milestone's stored rank. */
  milestone: { left: number; rank: number | null };
};

function lensQuery(lens: ListLens, limit = 1): TaskListQuery {
  const { statuses, ...bounds } = lensFilter(lens);
  return { status: statuses, ...bounds, limit };
}

/** As many as a page holds; a queue longer than that is no longer a queue. */
const QUEUE_LIMIT = 500;

/**
 * The counts in one request, since each request looks at every task file. With goals, this
 * week's done tasks give each goal's progress and the done count; a week holds far fewer than a
 * page.
 */
async function countAll(settings: SharedSettings, category: string | null): Promise<HeaderCounts> {
  const now = new Date();
  const goalsSet = hasGoals(settings);
  const {
    lists: [due, queue, done, milestones],
  } = await listTasksTogether(
    [
      lensQuery({ kind: "due" }),
      { ...lensQuery({ kind: "queue" }, QUEUE_LIMIT), sort: "queue" },
      goalsSet
        ? {
            status: ["done"],
            closedSince: weekStart(settings, now).start.toISOString(),
            limit: 500,
          }
        : lensQuery({ kind: "done", window: "day" }),
      ...(category === null
        ? []
        : [{ ...lensQuery({ kind: "milestones" }, QUEUE_LIMIT), category }]),
    ],
    false,
  );
  const first = (milestones?.tasks ?? []).filter((task) => task.milestone === 1);
  const goals = goalsToday(settings, done.tasks, now);
  const today = dayOf(settings, now);
  const week = goalsSet
    ? thisWeek(settings, today).map((day) => ({
        day,
        goals: day > today ? null : goalsOn(settings, done.tasks, day),
      }))
    : null;
  return {
    doneToday: goals ? goals.done : done.total,
    dueNow: due.total,
    queue: queue.tasks.map((task) => task.id),
    goals,
    week,
    milestone: { left: first.length, rank: first[0]?.milestoneRank ?? null },
  };
}

/**
 * How many tasks the done-today and due-now lenses show, what the queue holds, and with goals
 * set, how far each goal got today. They count again whenever the loaded list or the goals change, which covers this
 * client's changes, undo, redo and writes from the CLI or another device.
 */
export function useHeaderCounts(
  listTasksShown: readonly TaskView[],
  category: string | null,
): HeaderCounts {
  const settings = useSharedSettings();
  const [counts, setCounts] = useState<HeaderCounts>({
    doneToday: 0,
    dueNow: 0,
    queue: [],
    goals: null,
    week: null,
    milestone: { left: 0, rank: null },
  });
  const querySequence = useRef(0);

  useEffect(() => {
    const count = async (): Promise<void> => {
      const sequence = ++querySequence.current;
      try {
        const next = await countAll(settings, category);
        if (sequence === querySequence.current) setCounts(next);
      } catch {
        // The list reports backend failures; the counts keep their last answer.
      }
    };
    void count();
    const interval = window.setInterval(() => void count(), RECHECK_MS);
    return () => window.clearInterval(interval);
  }, [listTasksShown, settings, category]);

  return counts;
}
