import { Fragment, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { CalendarDays, Check, Folder, ListEnd, ShieldBan } from "lucide-react";
import { DEFAULT_EFFORT, type TaskEffort } from "@/backend/taskModel";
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
import {
  EFFORT_ICONS,
  EFFORT_LABELS,
  effortTitle,
  isSolidGlyph,
  priorityMeta,
  statusGlyphColor,
  taskStatusMeta,
  taskTitleClass,
} from "@/components/taskFilters";
import { modKey } from "@/platform/runtime";
import { preventFocusSteal } from "@/navigation";
import { Tooltip, TooltipContent } from "@/components/variants/tooltip";
import { TooltipTrigger } from "@/components/ui/tooltip";
import { TaskItemDescription, TaskItemTitle, TaskItemTrailing } from "@/components/variants/item";
import { useFlashTooltip } from "./useFlashTooltip";
import { Hinted } from "./Hinted";
import { MarkdownText } from "@/components/soleone/markdown-textarea";
import { canOpenLinks, openLink } from "@/platform/links";
import { showTaskToast } from "./TaskToaster";
import { flyCategoryToFilter } from "./categoryFlight";
import { useSharedSettings } from "@/platform/sharedSettings";
import { startAfterPaint } from "./startAfterPaint";

export type TaskRowVariant = "full" | "compact";

export function taskContextMessage(indented: boolean): string {
  return indented
    ? "Shown with parent, outside current results."
    : "Shown because a child matches the current filters.";
}

type GlyphEntrance = "status" | "priority" | "effort";

/** The glyph's label: status and priority, and effort when it isn't normal. */
function glyphLabel(task: Pick<TaskView, "status" | "priority" | "effort">): string {
  const effort = task.effort === DEFAULT_EFFORT ? "" : `, effort ${EFFORT_LABELS[task.effort]}`;
  return `${taskStatusMeta[task.status].label}, priority ${priorityMeta(task.priority).label}${effort}`;
}

/**
 * The status icon; a highest-priority task gets a filled disc with the icon cut out of it. Effort
 * other than normal adds chevrons at the top right, in a notch cut from the icon so they read on
 * any row fill. The parent positions them.
 */
export function StatusGlyph({
  task,
  entrance = null,
  effortFrom = DEFAULT_EFFORT,
}: {
  task: Pick<TaskView, "status" | "priority"> & { effort?: TaskEffort };
  /** What changed last, so the glyph plays its entrance. */
  entrance?: GlyphEntrance | null;
  /** The effort before an effort change: going back to normal folds its chevrons away. */
  effortFrom?: TaskEffort;
}): ReactElement {
  const Icon = taskStatusMeta[task.status].Icon;
  const effort = task.effort ?? DEFAULT_EFFORT;
  const effortChanged = entrance === "effort";
  const leaving = effortChanged && effort === DEFAULT_EFFORT;
  const glyphData = {
    "data-status-enter": entrance === "status" ? task.status : undefined,
    "data-priority-enter": entrance === "priority" || undefined,
    "data-effort-notch":
      effort === DEFAULT_EFFORT
        ? undefined
        : effortChanged && effortFrom === DEFAULT_EFFORT
          ? "opening"
          : true,
    "data-effort-notch-closing": leaving || undefined,
    ref: entrance ? startAfterPaint : undefined,
  };
  const glyph = !isSolidGlyph(task) ? (
    <Icon className="size-5" aria-hidden="true" {...glyphData} />
  ) : (
    <span
      className="grid size-5 place-items-center rounded-full bg-current"
      aria-hidden="true"
      {...glyphData}
    >
      {task.status === "in_progress" ? (
        <Icon className="size-3 text-primary-foreground" strokeWidth={3.5} />
      ) : task.status === "done" ? (
        <Check className="size-3 text-background" strokeWidth={3.5} />
      ) : null}
    </span>
  );
  const shown = leaving ? effortFrom : effort;
  if (shown === DEFAULT_EFFORT) return glyph;
  const EffortIcon = EFFORT_ICONS[shown];
  return (
    <>
      {glyph}
      {/* Bigger work in the title's color, smaller work in the muted one. A change nudges the
       * chevrons the way their level points; leaving or reaching normal folds them flat. */}
      <EffortIcon
        className={cn(
          "absolute top-[-2px] left-[17px] size-[13px]",
          shown > DEFAULT_EFFORT ? "text-foreground" : "text-muted-foreground",
        )}
        strokeWidth={3}
        aria-hidden="true"
        data-effort={leaving ? undefined : EFFORT_LABELS[shown]}
        data-effort-leave={leaving || undefined}
        data-effort-enter={
          !effortChanged || leaving ? undefined : effort > DEFAULT_EFFORT ? "up" : "down"
        }
        ref={entrance ? startAfterPaint : undefined}
      />
    </>
  );
}

/** Informational status icon. Interactive toggling stays with the list. */
export function TaskStatusDisplay({
  task,
}: {
  task: Pick<TaskView, "status" | "priority" | "effort">;
}): ReactElement {
  return (
    <span
      className={cn(
        "relative inline-flex size-7 shrink-0 items-center justify-center rounded-full",
        statusGlyphColor(task),
      )}
      role="img"
      aria-label={`Status: ${glyphLabel(task)}`}
    >
      <StatusGlyph task={task} />
    </span>
  );
}

/**
 * Which of the glyph's meanings changed last, so a fresh mount stays still, and the effort it
 * changed from.
 */
function useGlyphEntrance(task: TaskView): {
  entrance: GlyphEntrance | null;
  effortFrom: TaskEffort;
} {
  const [seen, setSeen] = useState({
    status: task.status,
    priority: task.priority,
    effort: task.effort,
  });
  const [entrance, setEntrance] = useState<GlyphEntrance | null>(null);
  const [effortFrom, setEffortFrom] = useState(task.effort);
  if (
    seen.status !== task.status ||
    seen.priority !== task.priority ||
    seen.effort !== task.effort
  ) {
    setSeen({
      status: task.status,
      priority: task.priority,
      effort: task.effort,
    });
    setEffortFrom(seen.effort);
    setEntrance(
      seen.status !== task.status
        ? "status"
        : seen.priority !== task.priority
          ? "priority"
          : "effort",
    );
  }
  return { entrance, effortFrom };
}

const STATUS_FEEDBACK_DURATION_MS = 900;

export function TaskStatusToggle({
  task,
  pending,
  feedbackVersion,
  sheenStep,
  nextLabel,
  previousLabel,
  onToggle,
}: {
  task: TaskView;
  pending: boolean;
  feedbackVersion?: number;
  /** Set while this client's own completion plays its sheen; the step staggers a batch. */
  sheenStep?: number;
  nextLabel: string;
  previousLabel: string;
  onToggle: (task: TaskView) => void;
}): ReactElement {
  const feedback = useFlashTooltip(feedbackVersion, STATUS_FEEDBACK_DURATION_MS);
  const { entrance, effortFrom } = useGlyphEntrance(task);
  const status = taskStatusMeta[task.status];
  const priority = priorityMeta(task.priority);
  const pauseHint =
    task.status === "open" || task.status === "in_progress"
      ? " Press P to pause."
      : task.status === "paused"
        ? " Press P to resume."
        : "";

  return (
    <Tooltip open={feedback.open} onOpenChange={feedback.onOpenChange}>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={`Status: ${glyphLabel(task)}. Click or press Space to change it to ${nextLabel}; press Shift+Space to change it to ${previousLabel}.${pauseHint}`}
            tabIndex={-1}
            data-status={task.status}
            data-priority={priority.shortLabel}
            data-effort={task.effort}
            data-status-pending={pending || undefined}
            data-completion-sheen={sheenStep !== undefined || undefined}
            ref={sheenStep !== undefined ? startAfterPaint : undefined}
            style={
              sheenStep !== undefined ? ({ "--sheen-step": sheenStep } as CSSProperties) : undefined
            }
            className={cn(
              "relative inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-muted",
              statusGlyphColor(task),
              pending && "animate-pulse opacity-60",
            )}
            onMouseDown={preventFocusSteal}
            onClick={(event) => {
              event.stopPropagation();
              onToggle(task);
            }}
          />
        }
      >
        {/* Keyed so each new status, priority or effort remounts the glyph and plays its entrance once. */}
        <StatusGlyph
          key={`${task.status}-${priority.shortLabel}-${task.effort}`}
          task={task}
          entrance={entrance}
          effortFrom={effortFrom}
        />
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={8}>
        {!feedback.flashing
          ? glyphLabel(task)
          : entrance === "priority"
            ? priority.shortLabel
            : entrance === "effort"
              ? `${effortTitle(task.effort)} effort`
              : status.label}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The category column: one width down the list, so the due dates and chevrons before it line up.
 * The list measures its widest category into `--category-column-width`; long names still truncate.
 * The editor's column can grow past it for a category that is new.
 */
export function CategoryColumn({
  grow = false,
  children,
}: {
  grow?: boolean;
  children?: ReactNode;
}): ReactElement {
  return (
    <div
      className={cn(
        "flex h-[1.375em] shrink-0 items-center max-w-20 sm:max-w-28",
        grow
          ? "min-w-[min(var(--category-column-width),5rem)] sm:min-w-[min(var(--category-column-width),7rem)]"
          : "w-(--category-column-width)",
      )}
    >
      {children}
    </div>
  );
}

// Letters matching what is typed after `@` or `#`: finishing that name would remove the pill.
const TYPED = "bg-transparent text-warning";

/**
 * A category as quiet text at the row's end, cut short when it outgrows the column. Its folder
 * takes the category's color from Settings › Categories.
 */
export function CategoryFact({
  label,
  typed = 0,
  children,
}: {
  label: string;
  /** How many leading letters match a name being typed in the editor. */
  typed?: number;
  children?: ReactNode;
}): ReactElement {
  const swatch = useSharedSettings().colors[label];
  return (
    <span
      data-category={label}
      className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground group-hover/fact:text-foreground"
    >
      <Folder
        className={cn(
          "size-3.5 shrink-0",
          swatch ? "text-(--swatch)" : "text-classification-category",
        )}
        data-swatch={swatch}
        aria-hidden="true"
      />
      <span className="truncate">
        {typed > 0 && <mark className={TYPED}>{label.slice(0, typed)}</mark>}
        {label.slice(typed)}
      </span>
      {children}
    </span>
  );
}

/** A tag as quiet text after the title. */
export function TagFact({
  label,
  typed = 0,
  children,
}: {
  label: string;
  /** How many leading letters match a name being typed in the editor. */
  typed?: number;
  children?: ReactNode;
}): ReactElement {
  return (
    <span className="inline-flex items-center gap-1 text-xs whitespace-nowrap text-muted-foreground group-hover/fact:text-foreground">
      <span>
        {typed > 0 ? (
          <mark className={TYPED}>
            <span aria-hidden="true">#</span>
            {label.slice(0, typed)}
          </mark>
        ) : (
          <span aria-hidden="true" className="text-muted-foreground/60">
            #
          </span>
        )}
        {label.slice(typed)}
      </span>
      {children}
    </span>
  );
}

/** A due date as quiet text at the row's end; today and late are red. */
export function DueFact({
  label,
  now,
  children,
}: {
  label: string;
  now: boolean;
  children?: ReactNode;
}): ReactElement {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-xs whitespace-nowrap",
        now ? "text-destructive" : "text-muted-foreground",
      )}
    >
      <CalendarDays className="size-3.5 shrink-0" aria-hidden="true" />
      {label}
      {children}
    </span>
  );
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

function TaskRowCategory({
  category,
  onSelectCategory,
}: {
  category: ClassificationToken | null;
  onSelectCategory?: (category: ClassificationToken) => void;
}): ReactElement {
  if (!category) {
    return (
      <CategoryColumn>
        <span className="sr-only">No category</span>
      </CategoryColumn>
    );
  }
  if (!onSelectCategory) {
    return (
      <CategoryColumn>
        <CategoryFact label={category.label} />
      </CategoryColumn>
    );
  }
  return (
    <CategoryColumn>
      {/* A pointer shortcut inside a list option, like the status glyph.
          Keyboard filtering belongs to the list/toolbar, not a nested button. */}
      <Hinted
        hint={`Filter by ${category.label}`}
        render={
          <span
            role="img"
            tabIndex={-1}
            data-task-category={category.slug}
            aria-label={`Category ${category.label}. Click to filter; press @ to choose a category.`}
            onMouseDown={preventFocusSteal}
            onClick={(event) => {
              event.stopPropagation();
              flyCategoryToFilter(event.currentTarget);
              onSelectCategory(category);
            }}
            className="group/fact flex min-w-0 cursor-pointer"
          />
        }
      >
        <CategoryFact label={category.label} />
      </Hinted>
    </CategoryColumn>
  );
}

/**
 * Three short lines after the title of a task with a description, x-height tall and lifted 1px
 * so they centre on the text. Faint, lifting with the row's hover or keyboard focus.
 */
function DescriptionMark(): ReactElement {
  return (
    <svg
      viewBox="0 0 10 7.5"
      data-task-has-description
      aria-label="Has a description"
      role="img"
      className="ml-[0.45em] inline-block h-[0.5em] w-[0.67em] align-[0.07em] text-muted-foreground/50 transition-colors group-hover/item:text-muted-foreground group-data-active/item:text-muted-foreground"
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

function TaskRowTag({
  tag,
  onSelectTag,
}: {
  tag: ClassificationToken;
  onSelectTag?: (tag: ClassificationToken) => void;
}): ReactElement {
  if (!onSelectTag) {
    return (
      <span data-task-tag>
        <TagFact label={tag.label} />
      </span>
    );
  }
  return (
    // A pointer shortcut inside a list option, like the category.
    <Hinted
      hint={`Filter by #${tag.label}`}
      render={
        <span
          role="img"
          tabIndex={-1}
          data-task-tag={tag.slug}
          aria-label={`Tag ${tag.label}. Click to filter; press # to choose tags.`}
          onMouseDown={preventFocusSteal}
          onClick={(event) => {
            event.stopPropagation();
            onSelectTag(tag);
          }}
          className="group/fact cursor-pointer"
        />
      }
    >
      <TagFact label={tag.label} />
    </Hinted>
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
  onSelectCategory?: (category: ClassificationToken) => void;
  onSelectTag?: (tag: ClassificationToken) => void;
  onCopyImage?: (task: TaskView) => void;
  onEditDescription?: (task: TaskView, description: string) => void;
}): ReactElement {
  const blocker = variant === "full" ? taskBlocker(task, blockedByLabels) : null;
  const category = task.category?.slug !== hiddenCategorySlug ? (task.category ?? null) : null;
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
        <TaskRowQueue position={queuePosition} column={queueColumn} arrival={queueArrival} />
      ) : null}
    </div>
  );
}
