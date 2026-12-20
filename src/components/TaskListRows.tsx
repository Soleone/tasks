import { memo, type MouseEvent, type PointerEvent, type ReactElement } from "react";
import { Check, ChevronDown, ChevronRight, CirclePlus } from "lucide-react";
import type { ClassificationToken } from "@/backend/taskText";
import type { ClassificationOption, TaskView } from "./taskView";
import type { VisibleTaskRow } from "./taskTree";
import { forwardStatusTransition, reverseStatusTransition } from "./taskStatusCycle";
import { taskStatusMeta } from "./taskFilters";
import { TaskRow, taskContextMessage, type QueueArrival } from "./TaskRow";
import { TaskStatusDisplay, TaskStatusToggle } from "./TaskStatus";
import { TaskComposer, type ComposerState, type TaskCreateDraft } from "./TaskComposer";
import { preventFocusSteal } from "@/navigation";
import type { TaskMutationResult } from "@/platform/backendClient";
import { TaskItem } from "@/components/variants/item";
import { cn } from "cn";
import { TaskContextMenu, type TaskContextActions } from "./TaskContextMenu";

/** A task this client just saved from the editor, while its row plays `edit.saved` or `capture.saved`. */
export type SavedTask = { id: string; kind: "created" | "updated" };

export type TaskOptionClick = (
  row: VisibleTaskRow,
  index: number,
  event: MouseEvent<HTMLDivElement>,
) => void;

type TaskOptionProps = {
  row: VisibleTaskRow;
  index: number;
  active: boolean;
  selected: boolean;
  expanded: boolean;
  pending: boolean;
  feedbackVersion?: number;
  sheenStep?: number;
  saved?: SavedTask["kind"];
  exitingTaskIds: ReadonlySet<string>;
  showDetails: boolean;
  note?: string;
  queuePosition: number | undefined;
  queueColumn: boolean;
  queueArrival: QueueArrival | undefined;
  milestoneColumn: boolean;
  showCompletedAt: boolean;
  completedClockOnly: boolean;
  hiddenCategorySlug: string | null;
  taskById: ReadonlyMap<string, TaskView>;
  onClick: TaskOptionClick;
  onPointerDown: (row: VisibleTaskRow, event: PointerEvent<HTMLDivElement>) => void;
  contextActions: (row: VisibleTaskRow, index: number) => TaskContextActions;
  onToggleStatus: (task: TaskView) => void;
  onToggleExpanded: (row: VisibleTaskRow) => void;
  onSelectCategory: (category: ClassificationToken) => void;
  onSelectTag: (tag: ClassificationToken) => void;
  onCopyImage: (task: TaskView) => void;
  onEditDescription: (task: TaskView, description: string) => void;
};

export const TaskOption = memo(function TaskOption({
  row,
  index,
  active,
  selected,
  expanded,
  pending,
  feedbackVersion,
  sheenStep,
  saved,
  exitingTaskIds,
  showDetails,
  note,
  queuePosition,
  queueColumn,
  queueArrival,
  milestoneColumn,
  showCompletedAt,
  completedClockOnly,
  hiddenCategorySlug,
  taskById,
  onClick,
  onPointerDown,
  contextActions,
  onToggleStatus,
  onToggleExpanded,
  onSelectCategory,
  onSelectTag,
  onCopyImage,
  onEditDescription,
}: TaskOptionProps): ReactElement {
  const { task } = row;
  const blockedByLabels = task.blockedByIds.flatMap((id) => taskById.get(id)?.title ?? []);
  const DisclosureIcon = expanded ? ChevronDown : ChevronRight;

  return (
    <TaskContextMenu task={task} getActions={() => contextActions(row, index)}>
      <TaskItem
        id={`task-option-${task.id}`}
        role="option"
        aria-selected={selected}
        aria-describedby={row.hasChildren ? `task-children-${task.id}` : undefined}
        aria-label={
          row.contextOnly ? `${task.title}, ${taskContextMessage(row.depth === 1)}` : undefined
        }
        tabIndex={-1}
        data-active={active || undefined}
        data-selected={selected || undefined}
        data-context-parent={(row.contextOnly && row.depth === 0) || undefined}
        data-context-child={(row.contextOnly && row.depth === 1) || undefined}
        data-depth={row.depth}
        data-task-id={task.id}
        nested={row.depth === 1}
        data-saved-task={saved}
        data-exiting-task={exitingTaskIds.has(task.id) || undefined}
        size="sm"
        state={selected ? "selected" : active ? "active" : row.contextOnly ? "context" : undefined}
        onClick={(event) => onClick(row, index, event)}
        onPointerDown={(event) => onPointerDown(row, event)}
      >
        <TaskRow
          task={task}
          variant="full"
          indented={row.depth === 1}
          blockedByLabels={blockedByLabels}
          showDetails={showDetails}
          note={note}
          queuePosition={queuePosition}
          queueColumn={queueColumn}
          queueArrival={queueArrival}
          milestoneColumn={milestoneColumn}
          showCompletedAt={showCompletedAt}
          completedClockOnly={completedClockOnly}
          contextOnly={row.contextOnly}
          hiddenCategorySlug={hiddenCategorySlug}
          onSelectCategory={onSelectCategory}
          onSelectTag={onSelectTag}
          onCopyImage={onCopyImage}
          onEditDescription={onEditDescription}
          statusSlot={
            <TaskStatusToggle
              task={task}
              pending={pending}
              feedbackVersion={feedbackVersion}
              sheenStep={sheenStep}
              nextLabel={taskStatusMeta[forwardStatusTransition[task.status].next].label}
              previousLabel={taskStatusMeta[reverseStatusTransition[task.status].next].label}
              onToggle={onToggleStatus}
            />
          }
          disclosureSlot={
            row.hasChildren ? (
              <span
                role="img"
                aria-label={expanded ? "Collapse children" : "Expand children"}
                className="inline-flex size-7 shrink-0 items-center justify-center text-muted-foreground"
                onMouseDown={preventFocusSteal}
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleExpanded(row);
                }}
              >
                <DisclosureIcon aria-hidden="true" className="size-4" />
              </span>
            ) : null
          }
        />
        {saved ? (
          <span data-save-tick={saved} aria-hidden="true" className="text-primary">
            {saved === "created" ? <CirclePlus className="size-4" /> : <Check className="size-4" />}
          </span>
        ) : null}
        {row.hasChildren ? (
          <span id={`task-children-${task.id}`} hidden>
            Children {expanded ? "expanded" : "collapsed"}.
          </span>
        ) : null}
      </TaskItem>
    </TaskContextMenu>
  );
}, sameTaskOption);

// Each page load rebuilds every row object and the task lookup, so comparing them by identity
// would re-render the whole list for every 200 rows added.
function sameTaskOption(previous: TaskOptionProps, next: TaskOptionProps): boolean {
  for (const key of Object.keys(next) as (keyof TaskOptionProps)[]) {
    if (key === "row" || key === "taskById") continue;
    if (previous[key] !== next[key]) return false;
  }
  const { row } = next;
  return (
    previous.row.task === row.task &&
    previous.row.depth === row.depth &&
    previous.row.hasChildren === row.hasChildren &&
    previous.row.contextOnly === row.contextOnly &&
    row.task.blockedByIds.every((id) => previous.taskById.get(id) === next.taskById.get(id))
  );
}

export function OptimisticTaskOption({
  task,
  showDetails,
  hiddenCategorySlug,
  departing = false,
}: {
  task: TaskView;
  showDetails: boolean;
  hiddenCategorySlug: string | null;
  /** Saved, but outside the view: it shows where it went, then slides out. */
  departing?: boolean;
}): ReactElement {
  return (
    <TaskItem
      id={`pending-task-option-${task.id}`}
      role="option"
      aria-selected={false}
      aria-disabled="true"
      aria-busy={!departing}
      tabIndex={-1}
      data-optimistic-task
      data-departing-task={departing || undefined}
      size="sm"
    >
      <TaskRow
        task={task}
        variant="full"
        indented={task.parentId !== null}
        showDetails={showDetails}
        hiddenCategorySlug={hiddenCategorySlug}
        statusSlot={<TaskStatusDisplay task={task} />}
      />
    </TaskItem>
  );
}

/** Leaving the editor mid-save would let the save's reply close the next editor. */
export function isEditorSaving(): boolean {
  return document.querySelector('[data-inline-task-editor] form[aria-busy="true"]') !== null;
}

// What a new task starts as, so capture shows the glyph it will save with.
const NEW_TASK_STATUS = { status: "open", priority: 2, effort: 3 } as const;
const LOGGED_TASK_STATUS = { ...NEW_TASK_STATUS, status: "done" } as const;

export function InlineTaskComposer({
  composer,
  categories,
  categoryColumn,
  queueColumn,
  milestoneColumn,
  onClose,
  onSaved,
  onCreatePending,
  onCreateFailed,
  onCopyImage,
  inList = false,
}: {
  composer: ComposerState;
  categories: ClassificationOption[];
  categoryColumn: boolean;
  queueColumn: boolean;
  milestoneColumn: boolean;
  onClose: () => void;
  onSaved: (result: TaskMutationResult) => void;
  onCreatePending: (draft: TaskCreateDraft) => void;
  onCreateFailed: () => void;
  onCopyImage: (name: string) => void;
  inList?: boolean;
}): ReactElement {
  const task = composer.mode === "edit" ? composer.task : undefined;
  const parentId = composer.mode === "create" ? composer.parentId : undefined;
  const indented = (task ? task.parentId : parentId) != null;
  const logged = composer.mode === "create" && composer.logged === true;

  // Laid out like the row it replaces: the status glyph, then the title, so nothing shifts when
  // editing starts.
  return (
    <TaskItem
      role="group"
      aria-label={task ? `Editing ${task.title}` : "New task inline"}
      data-inline-task-editor
      editor
      nested={indented}
      state="active"
      size="sm"
      className={inList ? "w-full shrink-0" : "w-full"}
    >
      <div className={cn("flex min-w-0 flex-1 items-start gap-2.5", indented && "pl-6")}>
        <div className="flex h-[1.375em] w-8 shrink-0 items-center justify-center">
          {logged ? (
            // Already done, so the circle checks itself as the editor opens.
            <span className="task-completion-icon">
              <TaskStatusDisplay task={LOGGED_TASK_STATUS} />
            </span>
          ) : (
            <TaskStatusDisplay task={task ?? NEW_TASK_STATUS} />
          )}
        </div>
        <TaskComposer
          key={task ? task.id : `create-${parentId ?? "root"}`}
          task={task}
          parentId={parentId}
          initialTitle={composer.mode === "create" ? composer.initialTitle : undefined}
          initialDescription={composer.mode === "create" ? composer.initialDescription : undefined}
          initialImage={composer.mode === "create" ? composer.initialImage : undefined}
          logged={logged}
          categories={categories}
          categoryColumn={categoryColumn}
          queueColumn={queueColumn}
          milestoneColumn={milestoneColumn}
          onSaved={onSaved}
          onCreatePending={onCreatePending}
          onCreateFailed={onCreateFailed}
          onCancel={onClose}
          onCopyImage={onCopyImage}
        />
      </div>
    </TaskItem>
  );
}
