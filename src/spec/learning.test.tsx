import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { resetProgress } from "@/learning/progress";
import { AppWorkspace, pngBytes } from "@/testing/appWorkspace";
import {
  activeTitle,
  expectActive,
  expectListFocused,
  expectRows,
  focusedTitleField,
  row,
} from "@/testing/taskList";

let workspace: AppWorkspace;
beforeEach(async () => {
  // Rewards on screen and editor steps done ahead live for the whole file.
  resetProgress();
  workspace = await AppWorkspace.start();
});
afterEach(async () => {
  await workspace.stop();
});

type User = Awaited<ReturnType<AppWorkspace["render"]>>["user"];

function learnedMoves(): string[] {
  return JSON.parse(localStorage.getItem("tasks.learnedMoves") ?? "[]") as string[];
}

function card(): HTMLElement | null {
  return document.querySelector("[data-quest-card]");
}

function questLine(): string | null | undefined {
  return card()?.querySelector("[data-quest-line]")?.textContent;
}

function questHint(): string | null | undefined {
  return card()?.querySelector("[data-quest-hint]")?.textContent;
}

async function expectStep(step: number): Promise<void> {
  await waitFor(() => expect(card()?.getAttribute("data-quest-step")).toBe(String(step)));
}

function guide(): Element | null {
  return document.querySelector("[data-shortcut-guide=filter]");
}

async function openSettings(user: User) {
  await user.keyboard("{Control>},{/Control}");
  return within(await screen.findByRole("dialog", { name: "Settings" }));
}

async function openPanel(user: User) {
  await user.keyboard("?");
  return within(await screen.findByRole("complementary", { name: "Learn" }));
}

/** `success` is the quest's line for the save, shown for only 1.5 s, so it's checked before the close. */
async function saveEditor(user: User, success?: string): Promise<void> {
  await user.keyboard("{Enter}");
  if (success) await waitFor(() => expect(questLine()).toBe(success));
  // The optimistic row shows before the save is confirmed and the editor closes.
  await waitFor(() => expect(document.querySelector("[data-inline-task-editor]")).toBeNull());
  await expectListFocused();
}

test("quest.offer: a fresh app offers Task basics, and doing its first step starts it", async () => {
  const { user } = await workspace.render();
  await waitFor(() => expect(card()?.getAttribute("data-quest-card")).toBe("first-task"));
  expect(questLine()).toBe("Press C to create your first task");
  expect(questHint()).toBe("Create, edit and complete a task in about a minute");
  expect(card()?.hasAttribute("data-quest-step")).toBe(false);
  await user.click(within(card()!).getByRole("button", { name: "All quests" }));
  await screen.findByRole("complementary", { name: "Learn" });
  await user.keyboard("?");
  await user.keyboard("c");
  await focusedTitleField();
  await expectStep(1);
  expect(questLine()).toBe("New task");
});

test("quest.welcome: only the first card ever opens with the welcome, and the palette replays it", async () => {
  const { user } = await workspace.render();
  await waitFor(() => expect(card()?.hasAttribute("data-quest-welcome")).toBe(true));
  within(card()!).getByText("Welcome to Tasks");
  await user.click(within(card()!).getByRole("button", { name: "Later" }));
  const panel = await openPanel(user);
  await user.click(panel.getByRole("button", { name: "Resume" }));
  await waitFor(() => expect(card()).not.toBeNull());
  expect(card()?.hasAttribute("data-quest-welcome")).toBe(false);
  expect(within(card()!).queryByText("Welcome to Tasks")).toBeNull();
  await user.keyboard("{Control>}k{/Control}");
  await user.click(await screen.findByRole("option", { name: /Replay welcome/ }));
  await waitFor(() => expect(card()?.hasAttribute("data-quest-welcome")).toBe(true));
  await waitFor(() => expect(card()?.hasAttribute("data-quest-welcome")).toBe(false), {
    timeout: 4000,
  });
});

test("quest.step: Task basics creates, edits, starts and completes a task", async () => {
  const { user } = await workspace.render();
  await user.keyboard("c");
  await focusedTitleField();
  await expectStep(1);
  await user.keyboard("Call mom");
  await saveEditor(user, "Saved");
  await expectStep(2);
  await user.keyboard("{Enter}");
  await focusedTitleField();
  await expectStep(3);
  expect(questLine()).toBe("Editing");
  // The title field opens with a trailing space, ready to type after.
  await user.keyboard("back");
  await saveEditor(user, "Saved");
  await expectStep(4);
  await expectActive("Call mom back");
  const glyph = () => row("Call mom back").querySelector("[data-status]");
  await user.keyboard(" ");
  await expectStep(5);
  expect(questLine()).toBe("In progress");
  await waitFor(() => expect(glyph()?.getAttribute("data-status")).toBe("in_progress"));
  await user.keyboard(" ");
  await expectStep(6);
  expect(questLine()).toBe("Done");
  expect(learnedMoves()).toEqual(
    expect.arrayContaining(["capture.open", "capture.save", "home.open-editor", "status.forward"]),
  );
});

test("quest.step: In its place files a task, shows only its category and starts the next one in it", async () => {
  startAt("in-its-place", 0);
  const { user } = await workspace.render();
  await user.keyboard("c");
  await focusedTitleField();
  await expectStep(1);
  await user.keyboard("Call mom @life ");
  await expectStep(2);
  expect(questLine()).toBe("Filed under life");
  await saveEditor(user, "Saved");
  await expectStep(3);
  await user.keyboard("{ArrowRight}");
  await expectStep(4);
  expect(questLine()).toBe("Showing life tasks");
  await user.keyboard("c");
  await focusedTitleField();
  await expectStep(5);
  // A new task under a category filter starts in that category.
  expect(document.querySelector("[data-inline-task-editor]")?.textContent).toContain("life");
  await user.keyboard("Water plants");
  await saveEditor(user, "Saved");
  await expectStep(6);
  await user.keyboard("{ArrowLeft}");
  await expectStep(7);
  expect(questLine()).toBe("All categories");
  await expectActive("Water plants");
});

test("quest.step: editor steps done out of turn still count", async () => {
  startAt("plan-ahead", 0);
  const { user } = await workspace.render();
  await user.keyboard("c");
  await expectStep(1);
  await user.keyboard("Call mom #quick ");
  expect(card()?.getAttribute("data-quest-step")).toBe("1");
  await waitFor(() => expect(questLine()).toBe("Tagged quick"));
  await user.keyboard("!today ");
  await expectStep(3);
});

test("quest.step: Enter right after the tag saves, finishing the tag and save steps at once", async () => {
  startAt("plan-ahead", 0);
  const { user } = await workspace.render();
  await user.keyboard("c");
  await user.keyboard("Call mom !today #quick");
  await saveEditor(user, "Saved");
  await expectStep(4);
});

test("quest.step: First things first counts only the sort it asks for", async () => {
  await workspace.create("Task");
  startAt("first-things-first", 0);
  const { user } = await workspace.render();
  await user.keyboard("]");
  await expectStep(1);
  expect(questLine()).toBe("Priority set to P1");
  await user.keyboard(".");
  await expectStep(2);
  expect(questLine()).toBe("Effort large");
  await user.keyboard("su");
  expect(card()?.getAttribute("data-quest-step")).toBe("2");
  await user.keyboard("sp");
  await expectStep(3);
  expect(questLine()).toBe("Most urgent first");
  await user.keyboard("se");
  await expectStep(4);
  await user.keyboard("sc");
  await waitFor(() =>
    expect(document.querySelector("[data-quest-complete=first-things-first]")).not.toBeNull(),
  );
  expect(learnedMoves()).toEqual(expect.arrayContaining(["sort.priority", "sort.effort"]));
});

test("quest.pause: a quest kept at a step an update took away starts over", async () => {
  await workspace.create("Task");
  startAt("first-task", 11);
  await workspace.render();
  await expectStep(0);
  expect(questLine()).toBe("Press C to create your first task");
});

test("quest.step: Fast hands completes a category, un-lifts it, lifts it again to save, and copies", async () => {
  await workspace.create("Plan", { category: "work" });
  startAt("fast-hands", 0);
  const { user } = await workspace.render();
  await user.keyboard("{Enter}");
  await focusedTitleField();
  await expectStep(1);
  await user.keyboard("@wo{Tab}");
  await expectStep(2);
  await user.keyboard("{Tab}{Backspace}");
  await expectStep(3);
  await waitFor(() =>
    expect(questLine()).toBe("Press Tab to make it a pill again, then Enter to save"),
  );
  await user.keyboard("{Tab}");
  await saveEditor(user, "Saved");
  await expectStep(4);
  await user.keyboard("{Control>}c{/Control}");
  await waitFor(() =>
    expect(document.querySelector("[data-quest-complete=fast-hands]")).not.toBeNull(),
  );
});

test("quest.step: In detail counts a description even when the task has one, then an image, and Ctrl+Enter saves", async () => {
  await workspace.create("Task", { description: "Already here" });
  startAt("in-detail", 1);
  const { user } = await workspace.render();
  await expectStep(1);
  await user.keyboard("{Enter}");
  await focusedTitleField();
  // The first Tab reaches the description the task already has.
  await user.keyboard("{Tab} more");
  await expectStep(2);
  expect(questLine()).toBe("Description added");
  const image = new File([new Uint8Array(pngBytes())], "shot.png", { type: "image/png" });
  fireEvent.paste(document.activeElement!, {
    clipboardData: { files: [image], getData: () => "" },
  });
  await expectStep(3);
  await user.keyboard("{Control>}{Enter}{/Control}");
  await expectStep(4);
  await expectListFocused();
  await user.keyboard("{Control>}{Shift>}c{/Shift}{/Control}");
  await expectStep(5);
});

test("quest.step: In its place ends on the category picker, then Left shows every category again", async () => {
  await workspace.create("Plan", { category: "work" });
  await workspace.create("Rest", { category: "life" });
  startAt("in-its-place", 7);
  const { user } = await workspace.render();
  await user.keyboard("@");
  await expectStep(8);
  await user.keyboard("work{Enter}");
  await expectRows(["Plan"]);
  await user.keyboard("{ArrowLeft}");
  await waitFor(() =>
    expect(document.querySelector("[data-quest-complete=in-its-place]")).not.toBeNull(),
  );
  await expectRows(["Rest", "Plan"]);
});

test("quest.step: Goals sets a goal in Settings, then opens the goal report on the year", async () => {
  await workspace.create("Task");
  startAt("goals", 0);
  const { user } = await workspace.render();
  await expectStep(0);
  await user.keyboard("{Control>},{/Control}");
  await user.click(await screen.findByRole("tab", { name: "Goals" }));
  await user.type(await screen.findByRole("textbox", { name: "All tasks" }), "3");
  await user.keyboard("{Escape}");
  await expectStep(1);
  await user.keyboard("g");
  await expectStep(2);
  await user.keyboard("{Shift>}G{/Shift}");
  await expectStep(3);
  await user.keyboard("g");
  await waitFor(() => expect(document.querySelector("[data-quest-complete=goals]")).not.toBeNull());
});

test("quest.step: Find your way starts by moving around the list", async () => {
  await workspace.create("One");
  await workspace.create("Two");
  startAt("find-your-way", 0);
  const { user } = await workspace.render();
  await user.keyboard("{ArrowDown}");
  await expectStep(1);
  await user.keyboard("{Home}");
  await expectStep(2);
  expect(questLine()).toBe("First task");
});

function startAt(quest: string, step: number, complete: string[] = []): void {
  localStorage.setItem(
    "tasks.questProgress",
    JSON.stringify({ active: quest, steps: { [quest]: step }, complete }),
  );
}

test("quest.step: Ship it puts two tasks of a category in milestones, then names one in the milestones view", async () => {
  await workspace.create("A");
  await workspace.create("B");
  startAt("ship-it", 0);
  const { user } = await workspace.render();
  await expectRows(["B", "A"]);
  await user.keyboard("{ArrowDown}m");
  await waitFor(() => expect(questLine()).toBe("In milestone 1"));
  await expectStep(1);
  await user.keyboard("{ArrowUp}m");
  await expectStep(2);
  await user.keyboard("m");
  await waitFor(() => expect(questLine()).toBe("In milestone 2"));
  await expectStep(3);
  await user.keyboard("fm");
  await expectRows(["# Milestone 1", "A", "# Milestone 2", "B"]);
  await expectStep(4);
  await user.keyboard("{Home}{ArrowDown}{Enter}");
  await user.type(await screen.findByRole("textbox", { name: "Milestone name" }), "Beta{Enter}");
  await expectStep(5);
  await user.keyboard("fm");
  await waitFor(() =>
    expect(document.querySelector("[data-quest-complete=ship-it]")).not.toBeNull(),
  );
});

test("quest.step: Change of plans pauses, undoes and cancels only its own practice task", async () => {
  const real = await workspace.create("Real task");
  startAt("change-of-plans", 0);
  const { user } = await workspace.render();
  await user.keyboard("c");
  await focusedTitleField();
  await user.keyboard("Practice");
  await saveEditor(user);
  await expectStep(2);
  await expectActive("Practice");
  await user.keyboard(" ");
  await expectStep(3);
  await user.keyboard("{Shift>} {/Shift}");
  await expectStep(4);
  await user.keyboard("p");
  await expectStep(5);
  await expectRows(["Real task"]);
  await user.keyboard("{Control>}z{/Control}");
  await expectStep(6);
  await expectActive("Practice");
  await user.keyboard("{Delete}");
  await waitFor(() =>
    expect(document.querySelector("[data-quest-complete=change-of-plans]")).not.toBeNull(),
  );
  await expectRows(["Real task"]);
  expect((await workspace.task(real.id)).status).toBe("open");
});

test("quest.step: Shape your list collapses the new child's parent, then expands it past its category", async () => {
  await workspace.create("Parent", { category: "work" });
  startAt("shape-your-list", 0);
  const { user } = await workspace.render();
  await expectActive("Parent");
  await user.keyboard("{Shift>}c{/Shift}");
  await focusedTitleField();
  await user.keyboard("Child");
  await saveEditor(user);
  await expectStep(2);
  await expectActive("Child");
  await user.keyboard("{ArrowLeft}{ArrowLeft}");
  await expectStep(3);
  await expectRows(["Parent"]);
  await user.keyboard("{ArrowRight}");
  expect(card()?.getAttribute("data-quest-step")).toBe("3");
  await user.keyboard("{ArrowRight}");
  await expectStep(4);
  await expectRows(["Parent", "Child"]);
  expect(activeTitle()).toBe("Parent");
});

test("quest.complete: Make it yours, the last quest, is the finale and leaves the plain help icon", async () => {
  await workspace.create("Task");
  startAt("make-it-yours", 0, [
    "first-task",
    "in-its-place",
    "first-things-first",
    "find-your-way",
    "line-it-up",
    "ship-it",
    "goals",
    "after-the-fact",
    "plan-ahead",
    "change-of-plans",
    "shape-your-list",
    "in-detail",
    "fast-hands",
  ]);
  const { user } = await workspace.render();
  await expectStep(0);
  await user.keyboard("{Alt>}t{/Alt}");
  await expectStep(1);
  await user.keyboard("{Escape}");
  await expectListFocused();
  await user.keyboard("{Control>},{/Control}");
  await screen.findByRole("dialog", { name: "Settings" });
  await expectStep(2);
  await user.keyboard("{Escape}");
  await expectListFocused();
  await user.keyboard("{Shift>}d{/Shift}");
  await expectStep(3);
  await user.keyboard("d");
  await expectStep(4);
  // The menu by its key counts as a key, so it's learned.
  await user.keyboard("a");
  await screen.findByRole("menu", { name: "Actions for Task" });
  await expectStep(5);
  expect(learnedMoves()).toContain("home.task-context-menu");
  await user.keyboard("{Escape}");
  await expectListFocused();
  await user.keyboard("{Control>}k{/Control}");
  await expectStep(6);
  await user.keyboard("{Escape}");
  await expectListFocused();
  await user.keyboard("?");
  await screen.findByRole("complementary", { name: "Learn" });
  await expectStep(7);
  await user.keyboard("?");
  const finale = await waitFor(() => {
    const element = document.querySelector(
      "[data-quest-complete=make-it-yours][data-quest-finale]",
    );
    expect(element).not.toBeNull();
    return element as HTMLElement;
  });
  within(finale).getByText("Every quest complete");
  const helpIcon = () => screen.getByRole("button", { name: "Learn" }).querySelector("svg");
  expect(helpIcon()?.hasAttribute("data-learn-finale")).toBe(true);
  expect(helpIcon()?.getAttribute("data-learn-progress")).toBe("1.00");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(finale.isConnected).toBe(false));
  expect(document.querySelector("[data-learn-progress]")).toBeNull();
});

test("quest.success: a step's line keeps showing for about a second and a half, then the next prompt", async () => {
  const { user } = await workspace.render();
  await user.keyboard("c");
  await expectStep(1);
  expect(questLine()).toBe("New task");
  expect(card()?.querySelectorAll("[data-step-done]")).toHaveLength(1);
  await waitFor(() => expect(questLine()).toMatch(/^Type what needs doing/));
});

test("quest.complete: the recap names the next quest, then the card leaves and offers it without starting it", async () => {
  await workspace.create("Task");
  localStorage.setItem(
    "tasks.questProgress",
    JSON.stringify({ active: "first-task", steps: { "first-task": 6 }, complete: [] }),
  );
  const { user } = await workspace.render();
  await expectStep(6);
  await user.keyboard("d");
  await expectStep(7);
  expect(questLine()).toBe("Done today");
  await waitFor(() => expect(questLine()).toBe("Press D again to go back to your previous view"));
  await user.keyboard("d");
  const complete = await waitFor(() => {
    const element = document.querySelector("[data-quest-complete=first-task]");
    expect(element).not.toBeNull();
    return element as HTMLElement;
  });
  within(complete).getByText("Task basics complete");
  const learnIcon = () => screen.getByRole("button", { name: "Learn" }).querySelector("svg");
  expect(learnIcon()?.hasAttribute("data-learn-celebrate")).toBe(true);
  within(complete).getByText("Next: In its place, whenever you like");
  await waitFor(() => within(complete).getByText("D"));
  expect(card()).toBeNull();
  const panel = await openPanel(user);
  expect(complete.hasAttribute("data-quest-leaving")).toBe(true);
  expect(learnIcon()?.hasAttribute("data-learn-celebrate")).toBe(false);
  await waitFor(() => expect(complete.isConnected).toBe(false));
  expect(panel.getByRole("region", { name: "Task basics" }).getAttribute("data-quest-state")).toBe(
    "complete",
  );
  expect(panel.getByRole("region", { name: "In its place" }).getAttribute("data-quest-state")).toBe(
    "new",
  );
  await user.keyboard("?");
  await waitFor(() => expect(card()?.getAttribute("data-quest-card")).toBe("in-its-place"));
  expect(questLine()).toBe("Press C for a new task");
  expect(questHint()).toBe("Categories, and seeing one at a time");
  await user.keyboard("c");
  await expectStep(1);
});

test("quest.pointer: the mouse finishes a step but names its keys and doesn't learn them", async () => {
  await workspace.create("Task");
  localStorage.setItem(
    "tasks.questProgress",
    JSON.stringify({ active: "first-task", steps: { "first-task": 4 }, complete: [] }),
  );
  const { user } = await workspace.render();
  await expectStep(4);
  await user.click(row("Task").querySelector("[data-status]")!);
  await expectStep(5);
  expect(card()?.querySelector("[data-quest-try]")?.textContent).toBe("Next time, try Space");
  expect(learnedMoves()).not.toContain("status.forward");
});

test("quest.pause: Later puts the offer aside with a friendly toast, and nothing asks again", async () => {
  await workspace.create("Task");
  const { user } = await workspace.render();
  await waitFor(() => expect(card()).not.toBeNull());
  await user.click(within(card()!).getByRole("button", { name: "Later" }));
  await screen.findByText("Quest paused. Pick it up from ? whenever you like.");
  expect(card()).toBeNull();
  await expectListFocused();
  await user.keyboard("c");
  await focusedTitleField();
  expect(card()).toBeNull();
  await user.keyboard("{Escape}");
  const panel = await openPanel(user);
  panel.getByText("Paused at step 1 of 8");
});

test("quest.reopen: saving before the tag keeps the due date, and the edited task takes the tag", async () => {
  startAt("plan-ahead", 0);
  const { user } = await workspace.render();
  await user.keyboard("c");
  await user.keyboard("Call mom !today ");
  await expectStep(2);
  await saveEditor(user);
  await expectStep(2);
  await waitFor(() =>
    expect(questLine()).toBe("Press Enter to open the active task, or C for a new one"),
  );
  expect(card()?.hasAttribute("data-quest-reopen")).toBe(true);
  await user.keyboard("{Enter}");
  await focusedTitleField();
  await waitFor(() => expect(questLine()).toBe("Add a tag with #, like #quick"));
  expect(questHint()).toBe("Space turns it into a pill");
  await user.keyboard(" #quick");
  await saveEditor(user);
  await expectStep(4);
});

test("quest.reopen: an editor step left by Escape waits for any editor to open", async () => {
  startAt("in-its-place", 0);
  const { user } = await workspace.render();
  await user.keyboard("c");
  await user.keyboard("Call mom @life ");
  await expectStep(2);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(card()?.hasAttribute("data-quest-reopen")).toBe(true));
  await expectStep(2);
  await user.keyboard("c");
  await focusedTitleField();
  expect(card()?.hasAttribute("data-quest-reopen")).toBe(false);
  await expectStep(2);
});

test("quest.resume: Resume in the Learn panel brings the card back where it was left", async () => {
  await workspace.create("Task");
  localStorage.setItem(
    "tasks.questProgress",
    JSON.stringify({ active: null, steps: { "first-task": 4 }, complete: [] }),
  );
  const { user } = await workspace.render();
  const panel = await openPanel(user);
  panel.getByText("Paused at step 5 of 8");
  await user.click(panel.getByRole("button", { name: "Resume" }));
  expect(screen.queryByRole("complementary", { name: "Learn" })).toBeNull();
  await expectStep(4);
  expect(questLine()).toBe("Press Space to start the task");
  await expectListFocused();
});

test("quest.one-at-a-time: starting a quest puts the one under way aside, quietly", async () => {
  const { user } = await workspace.render();
  await user.keyboard("c");
  await user.keyboard("{Escape}");
  await expectStep(1);
  const panel = await openPanel(user);
  await user.click(
    within(panel.getByRole("region", { name: "Plan ahead" })).getByRole("button", {
      name: "Start",
    }),
  );
  await waitFor(() => expect(card()?.getAttribute("data-quest-card")).toBe("plan-ahead"));
  expect(screen.queryByText(/^Quest paused/)).toBeNull();
  const reopened = await openPanel(user);
  reopened.getByText("Paused at step 2 of 8");
});

test("learn.panel: the palette opens the quest log", async () => {
  await workspace.create("Task");
  const { user } = await workspace.render();
  await expectListFocused();
  await user.keyboard("{Control>}k{/Control}");
  await user.click(await screen.findByRole("option", { name: /Quests and learned keys/ }));
  await screen.findByRole("complementary", { name: "Learn" });
});

test("learn.panel: ? opens the quest log without taking focus, and ? closes it", async () => {
  await workspace.create("Task");
  const { user } = await workspace.render();
  await expectListFocused();
  const panel = await openPanel(user);
  expect(panel.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual(
    [
      "Task basics",
      "In its place",
      "First things first",
      "Find your way",
      "Line it up",
      "Ship it",
      "Goals",
      "After the fact",
      "Plan ahead",
      "Change of plans",
      "Shape your list",
      "In detail",
      "Fast hands",
      "Make it yours",
    ],
  );
  expect(panel.getAllByText("New")).toHaveLength(14);
  expect(
    within(panel.getByRole("region", { name: "Task basics" }))
      .getAllByRole("listitem")
      .map((item) => item.getAttribute("data-move")),
  ).toEqual(["capture.open", "capture.save", "home.open-editor", "status.forward", "done.lens"]);
  await expectListFocused();
  await user.keyboard("?");
  expect(screen.queryByRole("complementary", { name: "Learn" })).toBeNull();
});

test("learn.hesitation: the filter guide opens at once until a filter is chosen, then after a pause", async () => {
  await workspace.create("Task");
  const { user } = await workspace.render();
  await user.keyboard("f");
  await waitFor(() => expect(guide()).not.toBeNull());
  await user.keyboard("o");
  await waitFor(() => expect(guide()).toBeNull());
  expect(learnedMoves()).toContain("filter.mode");
  await user.keyboard("f");
  expect(guide()).toBeNull();
  await waitFor(() => expect(guide()).not.toBeNull());
});

test("learn.reset: Reset progress forgets learned moves and quests, so the offer returns", async () => {
  await workspace.create("Task");
  const { user } = await workspace.render();
  await user.click(within(card()!).getByRole("button", { name: "Later" }));
  await user.keyboard("v");
  const settings = await openSettings(user);
  // V, and Ctrl+, itself.
  settings.getByText(/^2 of \d+ moves learned$/);
  await user.click(settings.getByRole("button", { name: "Reset progress" }));
  await screen.findByText("Progress reset. Quests start over.");
  settings.getByText(/^0 of \d+ moves learned$/);
  expect(learnedMoves()).toEqual([]);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(card()?.getAttribute("data-quest-card")).toBe("first-task"));
});

test("learn.quests: with quests off there is no offer or ring, but the panel still starts one", async () => {
  const { user } = await workspace.render();
  expect(document.querySelector("[data-learn-progress]")).not.toBeNull();
  const settings = await openSettings(user);
  await user.click(settings.getByRole("checkbox", { name: "Show quests" }));
  expect(localStorage.getItem("tasks.showQuests")).toBe("off");
  await user.keyboard("{Escape}");
  expect(card()).toBeNull();
  expect(document.querySelector("[data-learn-progress]")).toBeNull();
  const panel = await openPanel(user);
  await user.click(
    within(panel.getByRole("region", { name: "Task basics" })).getByRole("button", {
      name: "Start",
    }),
  );
  await expectStep(0);
});
