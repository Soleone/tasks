import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import type { VisibleTaskRow } from "./taskTree";
import { changesOrder, type TaskMovePlacement } from "./taskReordering";
import { useStableHandler } from "./useStableHandler";

/** How far a press travels before it becomes a drag, so a slightly shaky click still clicks. */
const DRAG_THRESHOLD_PX = 5;
/** Within this distance of the list's top or bottom edge, a drag scrolls the list. */
const EDGE_SCROLL_PX = 48;
/**
 * Presses here keep their own meaning instead of dragging the row: text being edited, and links,
 * which the browser drags itself. Buttons on the row still drag, since a click never moves.
 */
const OWN_PRESS = "a, input, textarea, select, [contenteditable='true']";

/** What a drag of a row carries and where it can land, both in list order. */
export type RowDragPlan = { moving: VisibleTaskRow[]; scope: VisibleTaskRow[] };
/** Where the drop line sits, in the list's scrolled content. */
type DropLine = { top: number; left: number };

type Session = RowDragPlan & {
  row: VisibleTaskRow;
  startX: number;
  startY: number;
  y: number;
  started: boolean;
  placement: TaskMovePlacement | null;
};

/**
 * Drag a task row with the mouse or a pen to drop it beside a sibling (`reorder.drag`).
 * Touch keeps its scroll and long-press menu.
 */
export function useTaskRowDrag({
  list,
  plan,
  onDrop,
  onRefused,
}: {
  list: RefObject<HTMLElement | null>;
  /** null leaves the press alone; a string is why this row can't be dragged now. */
  plan: (row: VisibleTaskRow) => RowDragPlan | string | null;
  onDrop: (row: VisibleTaskRow, moving: VisibleTaskRow[], placement: TaskMovePlacement) => void;
  onRefused: (reason: string) => void;
}) {
  const [movingIds, setMovingIds] = useState<ReadonlySet<string> | null>(null);
  const [line, setLine] = useState<DropLine | null>(null);
  const stop = useRef<() => void>(() => {});
  useEffect(() => () => stop.current(), []);

  function rowElement(row: VisibleTaskRow): Element | null | undefined {
    return list.current?.querySelector(`[data-task-id="${CSS.escape(row.task.id)}"]`);
  }

  function rectOf(row: VisibleTaskRow): DOMRect | undefined {
    const element = rowElement(row);
    // A root's drop zone spans its family, so its children never split it.
    return (row.depth === 0 ? element?.parentElement : element)?.getBoundingClientRect();
  }

  function aim(current: Session): void {
    const container = list.current;
    if (!container) return;
    const moving = new Set(current.moving.map((row) => row.task.id));
    const targets = current.scope.filter((row) => !moving.has(row.task.id));
    const rects = targets.map(rectOf);
    let index = rects.findIndex((rect) => rect !== undefined && current.y < rect.bottom);
    if (index < 0) index = targets.length - 1;
    const rect = rects[index];
    if (!rect) return;
    const before = current.y < rect.top + rect.height / 2;
    const anchor = targets[index].task.id;
    const placement = before ? { beforeId: anchor } : { afterId: anchor };
    current.placement = changesOrder(current.scope, current.moving, placement) ? placement : null;
    if (!current.placement) {
      setLine(null);
      return;
    }
    // The line sits midway into the gap toward the neighbor on that side, wherever it is.
    const neighbor = rects[before ? index - 1 : index + 1];
    const edge = before ? rect.top : rect.bottom;
    const middle = neighbor ? (edge + (before ? neighbor.bottom : neighbor.top)) / 2 : edge;
    const box = container.getBoundingClientRect();
    // Among children, the line starts at their family's rail.
    const element = targets[index].depth === 1 ? rowElement(targets[index]) : null;
    const rail = element ? parseFloat(getComputedStyle(element, "::before").left) || 0 : 0;
    setLine({ top: middle - box.top + container.scrollTop, left: rect.left - box.left + rail });
  }

  const onRowPointerDown = useStableHandler((row: VisibleTaskRow, event: PointerEvent) => {
    if (event.button !== 0 || event.pointerType === "touch") return;
    if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    if ((event.target as Element).closest(OWN_PRESS)) return;
    const planned = plan(row);
    if (planned === null) return;
    stop.current();
    const press: Session = {
      row,
      ...(typeof planned === "string" ? { moving: [], scope: [] } : planned),
      startX: event.clientX,
      startY: event.clientY,
      y: event.clientY,
      started: false,
      placement: null,
    };
    let frame = 0;

    function scrollNearEdges(): void {
      const container = list.current;
      if (container) {
        const box = container.getBoundingClientRect();
        const above = press.y - box.top;
        const below = box.bottom - press.y;
        const step =
          above < EDGE_SCROLL_PX
            ? -(EDGE_SCROLL_PX - above)
            : below < EDGE_SCROLL_PX
              ? EDGE_SCROLL_PX - below
              : 0;
        if (step !== 0) {
          container.scrollTop += Math.round(step / 3);
          aim(press);
        }
      }
      frame = requestAnimationFrame(scrollNearEdges);
    }

    function move(moved: globalThis.PointerEvent): void {
      press.y = moved.clientY;
      if (!press.started) {
        if (
          Math.hypot(moved.clientX - press.startX, moved.clientY - press.startY) < DRAG_THRESHOLD_PX
        )
          return;
        if (typeof planned === "string") {
          end();
          onRefused(planned);
          return;
        }
        press.started = true;
        window.getSelection()?.removeAllRanges();
        document.documentElement.dataset.taskDragging = "";
        setMovingIds(new Set(press.moving.map((moving) => moving.task.id)));
        frame = requestAnimationFrame(scrollNearEdges);
      }
      aim(press);
    }

    function release(): void {
      const { started, placement } = press;
      end();
      if (!started) return;
      // The click that ends a drag isn't a click on the row.
      const swallow = (click: MouseEvent) => click.stopPropagation();
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, { capture: true }));
      if (placement) onDrop(press.row, press.moving, placement);
    }

    function cancelOnEscape(key: KeyboardEvent): void {
      if (key.key !== "Escape") return;
      key.preventDefault();
      key.stopPropagation();
      end();
    }

    function end(): void {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("keydown", cancelOnEscape, true);
      delete document.documentElement.dataset.taskDragging;
      stop.current = () => {};
      setMovingIds(null);
      setLine(null);
    }

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", end);
    window.addEventListener("keydown", cancelOnEscape, true);
    stop.current = end;
  });
  return { movingIds, line, onRowPointerDown };
}
