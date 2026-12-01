import { useEffect, useRef, type PointerEvent, type RefObject } from "react";
import { flushSync } from "react-dom";
import type { VisibleTaskRow } from "./taskTree";
import { changesOrder, movedTaskRows, type TaskMovePlacement } from "./taskReordering";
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

/** Where a row of the scope sat when the drag started, in the list's scrolled content. */
type Slot = { element: HTMLElement; top: number; height: number };

/**
 * Drag a task row with the mouse or a pen to drop it beside a sibling (`reorder.drag`). The row
 * lifts and follows the pointer while its siblings slide aside to show where it lands. Touch keeps
 * its scroll and long-press menu.
 *
 * The preview moves elements by hand rather than through React, so a drag re-renders nothing until
 * the drop.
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
  const stop = useRef<() => void>(() => {});
  useEffect(() => () => stop.current(), []);
  const onRowPointerDown = useStableHandler((row: VisibleTaskRow, event: PointerEvent) => {
    const container = list.current;
    if (!container || event.button !== 0 || event.pointerType === "touch") return;
    if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    if ((event.target as Element).closest(OWN_PRESS)) return;
    const planned = plan(row);
    if (planned === null) return;
    const { moving, scope } = typeof planned === "string" ? { moving: [], scope: [] } : planned;
    const movingIds = new Set(moving.map((each) => each.task.id));
    const startX = event.clientX;
    const startY = event.clientY;
    let pointerY = startY;
    let started = false;
    let placement: TaskMovePlacement | null = null;
    let frame = 0;
    const slots = new Map<string, Slot>();
    let grabbed: Slot | undefined;
    let startTop = 0;
    let family: HTMLElement | null = null;

    /** Where the pointer is in the list's scrolled content. */
    function contentY(y: number): number {
      return y - container!.getBoundingClientRect().top + container!.scrollTop;
    }

    function lift(): void {
      const top = container!.getBoundingClientRect().top - container!.scrollTop;
      for (const each of scope) {
        const element = container!.querySelector<HTMLElement>(
          `[data-task-id="${CSS.escape(each.task.id)}"]`,
        );
        // A root moves with its family, so the drop zone spans the whole family.
        const target = each.depth === 0 ? element?.parentElement : element;
        if (!target) continue;
        const rect = target.getBoundingClientRect();
        slots.set(each.task.id, { element: target, top: rect.top - top, height: rect.height });
        target.dataset.dragShift = "";
      }
      grabbed = slots.get(row.task.id);
      if (!grabbed) return;
      delete grabbed.element.dataset.dragShift;
      grabbed.element.dataset.dragLifted = "";
      startTop = contentY(startY);
      // Off-screen families skip painting, which would cut off a child lifted past its family.
      if (row.depth === 1) {
        family = grabbed.element.parentElement;
        family?.style.setProperty("content-visibility", "visible");
      }
    }

    function aim(): void {
      if (!grabbed) return;
      const y = contentY(pointerY);
      const targets = scope.filter(
        (each) => !movingIds.has(each.task.id) && slots.has(each.task.id),
      );
      let index = targets.findIndex((each) => {
        const slot = slots.get(each.task.id)!;
        return y < slot.top + slot.height;
      });
      if (index < 0) index = targets.length - 1;
      if (index < 0) return;
      const slot = slots.get(targets[index].task.id)!;
      const anchor = targets[index].task.id;
      const aimed = y < slot.top + slot.height / 2 ? { beforeId: anchor } : { afterId: anchor };
      placement = changesOrder(scope, moving, aimed) ? aimed : null;
      arrange(placement ? movedTaskRows(scope, moving, placement) : scope);
      const first = slots.get(scope[0].task.id)!;
      const last = slots.get(scope.at(-1)!.task.id)!;
      // The lifted row follows the pointer, kept within its siblings.
      const offset = Math.min(
        Math.max(y - startTop, first.top - grabbed.top),
        last.top + last.height - grabbed.top - grabbed.height,
      );
      grabbed.element.style.transform = `translateY(${offset}px)`;
    }

    /** Slides each row of the scope to its place in `order`, keeping the gaps between places. */
    function arrange(order: readonly VisibleTaskRow[]): void {
      const places = scope.flatMap((each) => slots.get(each.task.id) ?? []);
      let top = places[0]?.top ?? 0;
      order.forEach((each, index) => {
        const slot = slots.get(each.task.id);
        if (!slot) return;
        if (slot !== grabbed) slot.element.style.transform = `translateY(${top - slot.top}px)`;
        slot.element.dataset.dragTop = String(top - slot.top);
        const next = places[index + 1];
        const gap = next ? next.top - places[index].top - places[index].height : 0;
        top += slot.height + gap;
      });
    }

    function scrollNearEdges(): void {
      const box = container!.getBoundingClientRect();
      const above = pointerY - box.top;
      const below = box.bottom - pointerY;
      const step =
        above < EDGE_SCROLL_PX
          ? -(EDGE_SCROLL_PX - above)
          : below < EDGE_SCROLL_PX
            ? EDGE_SCROLL_PX - below
            : 0;
      if (step !== 0) {
        container!.scrollTop += Math.round(step / 3);
        aim();
      }
      frame = requestAnimationFrame(scrollNearEdges);
    }

    function move(moved: globalThis.PointerEvent): void {
      pointerY = moved.clientY;
      if (!started) {
        if (Math.hypot(moved.clientX - startX, moved.clientY - startY) < DRAG_THRESHOLD_PX) return;
        if (typeof planned === "string") {
          stopListening();
          onRefused(planned);
          return;
        }
        started = true;
        window.getSelection()?.removeAllRanges();
        document.documentElement.dataset.taskDragging = "";
        lift();
        frame = requestAnimationFrame(scrollNearEdges);
      }
      aim();
    }

    function release(): void {
      if (!started) {
        stopListening();
        return;
      }
      // The click that ends a drag isn't a click on the row.
      const swallow = (click: MouseEvent) => click.stopPropagation();
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, { capture: true }));
      settle(placement);
    }

    function cancelOnEscape(key: KeyboardEvent): void {
      if (key.key !== "Escape") return;
      key.preventDefault();
      key.stopPropagation();
      settle(null);
    }

    /** The lifted row glides into its place, or back to where it was, before the list changes. */
    function settle(landing: TaskMovePlacement | null): void {
      stopListening();
      if (!grabbed) return clear();
      if (!landing) arrange(scope);
      const { element } = grabbed;
      element.dataset.dragLifted = "settling";
      element.style.transform = `translateY(${element.dataset.dragTop ?? 0}px)`;
      const duration = parseFloat(getComputedStyle(element).transitionDuration) * 1000 || 0;
      const timer = setTimeout(land, duration);
      stop.current = land;
      function land(): void {
        clearTimeout(timer);
        stop.current = () => {};
        // The new order renders before the rows lose their offsets, so nothing jumps.
        if (landing) flushSync(() => onDrop(row, moving, landing));
        clear();
      }
    }

    function stopListening(): void {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", cancelOnEscape, true);
      delete document.documentElement.dataset.taskDragging;
    }

    function clear(): void {
      for (const { element } of slots.values()) {
        element.style.removeProperty("transform");
        delete element.dataset.dragShift;
        delete element.dataset.dragLifted;
        delete element.dataset.dragTop;
      }
      family?.style.removeProperty("content-visibility");
    }

    function cancel(): void {
      stopListening();
      clear();
    }

    stop.current();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", cancelOnEscape, true);
    stop.current = cancel;
  });
  return onRowPointerDown;
}
