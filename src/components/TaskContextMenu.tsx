import { useState, type ReactElement } from "react";
import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  ChevronDown,
  ChevronsUp,
  ChevronUp,
  Circle,
  CircleX,
  Copy,
  CornerDownRight,
  Flag,
  Link2,
  ListChevronsUpDown,
  ListEnd,
  Package,
  Pencil,
} from "lucide-react";
import { cn } from "cn";
import type { TaskEffort, TaskPriority } from "@/backend/taskModel";
import type { TaskView } from "./taskView";
import {
  EFFORT_ICONS,
  EFFORTS_LARGEST_FIRST,
  PRIORITY_META,
  effortTitle,
  taskStatusMeta,
} from "./taskFilters";
import { SETTABLE_STATUSES, statusSettable, type SettableStatus } from "./taskStatusCycle";
import { StatusGlyph } from "./TaskStatus";
import type { TaskMoveDirection } from "./taskReordering";
import {
  ContextMenu,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "./ui/context-menu";
import { TaskContextMenuContent, TaskContextSubContent } from "./variants/context-menu";

export type TaskContextActions = {
  disabled: boolean;
  onTarget: () => void;
  onEdit: (task: TaskView) => void;
  onSetStatus: (task: TaskView, status: SettableStatus) => void;
  onAddBlocker: (task: TaskView) => void;
  onMoveUnder: (task: TaskView) => void;
  onQueue: (task: TaskView) => void;
  /** The name, if any, of each milestone the task can join, from 1 on. */
  milestoneNames: (string | undefined)[];
  onMilestone: (task: TaskView, milestone: number | null) => void;
  onCreateChild: (task: TaskView) => void;
  detailsShown: boolean;
  onToggleDetails: (task: TaskView) => void;
  onCopy: (task: TaskView) => void;
  onPriority: (task: TaskView, priority: TaskPriority) => void;
  onEffort: (task: TaskView, effort: TaskEffort) => void;
  onDelete: (task: TaskView) => void;
  onReorder: (direction: TaskMoveDirection) => void;
  reorderDisabledReason: string | null;
  finalFocus: () => HTMLElement | false | null;
};

export function TaskContextMenu({
  task,
  getActions,
  children,
}: {
  task: TaskView;
  /** Read when the menu opens, so rows can stay memoized while the list's state changes. */
  getActions: () => TaskContextActions;
  children: ReactElement;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [actions, setActions] = useState<TaskContextActions | null>(null);
  return (
    <ContextMenu
      open={open}
      onOpenChange={(nextOpen, details) => {
        if (nextOpen) {
          const next = getActions();
          if (next.disabled) {
            details.cancel();
            return;
          }
          next.onTarget();
          setActions(next);
        }
        setOpen(nextOpen);
      }}
    >
      <ContextMenuTrigger
        render={children}
        onClickCapture={(event) => {
          // Releasing a long press must not also open the inline editor.
          if (open) event.stopPropagation();
        }}
      />
      {actions ? (
        <TaskContextMenuContent
          aria-label={`Actions for ${task.title}`}
          finalFocus={actions.finalFocus}
        >
          <ContextMenuGroup>
            <ContextMenuLabel>{task.title}</ContextMenuLabel>
            <ContextMenuItem onClick={() => actions.onEdit(task)}>
              <Pencil aria-hidden="true" />
              Edit
            </ContextMenuItem>
            <ContextMenuSub>
              <ContextMenuSubTrigger>
                <Circle aria-hidden="true" />
                Status
              </ContextMenuSubTrigger>
              <TaskContextSubContent>
                <ContextMenuRadioGroup
                  value={task.status}
                  onValueChange={(status: SettableStatus) => actions.onSetStatus(task, status)}
                >
                  {SETTABLE_STATUSES.map((status) => {
                    const { Icon, color, label } = taskStatusMeta[status];
                    return (
                      <ContextMenuRadioItem
                        key={status}
                        value={status}
                        disabled={!statusSettable(task.status, status)}
                        closeOnClick
                      >
                        <Icon aria-hidden="true" className={color} />
                        {label}
                      </ContextMenuRadioItem>
                    );
                  })}
                </ContextMenuRadioGroup>
              </TaskContextSubContent>
            </ContextMenuSub>
            <ContextMenuSub>
              <ContextMenuSubTrigger>
                <Flag aria-hidden="true" />
                Priority
              </ContextMenuSubTrigger>
              <TaskContextSubContent>
                <ContextMenuRadioGroup
                  value={task.priority}
                  onValueChange={(priority: TaskPriority) => actions.onPriority(task, priority)}
                >
                  {PRIORITY_META.map((meta) => (
                    <ContextMenuRadioItem key={meta.value} value={meta.value} closeOnClick>
                      <span aria-hidden="true" className={meta.glyph}>
                        <StatusGlyph task={{ status: "open", priority: meta.value }} />
                      </span>
                      <span className={cn("font-medium", meta.title)}>{meta.shortLabel}</span>{" "}
                      <span className="text-muted-foreground">{meta.label}</span>
                    </ContextMenuRadioItem>
                  ))}
                </ContextMenuRadioGroup>
              </TaskContextSubContent>
            </ContextMenuSub>
            <ContextMenuSub>
              <ContextMenuSubTrigger>
                <ChevronsUp aria-hidden="true" />
                Effort
              </ContextMenuSubTrigger>
              <TaskContextSubContent>
                <ContextMenuRadioGroup
                  value={task.effort}
                  onValueChange={(effort: TaskEffort) => actions.onEffort(task, effort)}
                >
                  {EFFORTS_LARGEST_FIRST.map((effort) => {
                    const Icon = EFFORT_ICONS[effort];
                    return (
                      <ContextMenuRadioItem key={effort} value={effort} closeOnClick>
                        <Icon aria-hidden="true" />
                        {effortTitle(effort)}
                      </ContextMenuRadioItem>
                    );
                  })}
                </ContextMenuRadioGroup>
              </TaskContextSubContent>
            </ContextMenuSub>
            <ContextMenuItem onClick={() => actions.onAddBlocker(task)}>
              <Link2 aria-hidden="true" />
              Blockers…
            </ContextMenuItem>
            <ContextMenuItem onClick={() => actions.onMoveUnder(task)}>
              <CornerDownRight aria-hidden="true" />
              Move under…
            </ContextMenuItem>
            {task.status === "done" || task.status === "canceled" ? null : (
              <ContextMenuItem onClick={() => actions.onQueue(task)}>
                <ListEnd aria-hidden="true" />
                {task.queue === null ? "Add to queue" : "Take out of queue"}
              </ContextMenuItem>
            )}
            {task.status === "done" || task.status === "canceled" ? null : (
              <ContextMenuSub>
                <ContextMenuSubTrigger>
                  <Package aria-hidden="true" />
                  Milestone
                </ContextMenuSubTrigger>
                <TaskContextSubContent>
                  <ContextMenuRadioGroup
                    value={task.milestone ?? 0}
                    onValueChange={(milestone: number) =>
                      actions.onMilestone(task, milestone === 0 ? null : milestone)
                    }
                  >
                    <ContextMenuRadioItem value={0} closeOnClick>
                      None
                    </ContextMenuRadioItem>
                    {actions.milestoneNames.map((name, index) => (
                      <ContextMenuRadioItem key={index} value={index + 1} closeOnClick>
                        Milestone {index + 1}
                        {name ? <span className="text-muted-foreground">{name}</span> : null}
                      </ContextMenuRadioItem>
                    ))}
                  </ContextMenuRadioGroup>
                </TaskContextSubContent>
              </ContextMenuSub>
            )}
            <ContextMenuItem
              disabled={task.status === "canceled"}
              onClick={() => actions.onCreateChild(task)}
            >
              <CornerDownRight aria-hidden="true" />
              New child
            </ContextMenuItem>
            <ContextMenuSub>
              <ContextMenuSubTrigger disabled={actions.reorderDisabledReason !== null}>
                <ArrowDownUp aria-hidden="true" />
                Reorder
              </ContextMenuSubTrigger>
              <TaskContextSubContent>
                <ContextMenuGroup>
                  <ContextMenuItem onClick={() => actions.onReorder("up")}>
                    <ArrowUp aria-hidden="true" />
                    Move up
                  </ContextMenuItem>
                  <ContextMenuItem onClick={() => actions.onReorder("down")}>
                    <ArrowDown aria-hidden="true" />
                    Move down
                  </ContextMenuItem>
                  <ContextMenuItem onClick={() => actions.onReorder("start")}>
                    <ChevronUp aria-hidden="true" />
                    Move to beginning
                  </ContextMenuItem>
                  <ContextMenuItem onClick={() => actions.onReorder("end")}>
                    <ChevronDown aria-hidden="true" />
                    Move to end
                  </ContextMenuItem>
                </ContextMenuGroup>
              </TaskContextSubContent>
            </ContextMenuSub>
            <ContextMenuItem onClick={() => actions.onToggleDetails(task)}>
              <ListChevronsUpDown aria-hidden="true" />
              {actions.detailsShown ? "Hide details" : "Show details"}
            </ContextMenuItem>
            <ContextMenuItem onClick={() => actions.onCopy(task)}>
              <Copy aria-hidden="true" />
              Copy text
            </ContextMenuItem>
          </ContextMenuGroup>
          <ContextMenuSeparator />
          <ContextMenuGroup>
            <ContextMenuItem variant="destructive" onClick={() => actions.onDelete(task)}>
              <CircleX aria-hidden="true" />
              Cancel task
            </ContextMenuItem>
          </ContextMenuGroup>
        </TaskContextMenuContent>
      ) : null}
    </ContextMenu>
  );
}
