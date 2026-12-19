import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { CommandError } from "./errors.js";
import { applyUpdate, parseUpdate } from "./updateInputs.js";
import { parseShorthand, typedText } from "./shorthand.js";
import { buildCreatedTask, parseCreate } from "./createInputs.js";
import { projectTasks } from "./queries.js";
import type { QueryAuthority } from "./queryCache.js";
import { applyStatus } from "./taskStatus.js";
import { compareQueue, validateTask } from "./taskModel.js";

const corpus = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../../scripts/fixtures/workspace/cases.json", import.meta.url)),
    "utf8",
  ),
) as {
  taskTemplate: Record<string, unknown>;
  cases: {
    id: string;
    profile: string;
    given: { patch?: object };
    action: { command?: string; args: Record<string, unknown> };
    expect: { error?: string; fields?: Record<string, unknown> };
  }[];
};
for (const entry of corpus.cases.filter(
  (entry) => entry.profile === "inputs" && entry.action.command === "task.update",
)) {
  test(`update input vector ${entry.id} (not create-command conformance)`, () => {
    const task = validateTask({ ...corpus.taskTemplate, ...entry.given.patch }, "a");
    const execute = () =>
      applyUpdate(
        task,
        parseUpdate({ id: "a", expectedVersion: 1, ...entry.action.args }),
        "2026-10-01T00:00:00.000Z",
        [],
      );
    if (entry.expect.error) {
      assert.throws(
        execute,
        (error) => error instanceof CommandError && error.code === entry.expect.error,
      );
    } else {
      const result = execute();
      for (const [field, value] of Object.entries(entry.expect.fields ?? {}))
        assert.deepEqual(result.task[field as keyof typeof result.task], value);
    }
  });
}

function classified(text: string): { title: string; category: string | null; tags: string[] } {
  const { title, category, tags } = parseShorthand(text);
  return { title, category, tags };
}

test("shorthand evaluates escaped-marker boundaries on decoded characters", () => {
  assert.deepEqual(classified("See \\@#tag"), { title: "See @#tag", category: null, tags: [] });
  assert.deepEqual(classified("See \\#literal #Real"), {
    title: "See #literal",
    category: null,
    tags: ["real"],
  });
  assert.deepEqual(classified("Keep \\q \\\\ @Work"), {
    title: "Keep \\q \\",
    category: "work",
    tags: [],
  });
});

test("text.markers: joined category and tag names stay literal", () => {
  assert.deepEqual(classified("Keep #one@two @one-long#two @work #real"), {
    title: "Keep #one@two @one-long#two",
    category: "work",
    tags: ["real"],
  });
});

test("text.remove-span: a marker between two spaces leaves one; other spacing stays", () => {
  assert.equal(parseShorthand("Review @work now").title, "Review now");
  assert.equal(parseShorthand("Call #a #b  now").title, "Call  now");
  assert.equal(parseShorthand("Ask  @work, then go").title, "Ask  , then go");
  assert.equal(parseShorthand("@home Call #phone").title, "Call");
});

// 2026-10-22 is a Thursday.
const today = "2026-10-22";

test("text.due: due words resolve against today; anything else stays text", () => {
  const due = (word: string): string | null => parseShorthand(`Pay !${word}`, today).due;
  assert.equal(due("today"), "2026-10-22");
  assert.equal(due("tmr"), "2026-10-23");
  assert.equal(due("Tomorrow"), "2026-10-23");
  assert.equal(due("fri"), "2026-10-23");
  assert.equal(due("thursday"), "2026-10-29");
  assert.equal(due("3d"), "2026-10-25");
  assert.equal(due("2w"), "2026-11-05");
  assert.equal(parseShorthand("Pay !1m", "2026-01-31").due, "2026-02-28");
  assert.equal(due("1y"), "2027-10-22");
  assert.equal(parseShorthand("Pay !1y", "2028-02-29").due, "2029-02-28");
  assert.equal(due("oct31"), "2026-10-31");
  assert.equal(due("october22"), "2026-10-22");
  assert.equal(due("oct21"), "2027-10-21");
  assert.equal(due("2026-02-03"), "2026-02-03");
  for (const text of ["Done!", "Pay !soon", "Pay !feb30", "Pay \\!fri", "Pay `!fri`", "a!fri"])
    assert.deepEqual(parseShorthand(text, today).due, null, text);
  assert.equal(parseShorthand("Pay \\!fri", today).title, "Pay !fri");
  assert.equal(parseShorthand("Pay !fri rent", today).title, "Pay rent");
});

test("text.due-fixed: the stored text holds the date, not the relative word", () => {
  assert.equal(
    parseShorthand(" Pay !fri \\@home #bills ", today).text,
    "Pay !2026-10-23 \\@home #bills",
  );
  assert.equal(parseShorthand("`!x` Pay !tmr", today).text, "`!x` Pay !2026-10-23");
  assert.throws(
    () => parseUpdate({ id: "a", expectedVersion: 1, text: `${"a".repeat(995)} !1d` }),
    (error) => error instanceof CommandError && error.code === "INVALID_ARGUMENT",
  );
});

test("text.one-due: two different due dates are refused; the same one twice is fine", () => {
  assert.throws(
    () => parseShorthand("Pay !fri !mon", today),
    (error) => error instanceof CommandError && error.code === "INVALID_ARGUMENT",
  );
  assert.equal(parseShorthand("Pay !fri !2026-10-23", today).due, "2026-10-23");
});

const at = "2026-10-01T00:00:00.000Z";
function typed(text: string) {
  return applyUpdate(
    validateTask(corpus.taskTemplate, "a"),
    parseUpdate({ id: "a", expectedVersion: 1, text: `  ${text} ` }),
    at,
    [],
  ).task;
}

test("text.kept: shorthand input is stored trimmed next to what it produced; create with title stores null", () => {
  assert.deepEqual(pick(typed("Call #phone now @Home")), {
    title: "Call now",
    text: "Call #phone now @Home",
    category: "home",
    tags: ["phone"],
  });
  assert.equal(
    buildCreatedTask(parseCreate({ text: "Ship @work" }), { id: "b", at }, []).text,
    "Ship @work",
  );
  assert.equal(
    buildCreatedTask(parseCreate({ title: "Ship @work" }), { id: "b", at }, []).text,
    null,
  );
});

test("text.cleared: title, category or tag changes without text clear it; other changes keep it", () => {
  const task = typed("Call @home #phone");
  for (const args of [
    { title: "Call!" },
    { category: "work" },
    { category: null },
    { tags: [] },
    { due: "2026-11-01" },
  ]) {
    assert.equal(
      applyUpdate(task, parseUpdate({ id: "a", expectedVersion: 1, ...args }), at, []).task.text,
      null,
      JSON.stringify(args),
    );
  }
  for (const args of [
    { description: "More" },
    { priority: 0 },
    { category: "home" },
    { tags: ["phone"] },
    { title: "Call" },
    { due: null },
  ]) {
    assert.equal(
      applyUpdate(task, parseUpdate({ id: "a", expectedVersion: 1, ...args }), at, []).task.text,
      "Call @home #phone",
      JSON.stringify(args),
    );
  }
});

test("text.stale: results report text only while it still produces the title, category and tags", () => {
  const task = typed("Call @home");
  const authority = { versions: new Map([["a", 1]]) } as unknown as QueryAuthority;
  assert.equal(projectTasks([task], authority)[0].text, "Call @home");
  const handEdited = validateTask({ ...task, title: "Call mom" }, "a");
  assert.equal(projectTasks([handEdited], authority)[0].text, null);
  assert.equal(typedText({ ...task, category: "work" }), null);
});

function pick(task: {
  title: string;
  text: string | null;
  category: string | null;
  tags: string[];
}) {
  return { title: task.title, text: task.text, category: task.category, tags: task.tags };
}

test("data.optional-fields: effort is left out at normal and refused outside 1 to 5", () => {
  const created = (args: Record<string, unknown>) =>
    buildCreatedTask(parseCreate({ title: "Ship", ...args }), { id: "b", at }, []);
  assert.equal("effort" in created({}), false);
  assert.equal("effort" in created({ effort: 3 }), false);
  assert.equal(created({ effort: 5 }).effort, 5);
  const large = applyUpdate(
    validateTask(corpus.taskTemplate, "a"),
    parseUpdate({ id: "a", expectedVersion: 1, effort: 4 }),
    at,
    [],
  ).task;
  assert.equal(large.effort, 4);
  const normal = applyUpdate(
    large,
    parseUpdate({ id: "a", expectedVersion: 2, effort: 3 }),
    at,
    [],
  );
  assert.equal("effort" in normal.task, false);
  for (const effort of [0, 6, 2.5, "4", null])
    assert.throws(
      () => parseUpdate({ id: "a", expectedVersion: 1, effort }),
      (error) => error instanceof CommandError && error.code === "INVALID_ARGUMENT",
      String(effort),
    );
});

test("update.meta: namespaces replace one at a time, null removes one, the time stays", () => {
  const base = validateTask(corpus.taskTemplate, "a");
  const update = (task: typeof base, meta: unknown) =>
    applyUpdate(task, parseUpdate({ id: "a", expectedVersion: 1, meta }), at, []);
  const first = update(base, { factory: { tier: "grunt" }, other: { x: 1 } });
  assert.equal(first.changed, true);
  assert.equal(first.task.updatedAt, base.updatedAt);
  const second = update(first.task, { factory: { tier: "builder" }, other: null });
  assert.deepEqual(second.task.meta, { factory: { tier: "builder" } });
  assert.equal("meta" in update(second.task, { factory: null }).task, false);
  const retitled = applyUpdate(
    second.task,
    parseUpdate({ id: "a", expectedVersion: 2, title: "Renamed" }),
    at,
    [],
  ).task;
  assert.deepEqual(retitled.meta, { factory: { tier: "builder" } });
  assert.equal(retitled.updatedAt, at);
  const created = buildCreatedTask(
    parseCreate({ title: "Ship", meta: { factory: { gates: ["vp check"] }, gone: null } }),
    { id: "b", at },
    [],
  );
  assert.deepEqual(created.meta, { factory: { gates: ["vp check"] } });
  assert.equal(
    "meta" in buildCreatedTask(parseCreate({ title: "Ship" }), { id: "c", at }, []),
    false,
  );
  for (const meta of [
    null,
    [],
    { factory: 1 },
    { factory: [] },
    { Factory: {} },
    { factory: { text: "\ud800" } },
    { factory: { big: "x".repeat(65536) } },
  ])
    assert.throws(
      () => parseUpdate({ id: "a", expectedVersion: 1, meta }),
      (error) => error instanceof CommandError && error.code === "INVALID_ARGUMENT",
      JSON.stringify(meta),
    );
  assert.throws(
    () => validateTask({ ...corpus.taskTemplate, meta: { factory: 2 } }, "a"),
    (error) => error instanceof CommandError && error.code === "INVALID_CANONICAL",
  );
});

test("update.milestone: numbers count the category's milestones with work left, and finishing one moves the rest up", () => {
  const base = validateTask({ ...corpus.taskTemplate, category: "work" }, "a");
  const first = { ...base, id: "f", milestone: 4 };
  const second = { ...base, id: "s", milestone: 7 };
  const finished = validateTask(
    { ...base, id: "d", status: "done", closedAt: at, milestone: 9 },
    "d",
  );
  const elsewhere = { ...base, id: "e", category: "home", milestone: 1 };
  const tasks = [base, first, second, finished, elsewhere];
  const join = (milestone: unknown, task = base) =>
    applyUpdate(task, parseUpdate({ id: task.id, expectedVersion: 1, milestone }), at, tasks).task;
  assert.equal(join(2).milestone, 7);
  // A new milestone goes past the done one, so it never takes in a finished milestone's tasks.
  assert.equal(join(3).milestone, 10);
  assert.equal(join(2).updatedAt, base.updatedAt);
  assert.equal("milestone" in join(null, first), false);
  const moved = applyUpdate(
    first,
    parseUpdate({ id: "f", expectedVersion: 1, category: "home" }),
    at,
    tasks,
  ).task;
  assert.equal("milestone" in moved, false);
  for (const milestone of [0, 4, "1"])
    assert.throws(
      () => join(milestone),
      (error) => error instanceof CommandError && error.code === "INVALID_ARGUMENT",
      JSON.stringify(milestone),
    );
  assert.throws(
    () => join(1, finished),
    (error) => error instanceof CommandError && error.code === "INVALID_ARGUMENT",
  );

  const authority = {
    versions: new Map(tasks.map((task) => [task.id, 1])),
  } as unknown as QueryAuthority;
  const numbers = (list: typeof tasks) =>
    Object.fromEntries(projectTasks(list, authority).map((task) => [task.id, task.milestone]));
  assert.deepEqual(numbers(tasks), { a: null, f: 1, s: 2, d: null, e: 1 });
  const firstDone = validateTask({ ...first, status: "done", closedAt: at }, "f");
  assert.deepEqual(numbers([base, firstDone, second, finished, elsewhere]), {
    a: null,
    f: null,
    s: 1,
    d: null,
    e: 1,
  });
});

test("update.queue: placements land among the queued tasks, null takes the task out, the time stays", () => {
  const base = validateTask(corpus.taskTemplate, "a");
  const front = { ...base, id: "f", queue: "a0" };
  const back = { ...base, id: "b", queue: "a1" };
  const others = [front, back];
  const place = (queue: unknown) =>
    applyUpdate(base, parseUpdate({ id: "a", expectedVersion: 1, queue }), at, [base, ...others])
      .task;
  const line = (queue: unknown) =>
    [...others, place(queue)].sort(compareQueue).map((entry) => entry.id);
  assert.deepEqual(line({ first: true }), ["a", "f", "b"]);
  assert.deepEqual(line({ last: true }), ["f", "b", "a"]);
  assert.deepEqual(line({ afterId: "f" }), ["f", "a", "b"]);
  assert.deepEqual(line({ beforeId: "f" }), ["a", "f", "b"]);
  assert.equal(place({ last: true }).updatedAt, base.updatedAt);
  const queued = { ...base, queue: "a5" };
  const out = applyUpdate(
    queued,
    parseUpdate({ id: "a", expectedVersion: 1, queue: null }),
    at,
    [],
  );
  assert.equal("queue" in out.task, false);
  for (const queue of [{ afterId: "missing" }, "a0", { first: false }])
    assert.throws(
      () => place(queue),
      (error) => error instanceof CommandError && error.code === "INVALID_ARGUMENT",
      JSON.stringify(queue),
    );
  const done = validateTask({ ...base, status: "done", closedAt: at }, "a");
  assert.throws(
    () =>
      applyUpdate(
        done,
        parseUpdate({ id: "a", expectedVersion: 1, queue: { last: true } }),
        at,
        [],
      ),
    (error) => error instanceof CommandError && error.code === "INVALID_ARGUMENT",
  );
});

test("status.leaves-queue: completing or canceling takes a task out of the queue; reopening leaves it out", () => {
  const queued = validateTask({ ...corpus.taskTemplate, queue: "a0" }, "a");
  const done = applyStatus(queued, "task.complete", at).task;
  assert.equal("queue" in done, false);
  assert.equal("queue" in applyStatus(queued, "task.cancel", at).task, false);
  assert.equal("queue" in applyStatus(done, "task.reopen", at).task, false);
  assert.equal(applyStatus(queued, "task.pause", at).task.queue, "a0");
});
