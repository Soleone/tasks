import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { revealScrollbarsWhileScrolling } from "@/scrollbars";
import { addDays, localToday } from "@/backend/dueDate";
import { formatDueDate } from "@/backend/taskDates";
import { AppWorkspace } from "@/testing/appWorkspace";
import { fakeImageClipboard } from "@/testing/imageClipboard";
import { selectedMainWorkspace } from "@/platform/backendClient";
import { EditorError } from "@/platform/editorClient";
import {
  activeTitle,
  announcements,
  expectActive,
  focusedTitleField,
  expectListFocused,
  expectRows,
  row,
  selectedTitles,
  taskList,
} from "@/testing/taskList";

let workspace: AppWorkspace;
beforeEach(async () => {
  workspace = await AppWorkspace.start();
});
afterEach(async () => {
  await workspace.stop();
});

/** Seeds tasks oldest first, so the default newest-first list shows them reversed. */
async function seed(...titles: string[]): Promise<void> {
  for (const title of titles) await workspace.create(title);
}

describe("refresh", () => {
  test("home.refresh-keeps-focus: a task made active while a background reload is in flight stays active", async () => {
    await seed("C", "B", "A");
    const { user } = await workspace.render();
    await expectActive("A");
    await workspace.create("Elsewhere");
    const original = globalThis.fetch;
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reloads = 0;
    globalThis.fetch = async (...args) => {
      const body = typeof args[1]?.body === "string" ? JSON.parse(args[1].body) : null;
      if (body?.command === "query.batch") {
        reloads += 1;
        await held;
      }
      return original(...args);
    };
    try {
      // Coming back to the window finds the outside change and starts a reload that keeps the active task.
      act(() => document.dispatchEvent(new Event("visibilitychange")));
      await waitFor(() => expect(reloads).toBeGreaterThan(0));
      await user.keyboard("{ArrowDown}");
      await expectActive("B");
    } finally {
      release();
      globalThis.fetch = original;
    }
    await expectRows(["Elsewhere", "A", "B", "C"]);
    await expectActive("B");
    expect(selectedTitles()).toEqual(["B"]);
  });
});

describe("launch", () => {
  test("home.launch-focus: the list has focus and the first visible task is active", async () => {
    await seed("Older", "Newer");
    await workspace.render();
    await expectListFocused();
    await expectActive("Newer");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("home.launch-empty: the empty shell has focus and C opens capture", async () => {
    const { user } = await workspace.render();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("region", { name: "Saved tasks" })),
    );
    await user.keyboard("c");
    await focusedTitleField();
  });

  test("home.new-task-secondary: New task is never initial focus nor a Tab stop", async () => {
    await seed("Task");
    await workspace.render();
    const button = screen.getByRole("button", { name: "New task" });
    await expectListFocused();
    expect(button.tabIndex).toBe(-1);
  });
});

describe("shortcut scope", () => {
  test("home.same-key-closes: pressing the opening key again closes the surface", async () => {
    await seed("Open");
    const { user } = await workspace.render();
    await expectActive("Open");

    await user.keyboard("{Control>}k{/Control}");
    await screen.findByRole("dialog", { name: "Shortcuts and syntax" });
    await user.keyboard("{Control>}k{/Control}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Shortcuts and syntax" })).toBeNull(),
    );
    await expectListFocused();
  });
});

describe("focus", () => {
  test("home.single-tab-stop: Tab and Shift+Tab keep focus on the list", async () => {
    await seed("A", "B");
    const { user } = await workspace.render();
    await expectListFocused();
    await user.tab();
    expect(document.activeElement).toBe(taskList());
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(taskList());
  });

  test("home.aria: active, selected and expanded state are exposed on the listbox", async () => {
    const parent = await workspace.create("Parent");
    await workspace.create("Child", { parentId: parent.id });
    await workspace.render();
    await expectActive("Parent");
    expect(row("Parent").getAttribute("aria-selected")).toBe("true");
    const described = document.getElementById(row("Parent").getAttribute("aria-describedby") ?? "");
    expect(described?.textContent).toMatch(/collapsed/i);
  });
});

describe("moving around", () => {
  test("home.arrows: Up and Down move the active row and make it the only selection", async () => {
    await seed("C", "B", "A");
    const { user } = await workspace.render();
    await expectActive("A");
    await user.keyboard("{ArrowDown}");
    await expectActive("B");
    expect(selectedTitles()).toEqual(["B"]);
    await user.keyboard("{ArrowUp}");
    await expectActive("A");
    expect(selectedTitles()).toEqual(["A"]);
    // Repeats can arrive before React commits the preceding active-row change.
    act(() => {
      fireEvent.keyDown(taskList(), { key: "ArrowDown" });
      fireEvent.keyDown(taskList(), { key: "ArrowDown", repeat: true });
      fireEvent.keyDown(taskList(), { key: "ArrowUp" });
    });
    await expectActive("B");
    expect(selectedTitles()).toEqual(["B"]);
  });

  test("home.home-end: Home and End jump to the first and last visible task", async () => {
    await seed("C", "B", "A");
    const { user } = await workspace.render();
    await expectActive("A");
    await user.keyboard("{End}");
    await expectActive("C");
    expect(selectedTitles()).toEqual(["C"]);
    await user.keyboard("{Home}");
    await expectActive("A");
  });

  test("home.right-expand: Right expands a collapsed parent", async () => {
    const parent = await workspace.create("Parent");
    await workspace.create("Child", { parentId: parent.id });
    const { user } = await workspace.render();
    await expectRows(["Parent"]);
    await user.keyboard("{ArrowRight}");
    await expectRows(["Parent", "Child"]);
    await user.keyboard("{ArrowRight}");
    await expectRows(["Parent", "Child"]);
    expect(activeTitle()).toBe("Parent");
  });

  test("home.left: Left on a child activates its parent", async () => {
    const parent = await workspace.create("Parent");
    await workspace.create("Child", { parentId: parent.id });
    const { user } = await workspace.render();
    await user.keyboard("{ArrowRight}{ArrowDown}");
    await expectActive("Child");
    await user.keyboard("{ArrowLeft}");
    await expectActive("Parent");
    expect(selectedTitles()).toEqual(["Parent"]);
  });

  test("home.left-collapse: Left on an expanded parent collapses it", async () => {
    const parent = await workspace.create("Parent");
    await workspace.create("Child", { parentId: parent.id });
    const { user } = await workspace.render();
    await user.keyboard("{ArrowRight}");
    await expectRows(["Parent", "Child"]);
    await user.keyboard("{ArrowLeft}");
    await expectRows(["Parent"]);
  });

  test("home.right-category: Right on a childless task filters to its category", async () => {
    await workspace.create("Elsewhere");
    await workspace.create("Work item", { category: "work" });
    const { user } = await workspace.render();
    await expectActive("Work item");
    await user.keyboard("{ArrowRight}");
    await expectRows(["Work item"]);
    expect(selectedTitles()).toEqual(["Work item"]);
  });

  test("home.right-category: Right filters a parent before expanding its children", async () => {
    const parent = await workspace.create("Parent", { category: "work" });
    await workspace.create("Child", { parentId: parent.id });
    const { user } = await workspace.render();

    await user.keyboard("{ArrowRight}");
    // The collapsed list already shows only Parent; wait for the filtered result itself.
    await waitFor(() =>
      expect(taskList().getAttribute("aria-label")).toMatch(/ 1 matching tasks,/),
    );
    await expectRows(["Parent"]);
    expect(
      screen
        .getAllByRole("button", { name: "Clear category filter: work" })
        .some((button) => button.getAttribute("aria-pressed") === "true"),
    ).toBe(true);
    expect(selectedTitles()).toEqual(["Parent"]);

    await user.keyboard("{ArrowRight}");
    await expectRows(["Parent", "Child"]);
    expect(row("Child").getAttribute("data-context-child")).toBe("true");
  });

  test("home.right-expand: Right expands a parent shown only because a child matches, even with a category", async () => {
    const parent = await workspace.create("Parent", { category: "work" });
    await workspace.create("Child", { parentId: parent.id });
    const { user } = await workspace.render();
    await expectActive("Parent");
    await user.keyboard("p");
    await waitFor(async () => expect((await workspace.task(parent.id)).status).toBe("paused"));
    await waitFor(() => expect(row("Parent").hasAttribute("data-context-parent")).toBe(true));
    await user.keyboard("{ArrowLeft}");
    await expectRows(["Parent"]);
    await user.keyboard("{ArrowRight}");
    await expectRows(["Parent", "Child"]);
    expect(screen.queryByRole("button", { name: "Clear category filter: work" })).toBeNull();
  });

  test("home.left-clear-category: Left on a root task clears the category filter and keeps it active", async () => {
    await workspace.create("Elsewhere");
    await workspace.create("Work item", { category: "work" });
    const { user } = await workspace.render();
    await user.keyboard("{ArrowRight}");
    await expectRows(["Work item"]);
    await user.keyboard("{ArrowLeft}");
    await expectRows(["Work item", "Elsewhere"]);
    await expectActive("Work item");
  });

  test("home.open-editor: Enter replaces the active row with its editor, title focused", async () => {
    await seed("Edit me");
    const { user } = await workspace.render();
    await expectActive("Edit me");
    await user.keyboard("{Enter}");
    expect((await focusedTitleField()).value).toBe("Edit me ");
  });
});

describe("selection", () => {
  test("select.single: a task brought back by undo is the only selection, so Space acts on it", async () => {
    const below = await workspace.create("Below");
    const working = await workspace.create("Working");
    await workspace.create("Above");
    await workspace.change("task.start", working.id);
    const { user } = await workspace.render();
    await expectActive("Above");
    await user.keyboard("{ArrowDown}");
    await expectActive("Working");
    await user.keyboard(" ");
    await expectRows(["Above", "Below"]);
    expect(selectedTitles()).toEqual([activeTitle()]);
    await user.keyboard("{Control>}z{/Control}");
    await expectRows(["Above", "Working", "Below"]);
    await expectActive("Working");
    expect(selectedTitles()).toEqual(["Working"]);
    await user.keyboard(" ");
    await waitFor(async () => expect((await workspace.task(working.id)).status).toBe("done"));
    expect((await workspace.task(below.id)).status).toBe("open");
  });

  test("undo.latest: a status change confirmed after its row left the view is undone back to the active task", async () => {
    await workspace.create("Below");
    const working = await workspace.create("Working");
    await workspace.create("Above");
    await workspace.change("task.start", working.id);
    const { user } = await workspace.render();
    await user.keyboard("{ArrowDown}");
    await expectActive("Working");
    const original = globalThis.fetch;
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    globalThis.fetch = async (...args) => {
      const body = typeof args[1]?.body === "string" ? JSON.parse(args[1].body) : null;
      if (body?.command === "task.pause") await held;
      return original(...args);
    };
    try {
      await user.keyboard("p");
      await expectRows(["Above", "Below"]);
      expect(activeTitle()).not.toBe("Working");
    } finally {
      release();
      globalThis.fetch = original;
    }
    await waitFor(() => expect(announcements()).toMatch(/Working: Paused/));
    await user.keyboard("{Control>}z{/Control}");
    await expectRows(["Above", "Working", "Below"]);
    await expectActive("Working");
    expect(selectedTitles()).toEqual(["Working"]);
  });

  test("select.extend: Shift+Down extends the selection through siblings", async () => {
    await seed("C", "B", "A");
    const { user } = await workspace.render();
    await expectActive("A");
    await user.keyboard("{Shift>}{ArrowDown}{ArrowDown}{/Shift}");
    await waitFor(() => expect(selectedTitles()).toEqual(["A", "B", "C"]));
  });

  test("select.extend-edge: Shift+End extends the selection to the last sibling", async () => {
    await seed("C", "B", "A");
    const { user } = await workspace.render();
    await expectActive("A");
    await user.keyboard("{Shift>}{End}{/Shift}");
    await waitFor(() => expect(selectedTitles()).toEqual(["A", "B", "C"]));
  });

  test("select.pointer: Ctrl+click toggles one task and Shift+click selects a range", async () => {
    await seed("D", "C", "B", "A");
    const { user } = await workspace.render();
    await expectActive("A");
    await user.keyboard("{Control>}");
    await user.click(row("C"));
    await user.keyboard("{/Control}");
    await waitFor(() => expect(selectedTitles()).toEqual(["A", "C"]));
    await user.keyboard("{Shift>}");
    await user.click(row("D"));
    await user.keyboard("{/Shift}");
    // The range runs from the last clicked task.
    await waitFor(() => expect(selectedTitles()).toEqual(["C", "D"]));
    await expectActive("D");
  });

  test("select.includes-active: Ctrl+click on the active task hands the active row to the nearest selected sibling", async () => {
    await seed("D", "C", "B", "A");
    const { user } = await workspace.render();
    await expectActive("A");
    await user.keyboard("{Control>}");
    await user.click(row("C"));
    await user.click(row("D"));
    await waitFor(() => expect(selectedTitles()).toEqual(["A", "C", "D"]));
    await expectActive("D");
    await user.click(row("D"));
    await waitFor(() => expect(selectedTitles()).toEqual(["A", "C"]));
    await expectActive("C");
    await user.click(row("C"));
    await user.keyboard("{/Control}");
    await waitFor(() => expect(selectedTitles()).toEqual(["A"]));
    await expectActive("A");
  });

  test("select.escape: Escape with several selected narrows to the active task, not filters", async () => {
    await seed("C", "B", "A");
    const { user } = await workspace.render();
    await expectActive("A");
    await user.keyboard("{Shift>}{ArrowDown}{/Shift}");
    await waitFor(() => expect(selectedTitles()).toEqual(["A", "B"]));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(selectedTitles()).toEqual(["B"]));
    await expectActive("B");
  });
});

describe("reorder", () => {
  async function manualTitles(): Promise<string[]> {
    const { tasks } = await workspace.command<{ tasks: { title: string }[] }>("task.list", {
      sort: "manual",
    });
    return tasks.map((task) => task.title);
  }

  test("reorder.step: Ctrl+Down moves the selection one sibling slot and saves it", async () => {
    await seed("A", "B", "C");
    const { user } = await workspace.render();
    await user.keyboard("sm");
    const before = await manualTitles();
    await expectRows(before);
    await user.keyboard("{Control>}{ArrowDown}{/Control}");
    const expected = [before[1], before[0], before[2]];
    await waitFor(async () => expect(await manualTitles()).toEqual(expected));
    await expectRows(expected);
    await expectActive(before[0]);
    expect(selectedTitles()).toEqual([before[0]]);
    await expectListFocused();
  });

  test("reorder.step: repeated keys move immediately through slow saves and survive refresh", async () => {
    await seed("A", "B", "C", "D");
    const { user } = await workspace.render();
    await user.keyboard("sm");
    const before = await manualTitles();
    await expectRows(before);
    const original = globalThis.fetch;
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let writes = 0;
    globalThis.fetch = async (...args) => {
      const body = typeof args[1]?.body === "string" ? JSON.parse(args[1].body) : null;
      if (body?.command === "task.reorder" && ++writes === 1) await held;
      return original(...args);
    };
    try {
      // All three keydowns arrive before React commits or the first write answers.
      act(() => {
        fireEvent.keyDown(taskList(), { key: "ArrowDown", ctrlKey: true });
        fireEvent.keyDown(taskList(), { key: "ArrowDown", ctrlKey: true, repeat: true });
        fireEvent.keyDown(taskList(), { key: "ArrowUp", ctrlKey: true });
      });
      await expectRows([before[1], before[0], before[2], before[3]]);
      await expectActive(before[0]);
      await waitFor(() => expect(writes).toBe(1));
      expect(await manualTitles()).toEqual(before);
      // Refreshing an unchanged workspace must not erase the pending moves.
      act(() => window.dispatchEvent(new Event("focus")));
      await user.keyboard("{End}");
      await expectActive(before[3]);
      await expectRows([before[1], before[0], before[2], before[3]]);
    } finally {
      release();
      globalThis.fetch = original;
    }
    const expected = [before[1], before[0], before[2], before[3]];
    await waitFor(async () => expect(await manualTitles()).toEqual(expected));
    await waitFor(() => expect(announcements()).toMatch(/moved up/));
    await expectRows(expected);
    await expectActive(before[3]);
    expect(selectedTitles()).toEqual([before[3]]);
    // Every accepted step still has its own undo operation.
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(async () =>
      expect(await manualTitles()).toEqual([before[1], before[2], before[0], before[3]]),
    );
  });

  test("reorder.step: a refused save drops queued moves and restores confirmed order", async () => {
    await seed("A", "B", "C");
    const { user } = await workspace.render();
    await user.keyboard("sm");
    const before = await manualTitles();
    await expectRows(before);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reorder = vi
      .spyOn(selectedMainWorkspace()!, "reorder")
      .mockImplementationOnce(async () => {
        await held;
        throw new EditorError("STALE_TASK_VERSION", "changed elsewhere");
      });
    try {
      act(() => {
        fireEvent.keyDown(taskList(), { key: "ArrowDown", ctrlKey: true });
        fireEvent.keyDown(taskList(), { key: "ArrowDown", ctrlKey: true, repeat: true });
      });
      await expectRows([before[1], before[2], before[0]]);
      await waitFor(() => expect(reorder).toHaveBeenCalledTimes(1));
    } finally {
      release();
    }
    await waitFor(() => expect(announcements()).toMatch(/changed elsewhere/));
    await expectRows(before);
    expect(await manualTitles()).toEqual(before);
    expect(reorder).toHaveBeenCalledTimes(1);
    reorder.mockRestore();
    await user.keyboard("{Control>}{ArrowDown}{/Control}");
    await waitFor(async () =>
      expect(await manualTitles()).toEqual([before[1], before[0], before[2]]),
    );
  });

  test("reorder.edge: Ctrl+End moves the selection to the end of its scope", async () => {
    await seed("A", "B", "C");
    const { user } = await workspace.render();
    await user.keyboard("sm");
    const before = await manualTitles();
    await user.keyboard("{Shift>}{ArrowDown}{/Shift}");
    await waitFor(() => expect(selectedTitles()).toEqual(before.slice(0, 2)));
    await user.keyboard("{Control>}{End}{/Control}");
    const expected = [before[2], before[0], before[1]];
    await waitFor(async () => expect(await manualTitles()).toEqual(expected));
    await expectRows(expected);
    await expectActive(before[1]);
    expect(selectedTitles()).toEqual(before.slice(0, 2));
    await expectListFocused();
  });

  test("reorder.switch-sort: the first reorder in another sort switches to Manual", async () => {
    await seed("A", "B");
    const { user } = await workspace.render();
    await user.keyboard("{Control>}{ArrowDown}{/Control}");
    await waitFor(() =>
      expect(
        document.querySelector("[data-sort=task-sort-menu]")?.getAttribute("data-sort-field"),
      ).toBe("manual"),
    );
  });

  test("reorder.allowed-view: outside the default view nothing moves and the filter is named", async () => {
    await seed("A", "B");
    const { user } = await workspace.render();
    await user.keyboard("sm");
    const before = await manualTitles();
    await user.keyboard("fu{Control>}{ArrowDown}{/Control}");
    await waitFor(() => expect(announcements()).toMatch(/Clear the Unblocked filter/));
    expect(await manualTitles()).toEqual(before);
  });

  test("reorder.children-follow: a moved root keeps its expanded children before and after saving", async () => {
    const parent = await workspace.create("Parent");
    const child = await workspace.create("Child", { parentId: parent.id });
    await workspace.create("Other");
    const { user } = await workspace.render();
    await user.keyboard("sm{Home}");
    const parentFirst = activeTitle() === "Parent";
    if (!parentFirst) await user.keyboard("{ArrowDown}");
    await expectActive("Parent");
    await user.keyboard("{ArrowRight}");
    await expectRows(parentFirst ? ["Parent", "Child", "Other"] : ["Other", "Parent", "Child"]);
    const selected = selectedMainWorkspace()!;
    const original = selected.reorder.bind(selected);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reorder = vi.spyOn(selected, "reorder").mockImplementationOnce(async (...args) => {
      await held;
      return original(...args);
    });
    const expected = parentFirst ? ["Other", "Parent", "Child"] : ["Parent", "Child", "Other"];
    try {
      await user.keyboard(
        parentFirst ? "{Control>}{ArrowDown}{/Control}" : "{Control>}{ArrowUp}{/Control}",
      );
      await expectRows(expected);
      await expectActive("Parent");
      await waitFor(() => expect(reorder).toHaveBeenCalledTimes(1));
    } finally {
      release();
    }
    await waitFor(async () => expect(await manualTitles()).toEqual(expected));
    await expectRows(expected);
    expect((await workspace.task(child.id)).parentId).toBe(parent.id);
    reorder.mockRestore();
  });

  test("reorder.drag: dropping a dragged row below another saves it there without opening it", async () => {
    await seed("A", "B", "C");
    const { user } = await workspace.render();
    await user.keyboard("sm");
    const before = await manualTitles();
    await expectRows(before);
    // jsdom has no layout: each row, and the family around it, is 40px tall from y = 100.
    const layout = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Element) {
        const option = this.matches("[role=option]") ? this : this.querySelector("[role=option]");
        const top = option
          ? 100 + 40 * screen.getAllByRole("option").indexOf(option as HTMLElement)
          : 0;
        const height = option ? 40 : 1000;
        return DOMRect.fromRect({ x: 0, y: top, width: 600, height });
      });
    const pointer = { button: 0, pointerType: "mouse" };
    fireEvent.pointerDown(row(before[0]), { ...pointer, clientX: 10, clientY: 120 });
    fireEvent.pointerMove(window, { ...pointer, clientX: 10, clientY: 215 });
    expect(document.querySelector("[data-drag-lifted]")?.contains(row(before[0]))).toBe(true);
    fireEvent.pointerUp(window, pointer);
    fireEvent.click(row(before[0]));
    const expected = [before[1], before[2], before[0]];
    await waitFor(async () => expect(await manualTitles()).toEqual(expected));
    await expectRows(expected);
    await expectActive(before[0]);
    expect(screen.queryByRole("group", { name: /^Editing/ })).toBeNull();
    layout.mockRestore();
  });

  test("reorder.drag: dropping in another sort switches to Manual with the task beside its drop target", async () => {
    await seed("A", "B", "C");
    await workspace.render();
    await expectRows(["C", "B", "A"]);
    const layout = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Element) {
        const option = this.matches("[role=option]") ? this : this.querySelector("[role=option]");
        const top = option
          ? 100 + 40 * screen.getAllByRole("option").indexOf(option as HTMLElement)
          : 0;
        return DOMRect.fromRect({ x: 0, y: top, width: 600, height: option ? 40 : 1000 });
      });
    const pointer = { button: 0, pointerType: "mouse" };
    // Drop C (shown first, newest) below B.
    fireEvent.pointerDown(row("C"), { ...pointer, clientX: 10, clientY: 120 });
    fireEvent.pointerMove(window, { ...pointer, clientX: 10, clientY: 175 });
    fireEvent.pointerUp(window, pointer);
    layout.mockRestore();
    await waitFor(async () => {
      const titles = await manualTitles();
      expect(titles.indexOf("C")).toBe(titles.indexOf("B") + 1);
    });
    await waitFor(() => expect(announcements()).toContain("Switched to manual order."));
  });

  test("reorder.mouse: the Reorder button opens move controls, closed by default", async () => {
    await seed("A", "B");
    const { user } = await workspace.render();
    const toggle = screen.getByRole("button", { name: "Reorder" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await user.click(toggle);
    for (const name of ["Move up", "Move down", "Move to beginning", "Move to end"])
      await screen.findByRole("button", { name: new RegExp(name, "i") });
  });
});

describe("hierarchy in a filtered list", () => {
  test("home.context-ancestor: a non-matching ancestor shows as an uncounted context row, open on its matching child", async () => {
    const parent = await workspace.create("Parent", { priority: 4 });
    await workspace.create("Urgent child", { parentId: parent.id, priority: 0 });
    const { user } = await workspace.render();
    await user.keyboard("f0");
    await waitFor(() =>
      expect(document.querySelector("[data-filter-summary]")?.textContent).toMatch(/^1 /),
    );
    await expectRows(["Parent", "Urgent child"]);
    await user.keyboard("{Home}{ArrowLeft}");
    await expectRows(["Parent"]);
    await user.keyboard("{ArrowRight}");
    await expectRows(["Parent", "Urgent child"]);
  });

  test("home.context-children: paused children stay discoverable after resuming their parent and reopening", async () => {
    const parent = await workspace.create("Parent");
    const child = await workspace.create("Child", { parentId: parent.id });
    const { user, view } = await workspace.render();
    await expectActive("Parent");
    await user.keyboard("{ArrowRight}p");
    await waitFor(async () => expect((await workspace.task(parent.id)).status).toBe("paused"));
    await expectRows(["Parent", "Child"]);
    await waitFor(() => expect(row("Parent").hasAttribute("data-context-parent")).toBe(true));
    await user.keyboard("{ArrowDown}p");
    await waitFor(async () => expect((await workspace.task(child.id)).status).toBe("paused"));
    await expectRows([]);
    await user.keyboard("fs");
    await expectRows(["Parent", "Child"]);
    await user.keyboard("{Home}p");
    await waitFor(async () => expect((await workspace.task(parent.id)).status).toBe("in_progress"));
    await expectRows(["Parent", "Child"]);
    await user.keyboard("fs");
    await expectRows(["Parent", "Child"]);
    await waitFor(() => expect(row("Child").hasAttribute("data-context-child")).toBe(true));
    expect(row("Child").textContent).toContain("Shown with parent, outside current results.");
    expect(document.querySelector("[data-filter-summary]")?.textContent).toMatch(/^1 active task$/);
    expect((await workspace.task(child.id)).status).toBe("paused");

    view.unmount();
    const reopened = await workspace.render();
    await expectRows(["Parent"]);
    expect(row("Parent").querySelector('[aria-label="Expand children"]')).not.toBeNull();
    await reopened.user.keyboard("{ArrowRight}");
    await expectRows(["Parent", "Child"]);
    expect(row("Child").hasAttribute("data-context-child")).toBe(true);
  });

  test("home.context-children: context children can resume and undo individually but cannot join bulk selection", async () => {
    const parent = await workspace.create("Parent");
    const child = await workspace.create("Child", { parentId: parent.id });
    await workspace.change("task.pause", child.id);
    const { user } = await workspace.render();
    await user.keyboard("{ArrowRight}{ArrowDown}");
    await expectActive("Child");
    expect(selectedTitles()).toEqual([]);
    await user.keyboard("p");
    await waitFor(async () => expect((await workspace.task(child.id)).status).toBe("in_progress"));
    await waitFor(() => expect(row("Child").hasAttribute("data-context-child")).toBe(false));
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(async () => expect((await workspace.task(child.id)).status).toBe("paused"));
    await waitFor(() => expect(row("Child").hasAttribute("data-context-child")).toBe(true));
    await expectRows(["Parent", "Child"]);
    await user.keyboard("{Home}{Shift>}{ArrowDown}{/Shift}");
    expect(selectedTitles()).toEqual(["Parent"]);
    expect((await workspace.task(parent.id)).status).toBe("open");
  });

  test("home.auto-load: the next page loads near the end of the list, never double-counts, and reloads keep it", async () => {
    const parent = await workspace.create("Parent");
    await workspace.createMany(205, (index) => ({
      title: `Child ${index}`,
      parentId: parent.id,
    }));
    const { user } = await workspace.render();
    await expectActive("Parent");
    await user.keyboard("{ArrowRight}0");
    await waitFor(async () => expect((await workspace.task(parent.id)).priority).toBe(0));
    expect(document.querySelector("[data-filter-summary]")?.textContent).toBe("206 active tasks");
    await user.keyboard("{End}");
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(206));
    expect(row("Child 0").hasAttribute("data-context-child")).toBe(false);
    await workspace.create("Late");
    fireEvent(window, new Event("focus"));
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(207), {
      timeout: 5000,
    });
    expect(document.querySelector("[data-filter-summary]")?.textContent).toBe("207 active tasks");
  }, 30_000);

  test("home.filtered-empty: filters that match nothing show a shell with Clear filters", async () => {
    await seed("A");
    const { user } = await workspace.render();
    await user.keyboard("f0");
    await screen.findByText("No tasks match the current filters");
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await expectRows(["A"]);
  });
});

describe("details", () => {
  // The row's hover peek repeats a hidden description's first line; these look for the shown one.
  const SHOWN = { ignore: "[data-task-description-peek]" };

  test("details.toggle-all: Shift+V shows every task's details; Escape never clears it", async () => {
    await workspace.create("A", { description: "Notes A" });
    await workspace.create("B", { description: "Notes B" });
    const { user } = await workspace.render();
    expect(screen.queryByText("Notes A", SHOWN)).toBeNull();
    await user.keyboard("{Shift>}v{/Shift}");
    await screen.findByText("Notes A", SHOWN);
    await screen.findByText("Notes B", SHOWN);
    await user.keyboard("{Escape}");
    expect(screen.queryByText("Notes A", SHOWN)).not.toBeNull();
  });

  test("details.toggle-active: V flips the active task alone and Shift+V resets it", async () => {
    await workspace.create("A", { description: "Notes A" });
    await workspace.create("B", { description: "Notes B" });
    const { user } = await workspace.render();
    await expectActive("B");
    await user.keyboard("v");
    await screen.findByText("Notes B", SHOWN);
    expect(screen.queryByText("Notes A", SHOWN)).toBeNull();
    await user.keyboard("{Shift>}v{/Shift}");
    await screen.findByText("Notes A", SHOWN);
    await user.keyboard("v");
    await waitFor(() => expect(screen.queryByText("Notes B", SHOWN)).toBeNull());
    expect(screen.queryByText("Notes A", SHOWN)).not.toBeNull();
    await user.keyboard("{Shift>}v{/Shift}");
    await waitFor(() => expect(screen.queryByText("Notes A", SHOWN)).toBeNull());
    expect(screen.queryByText("Notes B", SHOWN)).toBeNull();
  });

  test("details.links: a web address in shown notes opens without selecting the row, and its sentence's punctuation stays outside", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await workspace.create("Other");
    await workspace.create("A", {
      description: "See (https://example.com/pr/1?a=b). Then [the docs](https://example.com/docs)",
    });
    const { user } = await workspace.render();
    await user.keyboard("{Shift>}v{/Shift}{ArrowDown}");
    await expectActive("Other");
    const link = await screen.findByRole("link", { name: "https://example.com/pr/1?a=b" });
    expect(link.closest("[data-task-description]")?.textContent).toBe(
      "See (https://example.com/pr/1?a=b). Then the docs",
    );
    expect(screen.getByRole<HTMLAnchorElement>("link", { name: "the docs" }).href).toBe(
      "https://example.com/docs",
    );
    expect(link.tabIndex).toBe(-1);
    await user.click(link);
    expect(open).toHaveBeenCalledWith("https://example.com/pr/1?a=b", "_blank", expect.any(String));
    await expectActive("Other");
    open.mockRestore();
  });

  test("details.marker: a hidden description is marked after the title, with its first line as a peek", async () => {
    await workspace.create("Notes", { description: "- [ ] First line\nSecond line" });
    await workspace.create("Bare");
    const { user } = await workspace.render();
    expect(row("Notes").querySelector("[data-task-has-description]")).not.toBeNull();
    expect(row("Notes").querySelector("[data-task-description-peek]")?.textContent).toBe(
      "First line",
    );
    expect(row("Bare").querySelector("[data-task-has-description]")).toBeNull();
    await user.keyboard("{Shift>}v{/Shift}");
    await waitFor(() =>
      expect(row("Notes").querySelector("[data-task-description]")).not.toBeNull(),
    );
    expect(row("Notes").querySelector("[data-task-has-description]")).toBeNull();
    expect(row("Notes").querySelector("[data-task-description-peek]")).toBeNull();
  });

  test("details.image-marker: a task with images is marked after the title while details are hidden", async () => {
    await workspace.create("Pictured", { attachments: [await workspace.storeImage(1)] });
    await workspace.create("Bare");
    const { user } = await workspace.render();
    expect(row("Pictured").querySelector("[data-task-has-images]")).not.toBeNull();
    expect(row("Bare").querySelector("[data-task-has-images]")).toBeNull();
    await user.keyboard("{Shift>}v{/Shift}");
    await waitFor(() => expect(row("Pictured").querySelector("[data-task-images]")).not.toBeNull());
    expect(row("Pictured").querySelector("[data-task-has-images]")).toBeNull();
  });

  test("details.markdown: shown notes format list and checklist items, bold and italic, and leave marks inside words", async () => {
    await workspace.create("A", {
      description:
        "**Bold** and *star* and _under_\n- one **two**\n* three\n- [x] done\n- [ ] open\nsnake_case_name 2*3*4",
    });
    const { user } = await workspace.render();
    await user.keyboard("{Shift>}v{/Shift}");
    const notes = await waitFor(() => {
      const found = row("A").querySelector("[data-task-description]");
      if (!found) throw new Error("no description");
      return found;
    });
    expect([...notes.querySelectorAll("strong")].map((node) => node.textContent)).toEqual([
      "Bold",
      "two",
    ]);
    expect([...notes.querySelectorAll("em")].map((node) => node.textContent)).toEqual([
      "star",
      "under",
    ]);
    // List markers keep their typed width with invisible characters, which no one sees.
    const shown = notes.cloneNode(true) as Element;
    for (const hidden of shown.querySelectorAll(".invisible")) hidden.remove();
    expect(shown.textContent).toBe(
      "Bold and star and under\n one two three done opensnake_case_name 2*3*4",
    );
    expect(screen.getByRole("checkbox", { name: "done", checked: true })).not.toBeNull();
    expect(screen.getByRole("checkbox", { name: "open", checked: false })).not.toBeNull();
  });

  test("details.checklist: clicking a checklist box in Details ticks it and saves", async () => {
    const task = await workspace.create("A", { description: "Steps\r\n- [ ] open\n- [x] done" });
    const { user } = await workspace.render();
    await user.keyboard("{Shift>}v{/Shift}");
    const open = await screen.findByRole("checkbox", { name: "open" });
    const selected = row("A").getAttribute("aria-selected");
    await user.click(open);
    await waitFor(async () =>
      expect((await workspace.task(task.id)).description).toBe("Steps\r\n- [x] open\n- [x] done"),
    );
    expect(row("A").getAttribute("aria-selected")).toBe(selected);
    await user.click(screen.getByRole("checkbox", { name: "done" }));
    await waitFor(async () =>
      expect((await workspace.task(task.id)).description).toBe("Steps\r\n- [x] open\n- [ ] done"),
    );
  });

  test("details.open-link: O opens the active task's first link, and says when there is none", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await workspace.create("Plain");
    await workspace.create("A", {
      description: "https://example.com/one and https://example.com/two",
    });
    const { user } = await workspace.render();
    await expectActive("A");
    await user.keyboard("o");
    expect(open).toHaveBeenCalledWith("https://example.com/one", "_blank", expect.any(String));
    await user.keyboard("{ArrowDown}o");
    await screen.findByText("This task has no link");
    expect(open).toHaveBeenCalledTimes(1);
    open.mockRestore();
  });

  test("details.toggle-active: the task menu shows or hides that task's details", async () => {
    await workspace.create("A", { description: "Notes A" });
    const { user } = await workspace.render();
    fireEvent.contextMenu(row("A"), { clientX: 30, clientY: 60 });
    await user.click(await screen.findByRole("menuitem", { name: "Show details" }));
    await screen.findByText("Notes A");
  });

  test("details.mixed-marker: the Details button shows a dot while some tasks differ", async () => {
    await workspace.create("A", { description: "Notes A" });
    const { user } = await workspace.render();
    const button = () => document.querySelector("[data-view=task-details]");
    expect(button()?.querySelector("[data-toolbar-toggle-mixed]")).toBeNull();
    await user.keyboard("v");
    await waitFor(() =>
      expect(button()?.querySelector("[data-toolbar-toggle-mixed]")).not.toBeNull(),
    );
    await user.keyboard("v");
    await waitFor(() => expect(button()?.querySelector("[data-toolbar-toggle-mixed]")).toBeNull());
  });

  test("details.keep-active-visible: toggling details scrolls the active task into view", async () => {
    await workspace.create("Task", { description: "Some notes" });
    const { user } = await workspace.render();
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
    await user.keyboard("v");
    await waitFor(() => expect(scroll.mock.contexts).toContain(row("Task")));
    scroll.mockRestore();
  });

  test("details.blocked-by: Blocked by stays visible with Details off", async () => {
    const blocker = await workspace.create("Blocker");
    const task = await workspace.create("Task");
    await workspace.change("task.dependency.add", task.id, { dependsOnId: blocker.id });
    await workspace.render();
    await waitFor(() => expect(row("Task").textContent).toMatch(/Blocked by.*Blocker/));
  });

  test("details.layout: Details puts the description under the title, then the footer on the blocker's line", async () => {
    const blocker = await workspace.create("Blocker");
    const task = await workspace.create("Task", { category: "work", description: "First\nSecond" });
    await workspace.change("task.dependency.add", task.id, { dependsOnId: blocker.id });
    const { user } = await workspace.render();
    await user.keyboard("{Shift>}v{/Shift}");
    const description = await waitFor(() => {
      const found = row("Task").querySelector("[data-task-description]");
      expect(found).not.toBeNull();
      return found!;
    });
    expect(description.textContent).toBe("First\nSecond");
    const blocked = row("Task").querySelector("[data-task-blocker]")!;
    expect(blocked.textContent).toMatch(/Blocked by.*Blocker/);
    expect(blocked.parentElement?.querySelector("[data-task-created]")).not.toBeNull();
    const order = [row("Task").querySelector("[data-slot=item-title]")!, description, blocked];
    for (const [earlier, later] of [order.slice(0, 2), order.slice(1)]) {
      expect(
        earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  test("details.footer: with Details on, each due date shows once and Created shows", async () => {
    const today = localToday();
    const later = addDays(today, 7);
    await workspace.create("Soon", { due: addDays(today, 1) });
    await workspace.create("Later", { due: later });
    const { user } = await workspace.render();
    await user.keyboard("{Shift>}v{/Shift}");
    await waitFor(() => expect(row("Later").querySelector("[data-task-created]")).not.toBeNull());
    const markers = (title: string): (string | null)[] =>
      [...row(title).querySelectorAll("[data-task-due]")].map((marker) => marker.textContent);
    expect(markers("Soon")).toEqual(["Due tomorrow"]);
    expect(markers("Later")).toEqual([`Due ${formatDueDate(later, today)}`]);
  });

  test("home.row-layout: tags follow the title; the row ends with date, arrow and category", async () => {
    const parent = await workspace.create("Parent", {
      category: "work",
      tags: ["urgent"],
      due: addDays(localToday(), 1),
    });
    await workspace.create("Child", { parentId: parent.id });
    await workspace.create("Bare");
    const { user } = await workspace.render();
    const title = await waitFor(() => row("Parent").querySelector("[data-slot=item-title]")!);
    expect(title.parentElement?.textContent).toBe("Parent #urgent");
    const end = [
      row("Parent").querySelector("[data-task-due]")!,
      row("Parent").querySelector('[aria-label="Expand children"]')!,
      row("Parent").querySelector("[data-task-category]")!,
    ];
    for (const [earlier, later] of [end.slice(0, 2), end.slice(1)]) {
      expect(
        earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    expect(row("Bare").textContent).toContain("No category");
    await user.click(end[2]);
    await waitFor(() => expect(row("Parent").querySelector("[data-task-category]")).toBeNull());
    expect(row("Parent").textContent).not.toContain("No category");
  });

  test("home.tag-click: clicking a tag filters by it instead of editing", async () => {
    await workspace.create("Pack", { tags: ["trip", "urgent"] });
    await workspace.create("Book flights", { tags: ["trip"] });
    await workspace.create("Pay rent", { tags: ["urgent"] });
    const { user } = await workspace.render();
    await user.click(await waitFor(() => row("Pack").querySelector("[data-task-tag=urgent]")!));
    await waitFor(() => expect(screen.queryByText("Book flights")).toBeNull());
    expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
    await user.click(row("Pack").querySelector("[data-task-tag=trip]")!);
    await waitFor(() => expect(screen.queryByText("Pay rent")).toBeNull());
    await user.click(row("Pack").querySelector("[data-slot=item-title]")!);
    expect((await screen.findByRole<HTMLInputElement>("textbox", { name: "Title" })).value).toBe(
      "Pack ",
    );
  });

  test("home.due-soon: rows mark due dates within the week or past", async () => {
    const today = localToday();
    await workspace.create("Late", { due: addDays(today, -2) });
    await workspace.create("Today", { due: today });
    await workspace.create("Soon", { due: addDays(today, 3) });
    await workspace.create("Later", { due: addDays(today, 7) });
    await workspace.render();
    const marker = (title: string): string | null =>
      row(title).querySelector("[data-slot=item-actions] [data-task-due]")?.textContent ?? null;
    await waitFor(() => expect(marker("Late")).toBe("Due 2d late"));
    expect(marker("Today")).toBe("Due today");
    expect(marker("Soon")).toBe(`Due ${formatDueDate(addDays(today, 3), today).slice(0, 3)}`);
    expect(marker("Later")).toBeNull();
  });

  test("attach.badge: with Details on, the footer counts the task's images; clicking copies the newest", async () => {
    await workspace.create("Task", {
      attachments: [await workspace.storeImage(1), await workspace.storeImage(2)],
    });
    const { user } = await workspace.render();
    const copied = fakeImageClipboard();
    expect(row("Task").querySelector("[data-task-images]")).toBeNull();
    await user.keyboard("v");
    await waitFor(() =>
      expect(row("Task").querySelector("[data-task-images]")?.textContent).toBe("2 images"),
    );
    await user.click(row("Task").querySelector("[data-task-images]")!);
    await screen.findByText("Image copied to clipboard");
    expect((await copied())?.at(-1)).toBe(2);
  });

  test("details.relative-dates: today's dates read today", async () => {
    await workspace.create("Task");
    const { user } = await workspace.render();
    await user.keyboard("v");
    await waitFor(() =>
      expect(row("Task").querySelector("[data-task-created]")?.textContent).toMatch(/today/),
    );
  });
});

describe("scrolling", () => {
  test("home.quiet-scrollbar: a scrolling element is marked until it rests", () => {
    vi.useFakeTimers();
    const stop = revealScrollbarsWhileScrolling();
    const panel = document.createElement("div");
    document.body.append(panel);
    try {
      fireEvent.scroll(panel);
      expect(panel.hasAttribute("data-scrolling")).toBe(true);
      vi.advanceTimersByTime(500);
      fireEvent.scroll(panel);
      vi.advanceTimersByTime(500);
      expect(panel.hasAttribute("data-scrolling")).toBe(true);
      vi.advanceTimersByTime(500);
      expect(panel.hasAttribute("data-scrolling")).toBe(false);
    } finally {
      stop();
      panel.remove();
      vi.useRealTimers();
    }
  });
});
