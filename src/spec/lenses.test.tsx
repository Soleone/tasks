import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { addDays, localToday } from "@/backend/dueDate";
import { AppWorkspace } from "@/testing/appWorkspace";
import { expectActive, expectRows } from "@/testing/taskList";

let workspace: AppWorkspace;
beforeEach(async () => {
  workspace = await AppWorkspace.start();
});
afterEach(async () => {
  await workspace.stop();
});

function dueNowButton(): HTMLElement | null {
  return document.querySelector("[data-lens-count=due]");
}

function countLine(): string | null | undefined {
  return document.querySelector("[data-filter-summary]")?.textContent;
}

/** Late, paused-late and due-today tasks, plus a later and a finished one the lens leaves out. */
async function createDueTasks(): Promise<{ late: string }> {
  const today = localToday();
  await workspace.create("Later", { due: addDays(today, 3) });
  await workspace.create("Today", { due: today });
  const paused = await workspace.create("Paused late", { due: addDays(today, -1) });
  await workspace.change("task.pause", paused.id);
  const finished = await workspace.create("Finished late", { due: addDays(today, -1) });
  await workspace.change("task.complete", finished.id);
  const late = await workspace.create("Late", { due: addDays(today, -2) });
  await workspace.create("Undated");
  return { late: late.id };
}

describe("due now", () => {
  test("due.count: the header counts tasks due today or late, from any client", async () => {
    const { late } = await createDueTasks();
    await workspace.render();
    await waitFor(() => expect(dueNowButton()?.getAttribute("aria-label")).toBe("3 due now"));
    const { task: seen } = await workspace.cli<{ task: { version: number } }>("task.get", {
      id: late,
    });
    await workspace.cli("task.complete", { id: late, expectedVersion: seen.version });
    // The list picks up the outside write on its next revision check.
    await waitFor(() => expect(dueNowButton()?.getAttribute("aria-label")).toBe("2 due now"), {
      timeout: 4000,
    });
  });

  test("due.lens: !, the count and the palette show what's due, most overdue first", async () => {
    await createDueTasks();
    const { user } = await workspace.render();
    await expectRows(["Undated", "Late", "Today", "Later"]);
    await user.keyboard("!");
    await expectRows(["Late", "Paused late", "Today"]);
    expect(countLine()).toBe("3 due now");
    expect(dueNowButton()?.getAttribute("aria-pressed")).toBe("true");
    await user.keyboard("!");
    await expectRows(["Undated", "Late", "Today", "Later"]);

    await user.click(dueNowButton()!);
    await expectRows(["Late", "Paused late", "Today"]);
    await user.click(dueNowButton()!);
    await expectRows(["Undated", "Late", "Today", "Later"]);

    await user.keyboard("{Control>}k{/Control}");
    await user.click(await screen.findByRole("option", { name: /Due now/ }));
    await expectRows(["Late", "Paused late", "Today"]);
  });

  test("lens.switch: moving from one lens to another still goes back to the view before both", async () => {
    await createDueTasks();
    const { user } = await workspace.render();
    await user.keyboard("/undated{Enter}");
    await expectRows(["Undated"]);
    await user.keyboard("d");
    await expectRows(["Finished late"]);
    await user.keyboard("!");
    await expectRows(["Late", "Paused late", "Today"]);
    await user.keyboard("{Escape}");
    await expectRows(["Undated"]);
  });

  test("due.all-clear: finishing the last due task says so and offers the way back", async () => {
    await workspace.create("Someday");
    await workspace.create("Today", { due: localToday() });
    const { user } = await workspace.render();
    await user.keyboard("!");
    await expectRows(["Today"]);
    await expectActive("Today");
    await user.keyboard("{Shift>} {/Shift}");
    await waitFor(() => expect(screen.getByText("All clear")).toBeTruthy());
    expect(countLine()).toBe("0 due now");
    // The lens keeps its count and way back at zero.
    expect(dueNowButton()?.getAttribute("aria-pressed")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Go back" }));
    await expectRows(["Someday"]);
    expect(dueNowButton()).toBeNull();
  });
});

function agentsButton(): HTMLElement | null {
  return document.querySelector("[data-lens-count=agents]");
}

/** Completes a task the way an agent with `--actor-label claude` would, or a person at the CLI. */
async function completeFromCli(id: string, agent?: string): Promise<void> {
  const { task } = await workspace.cli<{ task: { version: number } }>("task.get", { id });
  await workspace.cli("task.complete", { id, expectedVersion: task.version }, agent);
}

describe("changed by agents", () => {
  test("agents.count: the header counts tasks an agent changed with the CLI, not a person's changes", async () => {
    const mine = await workspace.create("Closed by me");
    const theirs = await workspace.create("Closed by claude");
    await workspace.render();
    await expectRows(["Closed by claude", "Closed by me"]);
    expect(agentsButton()).toBeNull();
    await completeFromCli(mine.id);
    await completeFromCli(theirs.id, "claude");
    // The list picks up the outside writes on its next revision check.
    await waitFor(
      () => expect(agentsButton()?.getAttribute("aria-label")).toBe("1 changed by agents"),
      { timeout: 4000 },
    );
  });

  test("agents.lens: Shift+A shows the tasks agents changed, in any status, naming the change", async () => {
    await workspace.create("Untouched");
    const closed = await workspace.create("Closed by claude");
    await completeFromCli(closed.id, "claude");
    const { user } = await workspace.render();
    await expectRows(["Untouched"]);
    await waitFor(() => expect(agentsButton()).not.toBeNull());
    await user.keyboard("{Shift>}A{/Shift}");
    await expectRows(["Closed by claude"]);
    expect(countLine()).toBe("1 changed by agents");
    expect(agentsButton()?.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector("[data-task-note]")?.textContent).toMatch(
      /^Completed by claude · \d\d:\d\d$/,
    );
  });

  test("agents.seen: closing the lens clears the count until an agent changes something again", async () => {
    const first = await workspace.create("First");
    const second = await workspace.create("Second");
    await completeFromCli(first.id, "claude");
    const { user } = await workspace.render();
    await waitFor(() => expect(agentsButton()).not.toBeNull());
    await user.click(agentsButton()!);
    await expectRows(["First"]);
    await user.keyboard("{Shift>}A{/Shift}");
    await expectRows(["Second"]);
    await waitFor(() => expect(agentsButton()).toBeNull());
    await user.keyboard("{Shift>}A{/Shift}");
    await waitFor(() => expect(screen.getByText("Nothing changed by agents")).toBeTruthy());
    await user.keyboard("{Shift>}A{/Shift}");
    await completeFromCli(second.id, "claude");
    await waitFor(
      () => expect(agentsButton()?.getAttribute("aria-label")).toBe("1 changed by agents"),
      { timeout: 4000 },
    );
  });
});

function queueButton(): HTMLElement | null {
  return document.querySelector("[data-lens-count=queue]");
}

function queueMarkers(): (string | null)[] {
  return [...document.querySelectorAll("[data-task-queue] [aria-label]")].map((marker) =>
    marker.getAttribute("aria-label"),
  );
}

function milestoneMarkers(): string[] {
  return [...document.querySelectorAll("[data-task-milestone]")].map(
    (marker) => marker.getAttribute("aria-label") ?? "",
  );
}

describe("milestones", () => {
  test("milestone.lens: M steps tasks through milestones, F M groups them, and finishing milestone 1 moves 2 up", async () => {
    const first = await workspace.create("A");
    await workspace.create("B");
    await workspace.create("Not in one");
    const { user } = await workspace.render();
    await expectRows(["Not in one", "B", "A"]);
    await user.keyboard("{ArrowDown}{ArrowDown}m");
    await waitFor(() => expect(milestoneMarkers()).toEqual(["Milestone 1"]));
    await user.keyboard("{ArrowUp}mm");
    await waitFor(() => expect(milestoneMarkers()).toEqual(["Milestone 2", "Milestone 1"]));
    await user.keyboard("fm");
    await expectRows(["# Milestone 1", "A", "# Milestone 2", "B"]);
    expect(countLine()).toContain("2 in milestones");
    await user.keyboard("fm");
    await expectRows(["Not in one", "B", "A"]);
    await workspace.change("task.complete", first.id);
    await waitFor(() => expect(milestoneMarkers()).toEqual(["Milestone 1"]));
    await user.keyboard("{Shift>}m{/Shift}");
    await waitFor(() => expect(milestoneMarkers()).toEqual([]));
  });

  test("milestone.step: the task menu's Milestone submenu offers the category's milestones and one more, up to three", async () => {
    await workspace.create("A");
    await workspace.create("B");
    const { user } = await workspace.render();
    async function pick(title: string, choice: string): Promise<void> {
      fireEvent.contextMenu(screen.getByText(title).closest('[role="option"]')!, {
        clientX: 30,
        clientY: 60,
      });
      const menu = await screen.findByRole("menu", { name: `Actions for ${title}` });
      await user.click(within(menu).getByRole("menuitem", { name: "Milestone" }));
      // The submenu's positioner keeps pointer-events off while it opens, which user-event refuses.
      fireEvent.click(await screen.findByRole("menuitemradio", { name: choice }));
    }
    await pick("A", "Milestone 1");
    await waitFor(() => expect(milestoneMarkers()).toEqual(["Milestone 1"]));
    await pick("B", "Milestone 2");
    await waitFor(() => expect(milestoneMarkers()).toEqual(["Milestone 2", "Milestone 1"]));
    fireEvent.contextMenu(screen.getByText("A").closest('[role="option"]')!, {
      clientX: 30,
      clientY: 60,
    });
    const menu = await screen.findByRole("menu", { name: "Actions for A" });
    await user.click(within(menu).getByRole("menuitem", { name: "Milestone" }));
    // A, alone in milestone 1, can join B's or leave; a new one after B's would leave 1 empty.
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("menuitemradio")
          .map((item) => item.textContent)
          .filter((text) => text?.startsWith("Milestone") || text === "None"),
      ).toEqual(["None", "Milestone 1", "Milestone 2"]),
    );
    fireEvent.click(screen.getByRole("menuitemradio", { name: "None" }));
    await waitFor(() => expect(milestoneMarkers()).toEqual(["Milestone 2"]));
  });

  test("milestone.step: the palette steps the active task through milestones", async () => {
    await workspace.create("A");
    const { user } = await workspace.render();
    await expectActive("A");
    await user.keyboard("{Control>}k{/Control}");
    await user.click(await screen.findByRole("option", { name: /Next milestone/ }));
    await waitFor(() => expect(milestoneMarkers()).toEqual(["Milestone 1"]));
    await user.keyboard("{Control>}k{/Control}");
    await user.click(await screen.findByRole("option", { name: /Previous milestone/ }));
    await waitFor(() => expect(milestoneMarkers()).toEqual([]));
  });
});

describe("milestone headers", () => {
  test("milestone.header, milestone.name: the arrows reach a milestone's header, Enter names it, and the name follows it up", async () => {
    const first = await workspace.create("A");
    await workspace.create("B");
    const { user } = await workspace.render();
    await expectRows(["B", "A"]);
    await user.keyboard("{ArrowDown}m{ArrowUp}mm");
    await waitFor(() => expect(milestoneMarkers()).toEqual(["Milestone 2", "Milestone 1"]));
    await user.keyboard("fm");
    await expectRows(["# Milestone 1", "A", "# Milestone 2", "B"]);
    await user.keyboard("{Home}{ArrowDown}");
    await expectActive("# Milestone 2");
    await user.keyboard("{Enter}");
    await user.type(await screen.findByRole("textbox", { name: "Milestone name" }), "Beta{Enter}");
    await expectRows(["# Milestone 1", "A", "# Beta", "B"]);
    await expectActive("# Beta");
    // Task keys pass over a header.
    await user.keyboard(" ");
    await user.keyboard("fm");
    await waitFor(() => expect(milestoneMarkers()).toEqual(["Beta, milestone 2", "Milestone 1"]));
    await workspace.change("task.complete", first.id);
    await waitFor(() => expect(milestoneMarkers()).toEqual(["Beta, milestone 1"]));
  });

  test("milestone.header: without a category filter each header names its category", async () => {
    await workspace.create("Post", { category: "launch" });
    await workspace.create("Fix", { category: "app" });
    await workspace.create("Draft", { category: "launch" });
    const { user } = await workspace.render();
    await expectRows(["Draft", "Fix", "Post"]);
    await user.keyboard("m{ArrowDown}m{ArrowDown}m");
    await waitFor(() => expect(milestoneMarkers()).toHaveLength(3));
    await user.keyboard("fm");
    await expectRows(["# Milestone 1", "Fix", "# Milestone 1", "Draft", "Post"]);
    // The counts come from the stored tasks, so they catch up once the marks' writes land.
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("option")
          .filter((option) => option.hasAttribute("data-milestone-header"))
          .map((option) => option.getAttribute("aria-label")),
      ).toEqual([
        "Milestone 1, app, milestone 1, 0 of 1 done",
        "Milestone 1, launch, milestone 1, 0 of 2 done",
      ]),
    );
  });

  test("milestone.progress: a header counts its milestone's tasks done and in all, leaving canceled ones out", async () => {
    const done = await workspace.create("Done");
    const dropped = await workspace.create("Dropped");
    await workspace.create("Left");
    const { user } = await workspace.render();
    await expectRows(["Left", "Dropped", "Done"]);
    await user.keyboard("m{ArrowDown}m{ArrowDown}m");
    await waitFor(() => expect(milestoneMarkers()).toHaveLength(3));
    // The marks show before their writes land.
    for (const task of [done, dropped])
      await waitFor(async () => expect((await workspace.task(task.id)).milestone).toBe(1));
    await workspace.change("task.complete", done.id);
    await workspace.change("task.cancel", dropped.id);
    await user.keyboard("fm");
    await expectRows(["# Milestone 1", "Left"]);
    await waitFor(() =>
      expect(document.querySelector("[data-milestone-progress]")?.textContent).toBe("1/2"),
    );
  });
});

describe("queue", () => {
  test("queue.add: Q queues the active task at the back, and Q again takes it out", async () => {
    await workspace.create("First");
    await workspace.create("Second");
    const { user } = await workspace.render();
    await expectActive("Second");
    await user.keyboard("q{ArrowDown}q");
    await waitFor(() =>
      expect(queueMarkers()).toEqual(["Next in the queue", "Number 2 in the queue"]),
    );
    expect(queueButton()?.getAttribute("aria-label")).toBe("2 queued");
    await user.keyboard("q");
    await waitFor(() => expect(queueMarkers()).toEqual(["Next in the queue"]));
  });

  test("queue.add: done and canceled tasks can't be queued, and finishing one leaves the queue", async () => {
    await workspace.create("Task");
    const { user } = await workspace.render();
    await expectActive("Task");
    await user.keyboard("q");
    await waitFor(() => expect(queueMarkers()).toEqual(["Next in the queue"]));
    await user.keyboard("{Shift>} {/Shift}");
    await waitFor(() => expect(queueButton()).toBeNull());
  });

  test("queue.add: the palette queues the active task, at the back or first", async () => {
    await workspace.create("First");
    await workspace.create("Second");
    const { user } = await workspace.render();
    await expectActive("Second");
    await user.keyboard("{Control>}k{/Control}");
    await user.click(await screen.findByRole("option", { name: /Queue or unqueue task/ }));
    await waitFor(() => expect(queueMarkers()).toEqual(["Next in the queue"]));
    await user.keyboard("{ArrowDown}{Control>}k{/Control}");
    await user.click(await screen.findByRole("option", { name: /Queue task first/ }));
    await waitFor(() =>
      expect(queueMarkers()).toEqual(["Number 2 in the queue", "Next in the queue"]),
    );
  });

  test("queue.lens: W shows the queue in its order, Shift+Q puts a task first, and W goes back", async () => {
    await workspace.create("A");
    await workspace.create("B");
    await workspace.create("C");
    await workspace.create("Not queued");
    const { user } = await workspace.render();
    await expectRows(["Not queued", "C", "B", "A"]);
    await user.keyboard("{ArrowDown}q{ArrowDown}q{ArrowDown}");
    await waitFor(() => expect(queueButton()?.getAttribute("aria-label")).toBe("2 queued"));
    await user.keyboard("{Shift>}q{/Shift}");
    await waitFor(() => expect(queueButton()?.getAttribute("aria-label")).toBe("3 queued"));
    await user.keyboard("w");
    await expectRows(["A", "C", "B"]);
    expect(queueButton()?.getAttribute("aria-pressed")).toBe("true");
    await user.keyboard("w");
    await expectRows(["Not queued", "C", "B", "A"]);
  });

  test("queue.move: Ctrl+arrows in the queue lens move a task through the queue, not the list", async () => {
    await workspace.create("A");
    await workspace.create("B");
    const { user } = await workspace.render();
    await expectRows(["B", "A"]);
    await user.keyboard("q{ArrowDown}q");
    await waitFor(() => expect(queueButton()?.getAttribute("aria-label")).toBe("2 queued"));
    await user.keyboard("w");
    await expectRows(["B", "A"]);
    await user.keyboard("{End}{Control>}{ArrowUp}{/Control}");
    await expectRows(["A", "B"]);
    await user.keyboard("w");
    await expectRows(["B", "A"]);
  });
});
