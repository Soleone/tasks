import { Fragment, useState, type ReactElement, type ReactNode } from "react";
import { CalendarDays, ListEnd, Package, ShieldBan } from "lucide-react";
import { cn } from "cn";
import type { ClassificationToken } from "@/backend/taskText";
import type { TaskView } from "./taskView";
import { daysBetween, localToday } from "@/backend/dueDate";
import {
  dueSoonLabel,
  formatCompletedTime,
  formatDueDate,
  formatTaskDate,
  formatTaskDateTime,
  sameTaskDay,
} from "@/backend/taskDates";
import { taskTitleClass } from "@/components/taskFilters";
import { modKey } from "@/platform/runtime";
import { preventFocusSteal } from "@/navigation";
import { TaskItemDescription, TaskItemTitle, TaskItemTrailing } from "@/components/variants/item";
import { DueFact, TaskRowCategory, TaskRowTag } from "./TaskFacts";
import { Hinted } from "./Hinted";
import { MarkdownText } from "@/components/soleone/markdown-textarea";
import { canOpenLinks, openLink } from "@/platform/links";
import { showTaskToast } from "./TaskToaster";
import { startAfterPaint } from "./startAfterPaint";
import { savedMilestoneName } from "./milestoneGroups";
import { useSharedSettings } from "@/platform/sharedSettings";

export type TaskRowVariant = "full" | "compact";

export function taskContextMessage(indented: boolean): string {
  return indented
    ? "Shown with parent, outside current results."
    : "Shown because a child matches the current filters.";
}

/** How a task just came into the queue: `Q` sends it to the back, `Shift+Q` to the front. */
export type QueueArrival = "back" | "front";

/**
 * The task's place in the queue, at the row's very end. The column takes room only while the list
 * shows a queued task. Coming in, the number slides in from the right for the back of the queue or
 * drops in from above for the front; a place that changes rolls to its new number.
 */
function TaskRowQueue({
  position,
  column,
  arrival,
}: {
  position: number | undefined;
  column: boolean;
  arrival: QueueArrival | undefined;
}): ReactElement {
  const [shown, setShown] = useState(position);
  const [motion, setMotion] = useState<"arrive" | "earlier" | "later" | null>(null);
  if (shown !== position) {
    setShown(position);
    setMotion(
      position === undefined
        ? null
        : shown === undefined
          ? "arrive"
          : position < shown
            ? "earlier"
            : "later",
    );
  }
  return (
    <div
      data-task-queue
      className={cn(
        "flex h-[1.375em] shrink-0 items-center justify-end self-start overflow-hidden transition-all duration-200",
        column ? "w-7 sm:w-10" : "-ml-2.5 w-0",
      )}
    >
      {position !== undefined ? (
        <span
          // Remounts on every change, so each one plays its motion once.
          key={position}
          ref={motion ? startAfterPaint : undefined}
          data-queue-arrive={motion === "arrive" ? (arrival ?? "back") : undefined}
          data-queue-roll={motion === "arrive" ? undefined : (motion ?? undefined)}
          aria-label={position === 1 ? "Next in the queue" : `Number ${position} in the queue`}
          className={cn(
            "inline-flex items-center gap-0.5 font-mono text-xs tabular-nums",
            position === 1 ? "font-semibold text-primary" : "text-primary/70",
          )}
        >
          <ListEnd aria-hidden="true" className="size-3 max-sm:hidden" />
          {position}
        </span>
      ) : null}
    </div>
  );
}

/** Faint marks after the title, lifting with the row's hover or keyboard focus. */
const TITLE_MARK_CLASS =
  "ml-[0.45em] inline-block text-muted-foreground/50 transition-colors group-hover/item:text-muted-foreground group-data-active/item:text-muted-foreground";

/**
 * Three short lines after the title of a task with a description, x-height tall and lifted 1px
 * so they centre on the text.
 */
function DescriptionMark(): ReactElement {
  return (
    <svg
      viewBox="0 0 10 7.5"
      data-task-has-description
      aria-label="Has a description"
      role="img"
      className={cn(TITLE_MARK_CLASS, "h-[0.5em] w-[0.67em] align-[0.07em]")}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.2}
      strokeLinecap="round"
    >
      <path d="M.6 .6h8.8M.6 3.75h8.8M.6 6.9h5" />
    </svg>
  );
}

/**
 * The task's milestone: a package, for the release it ships in, and its number, quiet so it never
 * reads as a queue number. Milestone 1, being worked on, reads a little stronger. Inline rather
 * than flex, so after the title the number sits on the tags' baseline.
 */
export function MilestoneMark({
  number,
  name,
  className,
  ...data
}: {
  number: number;
  /** The name it was given, if any. */
  name?: string;
  className: string;
  "data-task-milestone"?: number;
}): ReactElement {
  const label = name ? `${name}, milestone ${number}` : `Milestone ${number}`;
  return (
    <Hinted
      hint={label}
      render={
        <span
          role="img"
          {...data}
          aria-label={label}
          className={cn(
            "text-xs whitespace-nowrap tabular-nums",
            number === 1 ? "font-medium text-foreground/80" : "text-muted-foreground",
            className,
          )}
        />
      }
    >
      <Package aria-hidden="true" className="mr-0.5 inline-block size-3 align-[-2px] opacity-80" />
      {number}
    </Hinted>
  );
}

/**
 * The milestone at the row's end, beside the queue, on screens with room for it; phones keep it
 * after the title. Like the queue, the column takes room only while the list shows a milestone.
 */
function TaskRowMilestone({
  number,
  name,
  column,
}: {
  number: number | null;
  name: string | undefined;
  column: boolean;
}): ReactElement {
  return (
    <div
      className={cn(
        "flex h-[1.375em] shrink-0 items-center justify-end self-start overflow-hidden transition-all duration-200 max-sm:hidden",
        column ? "w-7" : "-ml-2.5 w-0",
      )}
    >
      {number !== null ? (
        <MilestoneMark number={number} name={name} data-task-milestone={number} className="" />
      ) : null}
    </div>
  );
}

/** A small picture frame after the title of a task with images, as tall as the description lines. */
function ImageMark(): ReactElement {
  return (
    <svg
      viewBox="0 0 10 8"
      data-task-has-images
      aria-label="Has images"
      role="img"
      className={cn(TITLE_MARK_CLASS, "h-[0.54em] w-[0.675em] align-[0.05em]")}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x=".6" y=".6" width="8.8" height="6.8" rx="1.3" />
      <path d="M1 6.9 3.9 4.1 6.3 6.3M5.6 5.6l1.3-1.1 2.3 2.1" />
    </svg>
  );
}

/**
 * The description's first line, in the room the title line leaves, shown only under the mouse:
 * the keyboard has `V`, which opens it in place. Its zero basis keeps it from wrapping the title.
 */
function DescriptionPeek({ description }: { description: string }): ReactElement {
  // shortcut: only list and checklist markers are hidden; inline Markdown shows as typed.
  const firstLine = (description.trim().split(/\r?\n/)[0] ?? "").replace(
    /^\s*[-*] (\[[ x]\] )?/,
    "",
  );
  return (
    <span
      data-task-description-peek
      aria-hidden="true"
      className="min-w-0 flex-1 basis-0 truncate pl-3 text-xs text-muted-foreground/70 opacity-0 transition-opacity group-hover/item:opacity-100 motion-reduce:transition-none"
    >
      {firstLine}
    </span>
  );
}

/** The row's one short trailing fact, level with the title: when it was done, or when it's due soon. */
function TaskRowTrailing({
  task,
  showCompletedAt,
  completedClockOnly,
}: {
  task: TaskView;
  showCompletedAt: boolean;
  completedClockOnly: boolean;
}): ReactElement | null {
  if (showCompletedAt && task.closedAt) {
    return (
      <TaskItemTrailing>
        <Hinted
          hint={`Done ${formatTaskDateTime(task.closedAt)}`}
          render={
            <time
              dateTime={task.closedAt}
              data-task-completed
              className="text-xs text-muted-foreground tabular-nums"
            />
          }
        >
          <span className="sr-only">Done </span>
          {formatCompletedTime(task.closedAt, completedClockOnly)}
        </Hinted>
      </TaskItemTrailing>
    );
  }
  const today = localToday();
  const dueLabel = rowDueLabel(task, today);
  if (task.due === null || dueLabel === null) return null;
  return (
    <TaskItemTrailing>
      <Hinted
        hint={`Due ${formatDueDate(task.due, today)}`}
        render={<span data-task-due className="flex" />}
      >
        <span className="sr-only">Due </span>
        <DueFact label={dueLabel} now={daysBetween(today, task.due) <= 0} />
      </Hinted>
    </TaskItemTrailing>
  );
}

/** Who blocks the task, for the full row, or null when nothing does. Never color-only. */
function taskBlocker(task: TaskView, blockedByLabels?: string[]): ReactElement | null {
  const blockerCount = task.blockedByIds.length;
  if (blockerCount === 0) return null;

  const resolved = blockedByLabels ?? [];
  const unresolvedCount = Math.max(blockerCount - resolved.length, 0);
  const blockerText =
    resolved.length > 0
      ? unresolvedCount > 0
        ? `${resolved.join(", ")} +${unresolvedCount} more`
        : resolved.join(", ")
      : blockerCount === 1
        ? "1 blocker"
        : `${blockerCount} blockers`;

  return (
    <span data-task-blocker className="inline-flex min-w-0 items-center gap-1">
      <ShieldBan className="size-3.5 shrink-0 text-warning" aria-hidden="true" />
      <span className="sr-only">Blocked by </span>
      <span>{blockerText}</span>
    </span>
  );
}

/** The row's due marker text for an open task due within the week or late; null otherwise. */
function rowDueLabel(task: TaskView, today: string): string | null {
  const closed = task.status === "done" || task.status === "canceled";
  return task.due === null || closed ? null : dueSoonLabel(task.due, today);
}

/**
 * Quiet facts between dots, where the blocker line sits: the blocker, then a
 * due date the row doesn't mark, updated (when it differs), created and the image count.
 */
function TaskRowFooter({
  task,
  blocker,
  onCopyImage,
}: {
  task: TaskView;
  blocker: ReactElement | null;
  onCopyImage?: (task: TaskView) => void;
}): ReactElement {
  const imageCount = task.attachments.length;
  const today = localToday();
  const facts: ReactElement[] = blocker ? [blocker] : [];
  if (task.due !== null && rowDueLabel(task, today) === null) {
    facts.push(
      <span key="due" data-task-due className="inline-flex min-w-0 items-center gap-1">
        <CalendarDays className="size-3.5 shrink-0" aria-hidden="true" />
        <span>Due {formatDueDate(task.due, today)}</span>
      </span>,
    );
  }
  if (!sameTaskDay(task.createdAt, task.updatedAt)) {
    facts.push(
      <Hinted key="updated" hint={formatTaskDateTime(task.updatedAt)} render={<span />}>
        Updated {formatTaskDate(task.updatedAt)}
      </Hinted>,
    );
  }
  facts.push(
    <Hinted
      key="created"
      hint={formatTaskDateTime(task.createdAt)}
      render={<span data-task-created />}
    >
      Created {formatTaskDate(task.createdAt)}
    </Hinted>,
  );
  if (imageCount > 0) {
    const imageText = imageCount === 1 ? "1 image" : `${imageCount} images`;
    facts.push(
      // A pointer shortcut inside a list option, like the category badge.
      <Hinted
        key="images"
        hint={imageCount === 1 ? "Copy image" : "Copy the newest"}
        render={
          <span
            role="img"
            tabIndex={-1}
            data-task-images
            aria-label={`${imageText}. Click to copy the newest; press ${modKey}+Shift+C.`}
            onMouseDown={preventFocusSteal}
            onClick={(event) => {
              event.stopPropagation();
              onCopyImage?.(task);
            }}
            className={cn(onCopyImage && "cursor-pointer hover:text-foreground")}
          />
        }
      >
        {imageText}
      </Hinted>,
    );
  }
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
      {facts.flatMap((fact, index) =>
        index === 0
          ? [fact]
          : [
              <span key={`dot-${fact.key}`} aria-hidden="true">
                ·
              </span>,
              fact,
            ],
      )}
    </p>
  );
}

// Details shows links (`details.links`), except on the phone apps, which can't open them yet.
function openDescriptionLink(url: string): void {
  void openLink(url).catch((error: unknown) =>
    showTaskToast(error instanceof Error ? error.message : String(error)),
  );
}

/**
 * Shared task presentation. The parent owns the outer wrapper (list option
 * or picker result), selection styling, and activation; this renders the
 * status slot plus title, with tags, details and the row's end only in full mode.
 * The end reads date, chevron, category; the chevron slot and the category column keep
 * their width without content, so the dates line up. Filtering by a category drops the column.
 */
export function TaskRow({
  task,
  variant,
  statusSlot,
  disclosureSlot,
  blockedByLabels,
  indented = false,
  showDetails = false,
  note,
  showCompletedAt = false,
  completedClockOnly = false,
  contextOnly = false,
  hiddenCategorySlug,
  queuePosition,
  queueColumn = false,
  queueArrival,
  milestoneColumn = false,
  onSelectCategory,
  onSelectTag,
  onCopyImage,
  onEditDescription,
}: {
  task: TaskView;
  variant: TaskRowVariant;
  statusSlot: ReactNode;
  disclosureSlot?: ReactNode;
  blockedByLabels?: string[];
  indented?: boolean;
  showDetails?: boolean;
  /** A quiet line under the title, such as who changed the task in the agents lens. */
  note?: string;
  /** Puts the done time in the trailing column, so it costs no extra line. */
  showCompletedAt?: boolean;
  /** Shows the done time as a clock even for yesterday, when the view is already one day. */
  completedClockOnly?: boolean;
  contextOnly?: boolean;
  hiddenCategorySlug?: string | null;
  /** The task's place in the queue, 1 for the front, or undefined when it isn't queued. */
  queuePosition?: number;
  /** Whether the list shows a queued task, so every row keeps the queue column's width. */
  queueColumn?: boolean;
  queueArrival?: QueueArrival;
  /** Whether the list shows a task in a milestone, so every row keeps that column's width. */
  milestoneColumn?: boolean;
  onSelectCategory?: (category: ClassificationToken) => void;
  onSelectTag?: (tag: ClassificationToken) => void;
  onCopyImage?: (task: TaskView) => void;
  onEditDescription?: (task: TaskView, description: string) => void;
}): ReactElement {
  const blocker = variant === "full" ? taskBlocker(task, blockedByLabels) : null;
  const category = task.category?.slug !== hiddenCategorySlug ? (task.category ?? null) : null;
  const milestoneName = savedMilestoneName(
    useSharedSettings().milestones,
    task.category?.slug ?? "",
    task.milestoneRank,
  );
  return (
    <div
      className={cn(
        "flex min-w-0 flex-1 gap-2.5",
        variant === "compact" ? "items-center" : "items-start",
        indented && "pl-6",
      )}
    >
      <div
        className={cn(
          "flex shrink-0 items-center justify-center",
          variant === "full" && "h-[1.375em] w-8",
        )}
      >
        {statusSlot}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {/* The title's own line box, so tags flow after its last word. The spaces between them,
            unlike margins, drop where a line breaks. */}
        <div className="flex items-baseline">
          <div className="min-w-0 text-sm leading-snug wrap-anywhere">
            <TaskItemTitle className={taskTitleClass(task)}>{task.title}</TaskItemTitle>
            {variant === "full" && !showDetails && task.description ? <DescriptionMark /> : null}
            {variant === "full" && !showDetails && task.attachments.length > 0 ? (
              <ImageMark />
            ) : null}
            {variant === "full" && milestoneColumn && task.milestone !== null ? (
              <>
                {" "}
                <MilestoneMark number={task.milestone} name={milestoneName} className="sm:hidden" />
              </>
            ) : null}
            {variant === "full"
              ? task.tags.map((tag) => (
                  <Fragment key={tag.slug}>
                    {" "}
                    <TaskRowTag tag={tag} onSelectTag={onSelectTag} />
                  </Fragment>
                ))
              : null}
          </div>
          {variant === "full" && !showDetails && task.description ? (
            <DescriptionPeek description={task.description} />
          ) : null}
        </div>
        {variant === "full" && note ? (
          <p data-task-note className="text-xs text-muted-foreground">
            {note}
          </p>
        ) : null}
        {variant === "full" && showDetails && task.description ? (
          <TaskItemDescription data-task-description>
            <MarkdownText
              text={task.description}
              onChange={onEditDescription && ((text) => onEditDescription(task, text))}
              onOpenLink={canOpenLinks() ? openDescriptionLink : undefined}
            />
          </TaskItemDescription>
        ) : null}
        {variant === "full" && showDetails ? (
          <TaskRowFooter task={task} blocker={blocker} onCopyImage={onCopyImage} />
        ) : variant === "full" && blocker ? (
          <p className="flex text-xs text-muted-foreground">{blocker}</p>
        ) : null}
        {variant === "full" && contextOnly ? (
          <p
            data-parent-context={!indented || undefined}
            data-child-context={indented || undefined}
            className="text-xs text-muted-foreground"
          >
            {taskContextMessage(indented)}
          </p>
        ) : null}
      </div>
      {variant === "full" ? (
        <TaskRowTrailing
          task={task}
          showCompletedAt={showCompletedAt}
          completedClockOnly={completedClockOnly}
        />
      ) : null}
      {variant === "full" ? (
        <div data-task-disclosure className="flex h-[1.375em] w-7 shrink-0 items-center self-start">
          {disclosureSlot}
        </div>
      ) : null}
      {variant === "full" && (category || !hiddenCategorySlug) ? (
        <TaskRowCategory category={category} onSelectCategory={onSelectCategory} />
      ) : null}
      {variant === "full" ? (
        <TaskRowMilestone number={task.milestone} name={milestoneName} column={milestoneColumn} />
      ) : null}
      {variant === "full" ? (
        <TaskRowQueue position={queuePosition} column={queueColumn} arrival={queueArrival} />
      ) : null}
    </div>
  );
}
