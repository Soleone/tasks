import { useCallback, useRef, type ReactElement } from "react";
import { cn } from "cn";
import { MAX_MILESTONE_NAME } from "@/platform/sharedSettings";
import type { MilestoneHeader } from "./milestoneGroups";
import { MilestoneMark } from "./TaskRow";
import { headerElementId } from "./useTaskListSelection";

/**
 * Opens one milestone's rows in the milestones lens: its name at the row's edge, where no task's
 * status sits, and its mark at the end, where rows elsewhere show it. Without a category filter the
 * name says whose milestone it is. A stop for the arrows; Enter or a click renames it.
 */
export function MilestoneHeaderRow({
  header,
  name,
  category,
  active,
  renaming,
  queueColumn,
  onActivate,
  onRename,
}: {
  header: MilestoneHeader;
  /** The name it was given, if any. */
  name: string | undefined;
  /** The category's name, shown while the list mixes categories. */
  category: string | null;
  active: boolean;
  renaming: boolean;
  queueColumn: boolean;
  onActivate: () => void;
  /** A new name, null to bring back the number, or undefined to keep the old one. */
  onRename: (name: string | null | undefined) => void;
}): ReactElement {
  const shown = name ?? `Milestone ${header.number}`;
  // Enter or Escape ends the rename before the blur that follows does.
  const settled = useRef(false);
  const startRename = useCallback((input: HTMLInputElement | null) => {
    if (!input) return;
    settled.current = false;
    input.focus();
    input.select();
  }, []);
  const finish = (next: string | null | undefined) => {
    if (settled.current) return;
    settled.current = true;
    onRename(next);
  };
  return (
    <div
      id={headerElementId(header.key)}
      role="option"
      aria-selected={false}
      aria-label={`${shown}${category ? `, ${category}` : ""}, milestone ${header.number}${
        header.progress ? `, ${header.progress.done} of ${header.progress.total} done` : ""
      }`}
      data-milestone-header={header.key}
      className={cn(
        "group/header flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg pr-3 pl-2",
        active && "bg-primary/10",
      )}
      onClick={onActivate}
    >
      {category ? <span className="text-xs text-muted-foreground">{category} ·</span> : null}
      {renaming ? (
        <input
          aria-label="Milestone name"
          defaultValue={name ?? ""}
          placeholder={`Milestone ${header.number}`}
          maxLength={MAX_MILESTONE_NAME}
          ref={startRename}
          className="h-5 w-56 min-w-0 rounded-md bg-card px-1.5 text-xs font-medium outline-2 outline-primary placeholder:text-muted-foreground"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === "Enter") finish(event.currentTarget.value.trim() || null);
            else if (event.key === "Escape") finish(undefined);
            else return;
            event.preventDefault();
          }}
          onBlur={(event) => finish(event.currentTarget.value.trim() || null)}
        />
      ) : (
        <span
          data-milestone-name
          className="truncate text-xs font-medium text-muted-foreground group-hover/header:text-foreground"
        >
          {shown}
        </span>
      )}
      {header.progress ? (
        <span
          className="ml-1 text-xs text-muted-foreground/70 tabular-nums"
          data-milestone-progress
        >
          {header.progress.done}/{header.progress.total}
        </span>
      ) : null}
      <span className="flex-1" />
      <MilestoneMark number={header.number} name={name} className="" />
      {queueColumn ? <span className="w-7 shrink-0 sm:w-10" /> : null}
    </div>
  );
}
