import { CommandError } from "./errors.js";
import { isDueDate } from "./dueDate.js";
import { assertArgs, isRecord, TASK_LIST_MAX_LIMIT } from "./protocol.js";
import type { CanonicalTask, TaskEffort, TaskMeta } from "./taskModel.js";
import { compareTasks, DEFAULT_EFFORT, isTimestamp } from "./taskModel.js";
import { typedText } from "./shorthand.js";
import type { QueryAuthority } from "./queryCache.js";

export type TaskProjection = Omit<CanonicalTask, "queue" | "milestone"> & {
  attachments: string[];
  due: string | null;
  effort: TaskEffort;
  meta: TaskMeta;
  queue: string | null;
  /** The milestone's number in its category, 1 first, or null outside one with work left. */
  milestone: number | null;
  /** The stored rank behind that number, which never changes, so a milestone's name can follow it. */
  milestoneRank: number | null;
  /** Its milestone's tasks done and in all, canceled ones left out; null with `milestone`. */
  milestoneProgress: { done: number; total: number } | null;
  version: number;
  blockedByIds: string[];
};
const slugPattern = /^[a-z](?:[a-z0-9_-]*[a-z0-9_])?$/;
const taskStatuses = new Set(["open", "in_progress", "paused", "done", "canceled"]);

function invalidFilter(field: string): never {
  throw new CommandError("INVALID_ARGUMENT", `invalid query ${field}`);
}

function asciiLower(value: string): string {
  return value.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

function filterSlug(value: unknown, marker: string): string {
  if (typeof value !== "string") invalidFilter("classification");
  const trimmed = value.trim();
  const slug = asciiLower(trimmed.startsWith(marker) ? trimmed.slice(1) : trimmed);
  if (!slugPattern.test(slug)) invalidFilter("classification");
  return slug;
}

function queryInteger(value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isSafeInteger(value)) invalidFilter("integer");
  return value;
}

/** Each category's milestone ranks that still have an open, in-progress or paused task, lowest first. */
function openMilestones(tasks: CanonicalTask[]): Map<string | null, number[]> {
  const ranks = new Map<string | null, Set<number>>();
  for (const task of tasks) {
    if (task.milestone === undefined || task.status === "done" || task.status === "canceled")
      continue;
    const category = ranks.get(task.category) ?? new Set();
    category.add(task.milestone);
    ranks.set(task.category, category);
  }
  return new Map([...ranks].map(([category, set]) => [category, [...set].sort((a, b) => a - b)]));
}

/** Each milestone's tasks done and in all, by category and rank; canceled tasks don't ship, so don't count. */
function milestoneProgress(tasks: CanonicalTask[]): Map<string, { done: number; total: number }> {
  const progress = new Map<string, { done: number; total: number }>();
  for (const task of tasks) {
    if (task.milestone === undefined || task.status === "canceled") continue;
    const key = `${task.category}:${task.milestone}`;
    const tally = progress.get(key) ?? { done: 0, total: 0 };
    tally.total += 1;
    if (task.status === "done") tally.done += 1;
    progress.set(key, tally);
  }
  return progress;
}

export function projectTasks(tasks: CanonicalTask[], authority: QueryAuthority): TaskProjection[] {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const milestones = openMilestones(tasks);
  const progress = milestoneProgress(tasks);
  return tasks.map(({ milestone, ...task }) => {
    const number =
      milestone === undefined
        ? null
        : (milestones.get(task.category)?.indexOf(milestone) ?? -1) + 1 || null;
    return {
      ...task,
      text: typedText(task),
      attachments: task.attachments ?? [],
      due: task.due ?? null,
      effort: task.effort ?? DEFAULT_EFFORT,
      meta: task.meta ?? {},
      queue: task.queue ?? null,
      milestone: number,
      milestoneRank: number === null ? null : milestone!,
      milestoneProgress: number === null ? null : progress.get(`${task.category}:${milestone}`)!,
      version: authority.versions.get(task.id)!,
      blockedByIds: task.dependencyIds.filter((id) => byId.get(id)!.status !== "canceled"),
    };
  });
}

/** Categories by slug, uncategorized last, then milestones in order. */
function compareMilestones(left: TaskProjection, right: TaskProjection): number {
  const a = left.category ?? "~";
  const b = right.category ?? "~";
  return a < b ? -1 : a > b ? 1 : left.milestone! - right.milestone!;
}

function manualPreorder(tasks: TaskProjection[]): TaskProjection[] {
  const scopes = new Map<string | null, TaskProjection[]>();
  for (const task of tasks) {
    const scope = scopes.get(task.parentId) ?? [];
    scope.push(task);
    scopes.set(task.parentId, scope);
  }
  for (const scope of scopes.values()) scope.sort(compareTasks);
  const stack = [...(scopes.get(null) ?? [])].reverse();
  const ordered: TaskProjection[] = [];
  while (stack.length > 0) {
    const task = stack.pop()!;
    ordered.push(task);
    const children = scopes.get(task.id) ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) stack.push(children[index]);
  }
  return ordered;
}

function listTasks(
  tasks: TaskProjection[],
  args: Record<string, unknown>,
  revision: number,
): Record<string, unknown> {
  assertArgs(args, [
    "status",
    "priority",
    "category",
    "categoryIsNull",
    "excludeCategories",
    "tags",
    "search",
    "unblocked",
    "queued",
    "milestones",
    "closedSince",
    "closedBefore",
    "dueBefore",
    "ids",
    "includeAncestors",
    "includeDescendants",
    "sort",
    "direction",
    "limit",
    "offset",
  ]);
  const statuses =
    args.status === undefined ? [] : Array.isArray(args.status) ? args.status : [args.status];
  if (statuses.some((status) => typeof status !== "string" || !taskStatuses.has(status)))
    invalidFilter("status");
  const priority = args.priority === undefined ? undefined : queryInteger(args.priority, 2);
  if (priority !== undefined && (priority < 0 || priority > 4)) invalidFilter("priority");
  for (const field of [
    "categoryIsNull",
    "unblocked",
    "queued",
    "milestones",
    "includeAncestors",
    "includeDescendants",
  ]) {
    if (args[field] !== undefined && typeof args[field] !== "boolean") invalidFilter(field);
  }
  const category = args.category === undefined ? undefined : filterSlug(args.category, "@");
  if (category !== undefined && args.categoryIsNull === true) invalidFilter("category/null");
  if (args.excludeCategories !== undefined && !Array.isArray(args.excludeCategories))
    invalidFilter("excludeCategories");
  const excluded = (args.excludeCategories as unknown[] | undefined)?.map((slug) =>
    filterSlug(slug, "@"),
  );
  const rawTags =
    args.tags === undefined ? undefined : Array.isArray(args.tags) ? args.tags : [args.tags];
  if (rawTags?.length === 0) invalidFilter("tags");
  const tags = rawTags?.map((tag) => filterSlug(tag, "#")) ?? [];
  let search: string | undefined;
  if (args.search !== undefined) {
    if (typeof args.search !== "string" || args.search.trim() === "") invalidFilter("search");
    search = args.search.trim().slice(0, 200);
    if (/[\uD800-\uDBFF]$/.test(search)) search = search.slice(0, -1);
    search = search.toLowerCase();
  }
  // Stored times share this exact form, so text order is time order.
  const closedSince = args.closedSince;
  if (closedSince !== undefined && !isTimestamp(closedSince)) invalidFilter("closedSince");
  const closedBefore = args.closedBefore;
  if (closedBefore !== undefined && !isTimestamp(closedBefore)) invalidFilter("closedBefore");
  // Due dates are `YYYY-MM-DD`, so text order is day order too.
  const dueBefore = args.dueBefore;
  if (dueBefore !== undefined && !isDueDate(dueBefore)) invalidFilter("dueBefore");
  if (
    args.ids !== undefined &&
    !(Array.isArray(args.ids) && args.ids.every((id) => typeof id === "string"))
  )
    invalidFilter("ids");
  const ids = args.ids === undefined ? undefined : new Set(args.ids as string[]);
  const sort = args.sort === undefined ? "created" : args.sort;
  if (
    !["created", "updated", "priority", "effort", "due", "closed", "queue", "manual"].includes(
      sort as string,
    )
  )
    invalidFilter("sort");
  const direction =
    args.direction === undefined
      ? sort === "priority" || sort === "due" || sort === "queue"
        ? "asc"
        : "desc"
      : args.direction;
  if (direction !== "asc" && direction !== "desc") invalidFilter("direction");
  const limit = Math.min(TASK_LIST_MAX_LIMIT, Math.max(1, queryInteger(args.limit, 50)));
  const offset = Math.max(0, queryInteger(args.offset, 0));
  const ordered = manualPreorder(tasks);
  const matching = ordered.filter(
    (task) =>
      (statuses.length === 0 || statuses.includes(task.status)) &&
      (priority === undefined || task.priority === priority) &&
      (category === undefined || task.category === category) &&
      (args.categoryIsNull !== true || task.category === null) &&
      (task.category === null || !excluded?.includes(task.category)) &&
      tags.every((tag) => task.tags.includes(tag)) &&
      (args.unblocked !== true || task.blockedByIds.length === 0) &&
      (args.queued !== true || task.queue !== null) &&
      (args.milestones !== true || task.milestone !== null) &&
      (closedSince === undefined || (task.closedAt !== null && task.closedAt >= closedSince)) &&
      (closedBefore === undefined || (task.closedAt !== null && task.closedAt < closedBefore)) &&
      (dueBefore === undefined || (task.due !== null && task.due < dueBefore)) &&
      (ids === undefined || ids.has(task.id)) &&
      (search === undefined ||
        task.title.toLowerCase().includes(search) ||
        task.description.toLowerCase().includes(search)),
  );
  if (sort !== "manual") {
    const sortValue = (task: TaskProjection): string | number => {
      switch (sort) {
        case "priority":
          return task.priority;
        case "effort":
          return task.effort;
        case "created":
          return task.createdAt;
        case "updated":
          return task.updatedAt;
        case "closed":
          return task.closedAt ?? "";
        case "queue":
          return task.queue ?? "";
        default:
          return task.due ?? "";
      }
    };
    // Undated, unqueued, and active tasks under the closed sort, stay last in either direction.
    const missing = (task: TaskProjection): boolean =>
      sort === "due"
        ? task.due === null
        : sort === "queue"
          ? task.queue === null
          : sort === "closed" && task.closedAt === null;
    matching.sort((left, right) => {
      if (missing(left) !== missing(right)) return missing(left) ? 1 : -1;
      const a = sortValue(left);
      const b = sortValue(right);
      if (a !== b) return (a < b ? -1 : 1) * (direction === "asc" ? 1 : -1);
      if ((sort === "due" || sort === "effort") && left.priority !== right.priority)
        return left.priority - right.priority;
      return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
    });
  }
  // Grouped by category, then milestone, each group in the order above; the sort is stable.
  if (args.milestones === true) matching.sort(compareMilestones);
  const page = matching.slice(offset, offset + limit);
  const pageIds = new Set(page.map((task) => task.id));
  const contextIds = new Set<string>();
  const includeContext = args.includeAncestors === true || args.includeDescendants === true;
  if (includeContext) {
    const byId = new Map(tasks.map((task) => [task.id, task]));
    for (const task of page) {
      let parentId = task.parentId;
      while (parentId !== null) {
        if (!pageIds.has(parentId)) contextIds.add(parentId);
        parentId = byId.get(parentId)!.parentId;
      }
    }
  }
  if (args.includeDescendants === true) {
    const treeIds = new Set([...pageIds, ...contextIds]);
    for (const task of ordered) {
      if (task.parentId !== null && treeIds.has(task.parentId)) treeIds.add(task.id);
    }
    for (const id of treeIds) {
      if (!pageIds.has(id)) contextIds.add(id);
    }
  }
  return {
    tasks: page,
    ...(includeContext ? { contextTasks: ordered.filter((task) => contextIds.has(task.id)) } : {}),
    total: matching.length,
    limit,
    offset,
    workspaceRevision: revision,
  };
}

const BATCHED_QUERIES = new Set(["task.get", "task.list", "category.list", "tag.list"]);

// Each command looks at every task file once, which on Windows costs about 80 µs per file, so a
// screen that needs several answers asks for them together.
function queryBatch(
  args: Record<string, unknown>,
  tasks: TaskProjection[],
  revision: number,
): Record<string, unknown> {
  assertArgs(args, ["queries"]);
  const { queries } = args;
  if (!Array.isArray(queries) || queries.length < 1 || queries.length > 8) invalidFilter("queries");
  return {
    results: queries.map((query: unknown) => {
      if (
        !isRecord(query) ||
        Object.keys(query).some((key) => key !== "command" && key !== "args") ||
        !BATCHED_QUERIES.has(query.command as string) ||
        (query.args !== undefined && !isRecord(query.args))
      )
        invalidFilter("queries");
      return executeQuery(
        query.command as string,
        (query.args as Record<string, unknown> | undefined) ?? {},
        tasks,
        revision,
      );
    }),
  };
}

export function executeQuery(
  command: string,
  args: Record<string, unknown>,
  tasks: TaskProjection[],
  revision: number,
): Record<string, unknown> {
  if (command === "query.batch") return queryBatch(args, tasks, revision);
  if (command === "task.list") return listTasks(tasks, args, revision);
  if (command === "task.completions") {
    assertArgs(args, []);
    return {
      completions: tasks.flatMap((task) =>
        task.status === "done" && task.closedAt !== null
          ? [{ id: task.id, closedAt: task.closedAt, category: task.category }]
          : [],
      ),
    };
  }
  if (command === "task.get") {
    assertArgs(args, ["id"]);
    if (typeof args.id !== "string" || !/^[A-Za-z0-9_-]+$/.test(args.id)) invalidFilter("id");
    const task = tasks.find((task) => task.id === args.id);
    if (!task) throw new CommandError("TASK_NOT_FOUND", "task was not found");
    return { task };
  }
  assertArgs(args, []);
  const usage = new Map<string, { taskCount: number; lastUpdatedAt: string }>();
  for (const task of tasks) {
    if (task.status === "canceled") continue;
    const slugs =
      command === "category.list" ? (task.category === null ? [] : [task.category]) : task.tags;
    for (const slug of slugs) {
      const entry = usage.get(slug);
      const active = task.status === "open" || task.status === "in_progress" ? 1 : 0;
      if (!entry) usage.set(slug, { taskCount: active, lastUpdatedAt: task.updatedAt });
      else {
        entry.taskCount += active;
        if (task.updatedAt > entry.lastUpdatedAt) entry.lastUpdatedAt = task.updatedAt;
      }
    }
  }
  const entries = [...usage]
    .sort(
      ([aSlug, a], [bSlug, b]) =>
        (a.lastUpdatedAt > b.lastUpdatedAt ? -1 : a.lastUpdatedAt < b.lastUpdatedAt ? 1 : 0) ||
        (aSlug < bSlug ? -1 : aSlug > bSlug ? 1 : 0),
    )
    .map(([slug, { taskCount }]) => ({ slug, taskCount }));
  return command === "category.list" ? { categories: entries } : { tags: entries };
}
