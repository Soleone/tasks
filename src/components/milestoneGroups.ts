import type { SharedSettings } from "@/platform/sharedSettings";
import type { VisibleTaskRow } from "./taskTree";

/** The header that opens one milestone's rows in the milestones lens. */
export type MilestoneHeader = {
  /** Stable while the milestone keeps its number: its category and number. */
  key: string;
  /** The category's slug, `""` for none. */
  slug: string;
  number: number;
  /** The stored rank its name is kept under; null until the list loads it. */
  rank: number | null;
  /** Its tasks done and in all; null until the list loads them. */
  progress: { done: number; total: number } | null;
};

/** The name a category's milestone was given, if any. */
export function savedMilestoneName(
  names: SharedSettings["milestones"],
  slug: string,
  rank: number | null,
): string | undefined {
  return rank === null ? undefined : names[slug]?.[rank];
}

/**
 * Splits the lens's rows into milestones: the header each group starts with, by its first row.
 * A root outside every milestone, shown for a subtask in one, takes that subtask's milestone.
 */
export function milestoneHeaders(rows: readonly VisibleTaskRow[]): Map<number, MilestoneHeader> {
  const headers = new Map<number, MilestoneHeader>();
  let previous: string | null = null;
  rows.forEach((row, index) => {
    if (row.depth !== 0) return;
    let task = row.task;
    for (let next = index + 1; task.milestone === null && rows[next]?.depth === 1; next += 1)
      task = rows[next].task;
    if (task.milestone === null) return;
    const slug = task.category?.slug ?? "";
    const key = `${slug}:${task.milestone}`;
    if (key !== previous)
      headers.set(index, {
        key,
        slug,
        number: task.milestone,
        rank: task.milestoneRank,
        progress: task.milestoneProgress,
      });
    previous = key;
  });
  return headers;
}
