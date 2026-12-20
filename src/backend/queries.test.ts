import assert from "node:assert/strict";
import test from "node:test";
import { CommandError } from "./errors.js";
import { executeQuery, type TaskProjection } from "./queries.js";
import type { TaskStatus } from "./taskModel.js";

function task(id: string, status: TaskStatus, closedAt: string | null): TaskProjection {
  return {
    id,
    title: id,
    text: null,
    description: "",
    status,
    priority: 2,
    category: null,
    tags: [],
    parentId: null,
    dependencyIds: [],
    attachments: [],
    due: null,
    effort: 3,
    meta: {},
    queue: null,
    milestone: null,
    milestoneRank: null,
    milestoneProgress: null,
    orderKey: `a${id}`,
    createdAt: "2026-10-20T08:00:00.000Z",
    updatedAt: "2026-10-20T08:00:00.000Z",
    closedAt,
    version: 1,
    blockedByIds: [],
  };
}

const tasks = [
  task("1", "done", "2026-10-20T11:59:59.999Z"),
  task("2", "done", "2026-10-20T12:00:00.000Z"),
  task("3", "canceled", "2026-10-21T09:00:00.000Z"),
  task("4", "open", null),
];

function ids(args: Record<string, unknown>): string[] {
  const result = executeQuery("task.list", args, tasks, 1) as { tasks: TaskProjection[] };
  return result.tasks.map((entry) => entry.id).sort();
}

test("list.closed-since: closed tasks at or after the time match; active tasks never do", () => {
  assert.deepEqual(ids({ closedSince: "2026-10-20T12:00:00.000Z" }), ["2", "3"]);
  assert.deepEqual(ids({ closedSince: "2026-10-20T12:00:00.000Z", status: "done" }), ["2"]);
  for (const closedSince of ["2026-10-20", "2026-10-20T12:00:00Z", 0, null]) {
    assert.throws(
      () => ids({ closedSince }),
      (error: unknown) => error instanceof CommandError && error.code === "INVALID_ARGUMENT",
    );
  }
});

test("list.closed-before: closed tasks before the time match; active tasks never do", () => {
  assert.deepEqual(ids({ closedBefore: "2026-10-20T12:00:00.000Z" }), ["1"]);
  assert.deepEqual(
    ids({ closedSince: "2026-10-20T12:00:00.000Z", closedBefore: "2026-10-21T09:00:00.000Z" }),
    ["2"],
  );
  assert.throws(
    () => ids({ closedBefore: "2026-10-20" }),
    (error: unknown) => error instanceof CommandError && error.code === "INVALID_ARGUMENT",
  );
});

test("list.filters: excludeCategories keeps tasks outside those categories, uncategorized too", () => {
  const sorted = [
    { ...task("w", "open", null), category: "work" },
    { ...task("l", "open", null), category: "life" },
    task("n", "open", null),
  ];
  const listed = executeQuery("task.list", { excludeCategories: ["work"] }, sorted, 1) as {
    tasks: TaskProjection[];
  };
  assert.deepEqual(listed.tasks.map((entry) => entry.id).sort(), ["l", "n"]);
  assert.throws(
    () => executeQuery("task.list", { excludeCategories: "work" }, sorted, 1),
    CommandError,
  );
});

test("list.due-before: tasks due earlier than the date match; undated tasks never do", () => {
  const dated = [
    { ...task("late", "open", null), due: "2026-10-19" },
    { ...task("today", "open", null), due: "2026-10-20" },
    { ...task("undated", "open", null) },
  ];
  const ids = (args: Record<string, unknown>): string[] =>
    (executeQuery("task.list", args, dated, 1) as { tasks: TaskProjection[] }).tasks.map(
      (entry) => entry.id,
    );
  assert.deepEqual(ids({ dueBefore: "2026-10-20" }), ["late"]);
  for (const dueBefore of ["2026-10-20T00:00:00.000Z", "2026-02-30", 0, null]) {
    assert.throws(
      () => ids({ dueBefore }),
      (error: unknown) => error instanceof CommandError && error.code === "INVALID_ARGUMENT",
    );
  }
});

test("list.sort-due: soonest first, same day by priority, undated last either way", () => {
  const dated = [
    { ...task("late", "open", null), due: "2026-11-02" },
    { ...task("undated", "open", null) },
    { ...task("soon-p3", "open", null), due: "2026-10-23", priority: 3 as const },
    { ...task("soon-p1", "open", null), due: "2026-10-23", priority: 1 as const },
  ];
  const order = (args: Record<string, unknown>): string[] =>
    (
      executeQuery("task.list", { sort: "due", ...args }, dated, 1) as { tasks: TaskProjection[] }
    ).tasks.map((entry) => entry.id);
  assert.deepEqual(order({}), ["soon-p1", "soon-p3", "late", "undated"]);
  assert.deepEqual(order({ direction: "desc" }), ["late", "soon-p1", "soon-p3", "undated"]);
});

test("list.sort-closed: newest close first, never-closed tasks last either way", () => {
  const order = (args: Record<string, unknown>): string[] =>
    (
      executeQuery("task.list", { sort: "closed", ...args }, tasks, 1) as {
        tasks: TaskProjection[];
      }
    ).tasks.map((entry) => entry.id);
  assert.deepEqual(order({}), ["3", "2", "1", "4"]);
  assert.deepEqual(order({ direction: "asc" }), ["1", "2", "3", "4"]);
});

test("list.sort-effort: largest first, the same effort by priority", () => {
  const sized = [
    { ...task("normal", "open", null) },
    { ...task("huge-p3", "open", null), effort: 5 as const, priority: 3 as const },
    { ...task("tiny", "open", null), effort: 1 as const },
    { ...task("huge-p1", "open", null), effort: 5 as const, priority: 1 as const },
  ];
  const order = (args: Record<string, unknown>): string[] =>
    (
      executeQuery("task.list", { sort: "effort", ...args }, sized, 1) as {
        tasks: TaskProjection[];
      }
    ).tasks.map((entry) => entry.id);
  assert.deepEqual(order({}), ["huge-p1", "huge-p3", "normal", "tiny"]);
  assert.deepEqual(order({ direction: "asc" }), ["tiny", "normal", "huge-p1", "huge-p3"]);
});

test("list.queue: queued matches the queue, and the queue sort puts the front first", () => {
  const lined = [
    { ...task("second", "open", null), queue: "a1" },
    task("none", "open", null),
    { ...task("first", "open", null), queue: "a0" },
  ];
  const order = (args: Record<string, unknown>): string[] =>
    (executeQuery("task.list", args, lined, 1) as { tasks: TaskProjection[] }).tasks.map(
      (entry) => entry.id,
    );
  assert.deepEqual(order({ queued: true, sort: "queue" }), ["first", "second"]);
  assert.deepEqual(order({ sort: "queue", direction: "desc" }), ["second", "first", "none"]);
});

test("list.ids: only the named tasks match; unknown ids match nothing", () => {
  assert.deepEqual(ids({ ids: ["2", "4", "missing"] }), ["2", "4"]);
  assert.deepEqual(ids({ ids: [] }), []);
  for (const bad of ["2", [2], null]) {
    assert.throws(
      () => ids({ ids: bad }),
      (error: unknown) => error instanceof CommandError && error.code === "INVALID_ARGUMENT",
    );
  }
});
