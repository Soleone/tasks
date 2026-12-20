import { reloadSharedSettings } from "@/platform/sharedSettings";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { ClassificationToken } from "@/backend/taskText";
import { compareQueue, type TaskPriority, type TaskStatus } from "@/backend/taskModel";
import type { TaskListHandle } from "@/components/TaskList";
import type { ClassificationOption, TaskView } from "@/components/taskView";
import { contextTaskIds, taskGroupOrder } from "@/components/taskTree";
import {
  compareTasksForViewSort,
  presetStatuses,
  taskMatchesViewFilters,
  type SortDirection,
  type SortField,
  type StatusPreset,
} from "@/components/taskFilters";
import { lensFilter, type ListLens } from "@/components/listLens";
import {
  closeBackendSession,
  getWorkspaceChanges,
  listSyncConflicts,
  type SyncConflict,
  listTasksTogether,
} from "@/platform/backendClient";

const WORKSPACE_REVISION_POLL_MS = 1500;
/** Tasks per request; the list loads further pages as navigation nears its end. */
const TASK_PAGE_SIZE = 200;

type WorkspaceTasksView = {
  statusPreset: StatusPreset;
  exactStatus: TaskStatus | null;
  priorityFilter: TaskPriority | null;
  tagFilter: ClassificationOption[];
  searchQuery: string;
  showUnblocked: boolean;
  sortField: SortField;
  sortDirection: SortDirection;
  categoryFilter: ClassificationToken | null;
  /** The open lens, or null outside one. */
  lens: ListLens | null;
  setCategoryFilter: Dispatch<SetStateAction<ClassificationToken | null>>;
  setTagFilter: Dispatch<SetStateAction<ClassificationOption[]>>;
  taskListRef: RefObject<TaskListHandle | null>;
};

export function useWorkspaceTasks({
  statusPreset,
  exactStatus,
  priorityFilter,
  tagFilter,
  searchQuery,
  showUnblocked,
  sortField,
  sortDirection,
  categoryFilter,
  lens,
  setCategoryFilter,
  setTagFilter,
  taskListRef,
}: WorkspaceTasksView) {
  const [tasks, setTasks] = useState<TaskView[]>([]);
  const [contextTasks, setContextTasks] = useState<TaskView[]>([]);
  const [contextOrder, setContextOrder] = useState<Map<string, number>>(() => new Map());
  const [total, setTotal] = useState(0);
  const [categories, setCategories] = useState<ClassificationOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const querySequence = useRef(0);
  const initialLoadRetry = useRef(0);
  const statusPresetRef = useRef<StatusPreset>(statusPreset);
  const exactStatusRef = useRef<TaskStatus | null>(exactStatus);
  const priorityFilterRef = useRef<TaskPriority | null>(priorityFilter);
  const tagFilterRef = useRef<string[]>(tagFilter.map((tag) => tag.slug));
  const searchQueryRef = useRef(searchQuery);
  const showUnblockedRef = useRef(showUnblocked);
  const sortFieldRef = useRef<SortField>(sortField);
  const sortDirectionRef = useRef<SortDirection>(sortDirection);
  const categoryFilterRef = useRef<string | null>(categoryFilter?.slug ?? null);
  const lensRef = useRef(lens);
  const restoredMetadataRef = useRef(false);
  const workspaceRevisionRef = useRef<number | null>(null);
  const [syncConflicts, setSyncConflicts] = useState<SyncConflict[]>([]);
  const conflictCopiesRef = useRef(0);
  const reloadSyncConflicts = useCallback(async (): Promise<SyncConflict[]> => {
    const conflicts = await listSyncConflicts();
    setSyncConflicts(conflicts);
    return conflicts;
  }, []);
  // This client's own writes move the revision too, and the reload that answers them would drop
  // rows still lingering or sliding out of view. While set, the check waits for its next turn.
  const revisionCheckHeld = useRef(false);
  // Saves reply after later renders; their count changes must compare against the current list.
  const tasksRef = useRef(tasks);
  const contextTasksRef = useRef(contextTasks);

  // Runs the current query. Callers mark the list as loading first.
  const fetchTasks = useCallback(
    async (offset: number, preserveContextOrder: boolean, limit: number): Promise<boolean> => {
      const sequence = ++querySequence.current;
      try {
        const exact = exactStatusRef.current;
        const { statuses: lensStatuses, ...lensBounds } =
          lensRef.current === null ? { statuses: undefined } : lensFilter(lensRef.current);
        const queueLens = lensRef.current?.kind === "queue";
        const statuses =
          lensStatuses ?? (exact !== null ? [exact] : presetStatuses(statusPresetRef.current));
        // Every category, not just this view's, so the rows' category column keeps its width and
        // the editor can suggest any of them. It comes with the rows so both show at once.
        const {
          lists: [result],
          categories,
        } = await listTasksTogether(
          [
            {
              status: statuses,
              offset,
              unblocked: showUnblockedRef.current,
              category: categoryFilterRef.current ?? undefined,
              priority: priorityFilterRef.current ?? undefined,
              tags: tagFilterRef.current,
              search: searchQueryRef.current,
              // A goal lens's category replaces the view's.
              ...lensBounds,
              limit,
              // In the queue, manual order is the queue's own, and like manual order it never reverses.
              ...(queueLens && sortFieldRef.current === "manual"
                ? { sort: "queue", direction: "asc" }
                : { sort: sortFieldRef.current, direction: sortDirectionRef.current }),
              // The queue is one line, so its subtasks come without their trees.
              includeAncestors: !queueLens,
              includeDescendants: !queueLens,
            },
          ],
          !offset,
        );
        if (sequence !== querySequence.current) return false;
        if (categories) setCategories(categories);
        workspaceRevisionRef.current = result.workspaceRevision;
        if (!offset && !preserveContextOrder) setContextOrder(new Map());
        setTasks((previous) =>
          offset
            ? [
                ...previous,
                ...result.tasks.filter(
                  (task) => !previous.some((existing) => existing.id === task.id),
                ),
              ]
            : result.tasks,
        );
        setContextTasks((previous) => {
          if (!offset) return result.contextTasks;
          const next = new Map(previous.map((task) => [task.id, task]));
          for (const task of result.contextTasks) next.set(task.id, task);
          return [...next.values()];
        });
        if (!offset && !restoredMetadataRef.current) {
          restoredMetadataRef.current = true;
          const categorySlug = categoryFilterRef.current;
          const tagSlugs = tagFilterRef.current;
          const loadedTasks = [...result.tasks, ...result.contextTasks];
          if (categorySlug !== null) {
            const category = loadedTasks.find(
              (task) => task.category?.slug === categorySlug,
            )?.category;
            const enriched: ClassificationToken = category
              ? { slug: category.slug, label: category.label }
              : { slug: categorySlug, label: categorySlug };
            setCategoryFilter((previous) =>
              previous?.slug === enriched.slug && previous.label === enriched.label
                ? previous
                : enriched,
            );
          }
          if (tagSlugs.length > 0) {
            const tags = new Map(
              loadedTasks.flatMap((task) => task.tags).map((tag) => [tag.slug, tag]),
            );
            const enriched = tagSlugs.map((slug) => {
              const tag = tags.get(slug);
              return tag
                ? {
                    ...tag,
                    taskCount: loadedTasks.filter((task) =>
                      task.tags.some((entry) => entry.slug === tag.slug),
                    ).length,
                  }
                : { slug, label: slug, taskCount: 0 };
            });
            setTagFilter((previous) => {
              const unchanged =
                previous.length === enriched.length &&
                previous.every(
                  (tag, index) =>
                    tag.slug === enriched[index].slug &&
                    tag.label === enriched[index].label &&
                    tag.taskCount === enriched[index].taskCount,
                );
              return unchanged ? previous : enriched;
            });
          }
        }
        setTotal(result.total);
        initialLoadRetry.current = 0;
        return true;
      } catch (caught) {
        if (sequence === querySequence.current)
          setLoadError(caught instanceof Error ? caught.message : String(caught));
        return false;
      } finally {
        if (sequence === querySequence.current) setLoading(false);
      }
    },
    [setCategoryFilter, setTagFilter],
  );

  // A reload from the top asks for every row already loaded, so an edit or a
  // poll never shrinks a list that was paged further.
  const refreshTasks = useCallback(
    (offset = 0, preserveContextOrder = false): Promise<boolean> => {
      setLoading(true);
      setLoadError(null);
      const limit = offset ? TASK_PAGE_SIZE : Math.max(TASK_PAGE_SIZE, tasksRef.current.length);
      return fetchTasks(offset, preserveContextOrder, limit);
    },
    [fetchTasks],
  );

  /** Drops the answers of queries still in flight. */
  const invalidateQueries = useCallback((): void => {
    ++querySequence.current;
  }, []);

  useEffect(() => {
    statusPresetRef.current = statusPreset;
    exactStatusRef.current = exactStatus;
    priorityFilterRef.current = priorityFilter;
    tagFilterRef.current = tagFilter.map((tag) => tag.slug);
    searchQueryRef.current = searchQuery;
    showUnblockedRef.current = showUnblocked;
    sortFieldRef.current = sortField;
    sortDirectionRef.current = sortDirection;
    categoryFilterRef.current = categoryFilter?.slug ?? null;
    lensRef.current = lens;
    tasksRef.current = tasks;
    contextTasksRef.current = contextTasks;
  });

  // A changed view starts loading in the same render it changes in, and the
  // query for it runs once that render commits.
  const viewKey = JSON.stringify([
    statusPreset,
    exactStatus,
    priorityFilter,
    tagFilter.map((tag) => tag.slug),
    searchQuery,
    showUnblocked,
    sortField,
    sortDirection,
    categoryFilter?.slug ?? null,
    lens,
  ]);
  const [loadingViewKey, setLoadingViewKey] = useState(viewKey);
  if (loadingViewKey !== viewKey) {
    setLoadingViewKey(viewKey);
    setLoading(true);
    setLoadError(null);
  }

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetchTasks sets state only after its query answers
    void fetchTasks(0, false, TASK_PAGE_SIZE);
  }, [viewKey, fetchTasks]);

  useEffect(() => {
    if (loading || !loadError || tasks.length > 0 || initialLoadRetry.current >= 3) return;

    const attempt = initialLoadRetry.current;
    initialLoadRetry.current += 1;
    const timeout = window.setTimeout(
      () => {
        void refreshTasks();
      },
      250 * (attempt + 1),
    );
    return () => window.clearTimeout(timeout);
  }, [loading, loadError, tasks.length, refreshTasks]);

  const finishIdentityPreservingRefresh = useCallback((): void => {
    window.requestAnimationFrame(() => taskListRef.current?.finishIdentityPreservingRefresh());
  }, [taskListRef]);

  useEffect(() => {
    if (loading) return;

    let disposed = false;
    let checking = false;

    const checkWorkspaceRevision = async (): Promise<void> => {
      if (
        disposed ||
        checking ||
        revisionCheckHeld.current ||
        document.visibilityState === "hidden"
      )
        return;
      checking = true;
      try {
        const { revision, conflictCopies } = await getWorkspaceChanges();
        if (disposed) return;
        // Reading every version costs a full look at the folder, so only a changed count asks.
        if (conflictCopies !== conflictCopiesRef.current) {
          await reloadSyncConflicts();
          conflictCopiesRef.current = conflictCopies;
        }
        const previousRevision = workspaceRevisionRef.current;
        if (previousRevision !== null && revision !== previousRevision) {
          taskListRef.current?.startIdentityPreservingRefresh();
          try {
            await refreshTasks();
          } finally {
            finishIdentityPreservingRefresh();
          }
        } else if (previousRevision === null) {
          workspaceRevisionRef.current = revision;
        }
      } catch {
        // Focus and explicit refresh still surface backend failures.
      } finally {
        checking = false;
      }
    };

    const refreshOnVisibility = (): void => {
      if (document.visibilityState === "visible") void checkWorkspaceRevision();
    };
    const interval = window.setInterval(
      () => void checkWorkspaceRevision(),
      WORKSPACE_REVISION_POLL_MS,
    );
    document.addEventListener("visibilitychange", refreshOnVisibility);
    return () => {
      disposed = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshOnVisibility);
    };
  }, [loading, refreshTasks, reloadSyncConflicts, finishIdentityPreservingRefresh, taskListRef]);

  useEffect(() => {
    const refreshOnFocus = (): void => {
      void refreshTasks();
      // Another device may have synced new colors or goals; a failed read keeps the ones shown.
      reloadSharedSettings().catch(() => undefined);
    };
    window.addEventListener("focus", refreshOnFocus);
    return () => {
      invalidateQueries();
      window.removeEventListener("focus", refreshOnFocus);
      void closeBackendSession();
    };
  }, [refreshTasks, invalidateQueries]);

  function syncContextTasks(nextTasks: TaskView[], candidates: readonly TaskView[] = []): void {
    setContextTasks((previous) => {
      const visibleIds = new Set(nextTasks.map((entry) => entry.id));
      const byId = new Map(
        [...previous, ...nextTasks, ...candidates].map((entry) => [entry.id, entry]),
      );
      const requiredContextIds = contextTaskIds(nextTasks, [...byId.values()]);
      return [...byId.values()].filter(
        (entry) => !visibleIds.has(entry.id) && requiredContextIds.has(entry.id),
      );
    });
  }

  // Keeps the groups that remain in the order they showed before rows left them.
  function freezeContextOrder(): void {
    const currentGroupOrder = taskGroupOrder(tasksRef.current, contextTasksRef.current);
    setContextOrder((previous) => {
      const next = new Map(previous);
      let nextOrder = Math.max(-1, ...next.values()) + 1;
      for (const rootId of currentGroupOrder.keys()) {
        if (next.has(rootId)) continue;
        next.set(rootId, nextOrder);
        nextOrder += 1;
      }
      return next;
    });
  }

  function removeVisibleTasks(taskIds: string[]): void {
    const tasks = tasksRef.current;
    const ids = new Set(taskIds);
    const nextTasks = tasks.filter((task) => !ids.has(task.id));
    const removed = tasks.length - nextTasks.length;
    setContextTasks((previous) => previous.filter((task) => !ids.has(task.id)));
    freezeContextOrder();
    setTasks(nextTasks);
    setTotal((previous) => Math.max(previous - removed, 0));
    syncContextTasks(nextTasks);
  }

  function updateVisibleTask(task: TaskView): void {
    updateVisibleTasks([task]);
  }

  function updateVisibleTasks(updatedTasks: TaskView[]): void {
    if (updatedTasks.length === 0) return;
    const tasks = tasksRef.current;
    const contextTasks = contextTasksRef.current;
    const updates = new Map(updatedTasks.map((task) => [task.id, task]));
    let nextTasks = tasks;
    let totalDelta = 0;
    let membershipChanged = false;
    let removedTask = false;
    for (const task of updates.values()) {
      const currentIndex = nextTasks.findIndex((existing) => existing.id === task.id);
      const wasVisible = currentIndex !== -1;
      const previous = wasVisible
        ? nextTasks[currentIndex]
        : contextTasks.find((existing) => existing.id === task.id);
      const wasMatching = previous !== undefined && isCurrentViewMatch(previous);
      const visible = isCurrentViewMatch(task);
      if (visible) {
        if (wasVisible) {
          nextTasks = nextTasks.map((existing) => (existing.id === task.id ? task : existing));
        } else if (!wasMatching) {
          nextTasks = [...nextTasks, task].sort((a, b) =>
            compareTasksForViewSort(a, b, sortField, sortDirection),
          );
          totalDelta += 1;
          membershipChanged = true;
        }
      } else if (wasVisible) {
        nextTasks = nextTasks.filter((existing) => existing.id !== task.id);
        totalDelta -= 1;
        membershipChanged = true;
        removedTask = true;
      } else if (wasMatching) {
        totalDelta -= 1;
      }
    }
    if (removedTask) freezeContextOrder();
    // A move in the queue changes no membership, so the queue's order is kept here.
    if (lens?.kind === "queue" && sortField === "manual")
      nextTasks = [...nextTasks].sort(compareQueue);
    // Milestones stay grouped, as the query groups them; the sort is stable.
    if (lens?.kind === "milestones")
      nextTasks = [...nextTasks].sort((a, b) => {
        // Grouped like the backend: categories by slug, uncategorized last, then milestones.
        const left = a.category?.slug ?? "~";
        const right = b.category?.slug ?? "~";
        return left < right ? -1 : left > right ? 1 : a.milestone! - b.milestone!;
      });
    setTasks(nextTasks);
    if (totalDelta !== 0) setTotal((previous) => Math.max(previous + totalDelta, 0));
    syncContextTasks(nextTasks, updatedTasks);
    if (membershipChanged && sortField === "manual") void refreshTasks(0, true);
  }

  function isCurrentViewMatch(task: TaskView): boolean {
    return taskMatchesViewFilters(task, {
      exactStatus,
      statusPreset,
      showUnblocked,
      categorySlug: categoryFilter?.slug ?? null,
      priorityFilter,
      tagSlugs: tagFilter.map((tag) => tag.slug),
      searchQuery,
      lens: lens === null ? null : lensFilter(lens),
    });
  }

  function taskIsInCurrentView(task: TaskView, visibleTasks: readonly TaskView[] = tasks): boolean {
    if (isCurrentViewMatch(task)) return true;

    const otherVisibleTasks = visibleTasks.filter((entry) => entry.id !== task.id);
    return contextTaskIds(otherVisibleTasks, [...contextTasks, ...otherVisibleTasks, task]).has(
      task.id,
    );
  }

  function holdRevisionCheck(held: boolean): void {
    revisionCheckHeld.current = held;
  }

  function visibleTasksAfterUpdate(updatedTasks: readonly TaskView[]): TaskView[] {
    const updates = new Map(updatedTasks.map((task) => [task.id, task]));
    const nextTasks = tasks.flatMap((existing) => {
      const updated = updates.get(existing.id);
      if (!updated) return [existing];
      return isCurrentViewMatch(updated) ? [updated] : [];
    });
    const existingIds = new Set(tasks.map((task) => task.id));
    for (const updated of updatedTasks) {
      if (!existingIds.has(updated.id) && isCurrentViewMatch(updated)) nextTasks.push(updated);
    }
    return nextTasks;
  }

  return {
    tasks,
    setTasks,
    categories,
    contextTasks,
    contextOrder,
    total,
    loading,
    loadError,
    invalidateQueries,
    sortFieldRef,
    categoryFilterRef,
    refreshTasks,
    syncConflicts,
    reloadSyncConflicts,
    finishIdentityPreservingRefresh,
    holdRevisionCheck,
    removeVisibleTasks,
    updateVisibleTask,
    updateVisibleTasks,
    isCurrentViewMatch,
    taskIsInCurrentView,
    visibleTasksAfterUpdate,
  };
}
