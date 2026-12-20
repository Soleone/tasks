import type { Device, MoveId } from "./moves";
import { modKey } from "@/platform/runtime";

/**
 * One step of a quest (`quest.step`). Text in backticks shows as keys, an action's id as the key it
 * has now (`keys.everywhere`), and `{}` in the success
 * line is what was typed, like the category's name.
 */
export type QuestStep = {
  move: MoveId;
  prompt: string;
  success: string;
  /** The key caps to show, when the move's own keys say too little. */
  keys?: readonly string[];
  /** Done inside the editor, so with the editor closed the card asks to open it first. */
  inEditor?: true;
};

type QuestDefinition = {
  id: string;
  title: string;
  /** What the quest teaches, shown under its offer (`quest.offer`). */
  summary: string;
  keyboard: readonly QuestStep[];
  touch?: readonly QuestStep[];
};

// In teaching order. Each quest builds on the tasks made in the ones before it.
const QUEST_DEFINITIONS = [
  {
    id: "first-task",
    title: "Task basics",
    summary: "Create, edit and complete a task in about a minute",
    keyboard: [
      {
        move: "capture.open",
        prompt: "Press `capture.open` to create your first task",
        success: "New task",
      },
      {
        move: "capture.save",
        prompt: "Type what needs doing, then press `Enter` to save it",
        success: "Saved",
        inEditor: true,
      },
      { move: "home.open-editor", prompt: "Press `Enter` to change it", success: "Editing" },
      {
        move: "capture.save",
        prompt: "Change what it says, then press `Enter` to save it",
        success: "Saved",
        inEditor: true,
      },
      {
        move: "status.forward",
        prompt: "Press `status.forward` to start the task",
        success: "In progress",
      },
      {
        move: "status.forward",
        prompt: "Press `status.forward` again to complete it",
        success: "Done",
      },
      {
        move: "done.lens",
        prompt: "Press `done.lens` to see what you've done today",
        success: "Done today",
      },
      {
        move: "done.lens",
        prompt: "Press `done.lens` again to go back to your previous view",
        success: "Back where you were",
      },
    ],
    touch: [
      { move: "capture.open", prompt: "Tap + to create your first task", success: "New task" },
      {
        move: "capture.save",
        prompt: "Type what needs doing, then tap Save",
        success: "Saved",
        inEditor: true,
      },
      { move: "home.open-editor", prompt: "Tap the task to change it", success: "Editing" },
      {
        move: "capture.save",
        prompt: "Change what it says, then tap Save",
        success: "Saved",
        inEditor: true,
      },
      { move: "status.forward", prompt: "Tap its status icon to start it", success: "In progress" },
      { move: "status.forward", prompt: "Tap it again to complete it", success: "Done" },
      {
        move: "done.lens",
        prompt: "Tap the done count up top to see what you've done today",
        success: "Done today",
      },
      {
        move: "done.lens",
        prompt: "Tap the done count again to go back to your previous view",
        success: "Back where you were",
      },
    ],
  },
  {
    id: "in-its-place",
    title: "In its place",
    summary: "Categories, and seeing one at a time",
    keyboard: [
      {
        move: "capture.open",
        prompt: "Press `capture.open` for a new task",
        success: "New task",
      },
      {
        move: "shorthand.category",
        prompt:
          "Type what needs doing, then `@` and a word for its category, like `@life`. `Space` turns it into a pill",
        success: "Filed under {}",
        inEditor: true,
      },
      {
        move: "capture.save",
        prompt: "Press `Enter` to save the task. Trailing spaces are trimmed automatically",
        success: "Saved",
        inEditor: true,
      },
      {
        move: "home.right-category",
        prompt: "Press `→` to see only its category",
        success: "Showing {} tasks",
      },
      {
        move: "capture.open",
        prompt:
          "Press `capture.open` for another task. While you see one category, new tasks start in it",
        success: "New task",
      },
      {
        move: "capture.save",
        prompt: "Type what needs doing, then press `Enter` to save it",
        success: "Saved",
        inEditor: true,
      },
      {
        move: "home.left-clear-category",
        prompt: "Press `←` to see every category again",
        success: "All categories",
      },
      {
        move: "filter.category",
        prompt: "Press `filter.category` and pick a category to see only its tasks",
        success: "Category filter. `Enter` picks one",
      },
      {
        move: "home.left-clear-category",
        prompt: "Press `←` to see every category again",
        success: "All categories",
      },
    ],
    touch: [
      { move: "capture.open", prompt: "Tap + for a new task", success: "New task" },
      {
        move: "shorthand.category",
        prompt: "Type what needs doing, then tap `@` above the keyboard and add a category",
        success: "Filed under {}",
        inEditor: true,
      },
      {
        move: "capture.save",
        prompt: "Tap Save",
        success: "Saved",
        inEditor: true,
      },
    ],
  },
  {
    id: "first-things-first",
    title: "First things first",
    summary: "Priority, effort and sorting by them",
    keyboard: [
      {
        move: "priority.set",
        prompt:
          "How urgent is it? Press `priority.raise` to raise the task's priority or `priority.lower` to lower it",
        success: "Priority set to {}",
      },
      {
        move: "effort.set",
        prompt:
          "Big job or a quick one? Press `effort.bigger` to make the task bigger or `effort.smaller` to make it smaller",
        success: "Effort {}",
      },
      {
        move: "sort.priority",
        prompt: "Press `sort.mode`, then `P` to put the most urgent first",
        success: "Most urgent first",
      },
      {
        move: "sort.effort",
        prompt: "Press `sort.mode`, then `E` to put the biggest first",
        success: "Biggest first",
      },
      {
        move: "sort.mode",
        prompt: "Press `sort.mode`, then `C` to go back to newest first",
        success: "Sorted",
        keys: ["sort.mode", "C"],
      },
    ],
    touch: [
      {
        move: "home.task-context-menu",
        prompt: "Long-press a task for everything you can do with it",
        success: "Task actions",
      },
      {
        move: "effort.set",
        prompt: "Big job or a quick one? Tap Effort and pick its size",
        success: "Effort {}",
      },
    ],
  },
  {
    id: "find-your-way",
    title: "Find your way",
    summary: "Moving around, filters and search",
    keyboard: [
      {
        move: "home.arrows",
        prompt: "Press `↑` or `↓` to move between tasks",
        success: "Moved",
      },
      {
        move: "home.home-end",
        prompt: "Press `Home` or `End` to jump to the first or last task",
        success: "{} task",
      },
      {
        move: "filter.mode",
        prompt: "Press `filter.mode`, then one of the keys it shows to filter the list",
        success: "Filtered",
      },
      {
        move: "filter.search",
        prompt: "Press `filter.search` to search",
        success: "Searching. `Enter` applies it",
      },
      {
        move: "filter.escape",
        prompt: "Press `Esc` to clear the search and every filter",
        success: "Filters cleared",
      },
    ],
  },
  {
    id: "line-it-up",
    title: "Line it up",
    summary: "Queue what's next, put the urgent one first and work it off",
    keyboard: [
      {
        move: "capture.open",
        prompt: "Press `capture.open` for a task to line up",
        success: "New task",
      },
      {
        move: "capture.save",
        prompt: "Type what needs doing, then press `Enter` to save it",
        success: "Saved",
        inEditor: true,
      },
      {
        move: "queue.add",
        prompt: "Press `queue.add` to queue the active task",
        success: "Queued",
      },
      {
        move: "queue.add",
        prompt: "Move to another task and press `queue.add` to queue it behind the first",
        success: "Queued",
      },
      {
        move: "queue.front",
        prompt: "Move to a third task and press `queue.front` to put it first",
        success: "First in the queue",
      },
      {
        move: "queue.lens",
        prompt: "Press `queue.lens` to work off the queue",
        success: "The queue",
      },
      {
        move: "reorder.step",
        prompt: `Press \`${modKey}\`+\`↑\` or \`↓\` to move a task through the queue`,
        success: "Moved",
      },
      {
        move: "queue.lens",
        prompt: "Press `queue.lens` again to go back to your previous view",
        success: "Back where you were",
      },
    ],
    touch: [
      {
        move: "queue.add",
        prompt: "Long-press a task and tap Add to queue",
        success: "Queued",
      },
      {
        move: "queue.lens",
        prompt: "Tap the queue count up top to work off the queue",
        success: "The queue",
      },
      {
        move: "queue.lens",
        prompt: "Tap the queue count again to go back to your previous view",
        success: "Back where you were",
      },
    ],
  },
  {
    id: "ship-it",
    title: "Ship it",
    summary: "Milestones: a few tasks of a category to finish together, like a release",
    keyboard: [
      {
        move: "milestone.step",
        prompt:
          "Press `milestone.forward` to put the active task in its category's first milestone",
        success: "{}",
      },
      {
        move: "milestone.step",
        prompt:
          "Move to another task in the same category and press `milestone.forward` to add it too",
        success: "{}",
      },
      {
        move: "milestone.step",
        prompt:
          "Press `milestone.forward` again to push it to the next milestone. `milestone.back` steps back",
        success: "{}",
      },
      {
        move: "milestone.lens",
        prompt: "Press `filter.mode`, then `M` to see your milestones",
        success: "Milestones",
      },
      {
        move: "milestone.name",
        prompt: "Move to a milestone's header and press `Enter` to name it",
        success: "Naming it. `Enter` saves",
      },
      {
        move: "milestone.lens",
        prompt: "Press `filter.mode`, then `M` again to go back to your previous view",
        success: "Back where you were",
      },
    ],
    touch: [
      {
        move: "milestone.step",
        prompt: "Long-press a task, tap Milestone, then Milestone 1",
        success: "{}",
      },
      {
        move: "milestone.step",
        prompt: "Put another task of the same category in milestone 1 too",
        success: "{}",
      },
      {
        move: "milestone.step",
        prompt: "Long-press it again and move it to milestone 2, for later",
        success: "{}",
      },
    ],
  },
  {
    id: "goals",
    title: "Goals",
    summary: "A goal for each day, and a look back at how every day went",
    keyboard: [
      {
        move: "settings.goals",
        prompt:
          "Press `settings.open` for settings, then under Goals type how many tasks you'd like done a day",
        success: "Goal set",
      },
      {
        move: "goals.report",
        prompt: "Press `Esc` to close settings, then `goals.report` to see how every day went",
        success: "Goal report",
      },
      {
        move: "goals.report-range",
        prompt: "Press `goals.report-range` to see the whole year",
        success: "This year",
      },
      {
        move: "goals.report",
        prompt: "Press `goals.report` again to go back to your list",
        success: "Back where you were",
      },
    ],
  },
  {
    id: "after-the-fact",
    title: "After the fact",
    summary: "Logging what you already did, so it counts toward today's goal",
    keyboard: [
      {
        move: "capture.log",
        prompt: "Press `capture.log` to log something you already did",
        success: "Logging",
      },
      {
        move: "capture.save",
        prompt: "Type what you did, then press `Enter`. It counts toward today's goal",
        success: "Counted",
        inEditor: true,
      },
      {
        move: "done.lens",
        prompt: "Press `done.lens` to see how each goal is going",
        success: "Done today",
      },
      {
        move: "done.lens",
        prompt: "Press `done.lens` again to go back to your previous view",
        success: "Back where you were",
      },
    ],
  },
  {
    id: "plan-ahead",
    title: "Plan ahead",
    summary: "Due dates, tags and what's due now",
    keyboard: [
      {
        move: "capture.open",
        prompt: "Press `capture.open` for a new task",
        success: "New task",
      },
      {
        move: "shorthand.due",
        prompt:
          "Type what needs doing, then give it a due date with `!`, like `!today`. `Enter` picks the highlighted date",
        success: "Due {}",
        inEditor: true,
      },
      {
        move: "shorthand.tags",
        prompt: "Add a tag with `#`, like `#quick`. `Space` turns it into a pill",
        success: "Tagged {}",
        inEditor: true,
      },
      {
        move: "capture.save",
        prompt: "Press `Enter` to save the task. Trailing spaces are trimmed automatically",
        success: "Saved",
        inEditor: true,
      },
      {
        move: "due.lens",
        prompt: "Press `due.lens` to see what's due now",
        success: "Due now",
      },
      {
        move: "due.lens",
        prompt: "Press `due.lens` again to go back to your previous view",
        success: "Back where you were",
      },
      {
        move: "filter.tags",
        prompt: "Press `filter.tags` and pick a tag to see only tasks with it",
        success: "Tag filter. `Enter` picks one",
      },
      {
        move: "filter.escape",
        prompt: "Press `Esc` to clear every filter",
        success: "Filters cleared",
      },
    ],
    touch: [
      {
        move: "capture.open",
        prompt: "Tap + for a new task",
        success: "New task",
      },
      {
        move: "shorthand.due",
        prompt: "Type what needs doing, then tap `!` and pick a due date",
        success: "Due {}",
        inEditor: true,
      },
      {
        move: "shorthand.tags",
        prompt: "Tap `#` and add a tag",
        success: "Tagged {}",
        inEditor: true,
      },
      {
        move: "capture.save",
        prompt: "Tap Save",
        success: "Saved",
        inEditor: true,
      },
      {
        move: "due.lens",
        prompt: "Tap the due count up top to see what's due now",
        success: "Due now",
      },
      {
        move: "due.lens",
        prompt: "Tap the due count again to go back to your previous view",
        success: "Back where you were",
      },
    ],
  },
  {
    id: "change-of-plans",
    title: "Change of plans",
    summary: "Step back, pause, undo and cancel, on a task made to practice on",
    keyboard: [
      {
        move: "capture.open",
        prompt: "Press `capture.open` to create a task to practice on",
        success: "New task",
      },
      {
        move: "capture.save",
        prompt: "Type anything, then press `Enter` to save the task",
        success: "Saved",
        inEditor: true,
      },
      {
        move: "status.forward",
        prompt: "Press `status.forward` to start it",
        success: "In progress",
      },
      {
        move: "status.back",
        prompt: "Started too soon? Press `status.back` to step back",
        success: "Open",
      },
      { move: "status.pause", prompt: "Press `status.pause` to pause it", success: "Paused" },
      {
        move: "undo.latest",
        prompt: "Changed your mind? Press `undo.latest` to undo",
        success: "Undone",
      },
      {
        move: "status.cancel",
        prompt: "Press `status.cancel` to cancel the practice task",
        success: "Canceled",
      },
    ],
  },
  {
    id: "shape-your-list",
    title: "Shape your list",
    summary: "Child tasks, collapsing, blockers and reordering",
    keyboard: [
      {
        move: "capture.child",
        prompt: "Press `capture.child` for a task under the active one",
        success: "New child task",
      },
      {
        move: "capture.save",
        prompt: "Type what needs doing, then press `Enter` to save the task",
        success: "Saved",
        inEditor: true,
      },
      {
        move: "home.left-collapse",
        prompt: "Press `←` to reach its parent, then `←` again to collapse it",
        success: "Collapsed",
      },
      {
        move: "home.right-expand",
        prompt:
          "Press `→` until it expands again. With a category, the first `→` shows only that category",
        success: "Expanded",
      },
      {
        move: "pick.parent",
        prompt: "Press `pick.parent` to move the active task under another one",
        success: "Moving. Pick its new parent",
      },
      {
        move: "pick.blocker",
        prompt: "Press `pick.blocker` to say which task blocks the active one",
        success: "Adding a blocker. Pick what's in the way",
      },
      {
        move: "select.extend",
        prompt: "Hold `Shift` and press `↓` to select more than one task",
        success: "Selected",
      },
      {
        move: "reorder.step",
        prompt: `Press \`${modKey}\`+\`↑\` or \`↓\` to move tasks up or down`,
        success: "Moved",
      },
      {
        move: "reorder.edge",
        prompt: `Press \`${modKey}\`+\`Home\` or \`End\` to move them to the top or bottom`,
        success: "Moved to the {}",
        keys: [modKey, "Home", "End"],
      },
    ],
    touch: [
      {
        move: "home.task-context-menu",
        prompt: "Long-press a task for everything you can do with it",
        success: "Task actions",
      },
      {
        move: "pick.parent",
        prompt: "Tap Move under, then pick another task",
        success: "Moving. Pick its new parent",
      },
      {
        move: "pick.blocker",
        prompt: "Long-press again and tap Blockers",
        success: "Adding a blocker. Pick what's in the way",
      },
    ],
  },
  {
    id: "in-detail",
    title: "In detail",
    summary: "Descriptions, images and seeing them in the list",
    keyboard: [
      {
        move: "home.open-editor",
        prompt: "Press `Enter` to edit the active task",
        success: "Editing",
      },
      {
        move: "edit.description",
        prompt:
          "Press `Tab` until the description opens, then write in it. It can be as long as you like",
        success: "Description added",
        inEditor: true,
      },
      {
        move: "attach.paste",
        prompt: `Copy any image, then press \`${modKey}\`+\`V\` here to attach it`,
        success: "Image added",
        inEditor: true,
      },
      {
        move: "capture.save",
        prompt: `Press \`${modKey}\`+\`Enter\` to save. \`Enter\` alone starts a new line here`,
        success: "Saved",
        keys: [modKey, "Enter"],
        inEditor: true,
      },
      {
        move: "attach.copy",
        prompt: "Press `attach.copy` to copy its image",
        success: "Image copied",
      },
      {
        move: "details.toggle-active",
        prompt: "Press `details.toggle-active` to see its description in the list",
        success: "Details shown. `details.toggle-active` again hides them",
      },
      {
        move: "details.toggle-all",
        prompt: "Press `details.toggle-all` to show the details of every task",
        success: "Details for every task. `details.toggle-all` again hides them",
      },
    ],
  },
  {
    id: "fast-hands",
    title: "Fast hands",
    summary: "Quicker edits: completing, un-lifting and copying",
    keyboard: [
      {
        move: "home.open-editor",
        prompt: "Press `Enter` to edit the active task",
        success: "Editing",
      },
      {
        move: "shorthand.tab",
        prompt: "Type `@` and the first letters of a category, then `Tab` to complete it",
        success: "Completed",
        inEditor: true,
      },
      {
        move: "shorthand.unlift",
        prompt: "Press `Tab` again to make it a pill, then `Backspace` to turn it back into text",
        success: "Back to text",
        keys: ["Tab", "Backspace"],
        inEditor: true,
      },
      {
        move: "capture.save",
        prompt: "Press `Tab` to make it a pill again, then `Enter` to save",
        success: "Saved",
        keys: ["Tab", "Enter"],
        inEditor: true,
      },
      {
        move: "copy.text",
        prompt: "Press `copy.text` to copy the task's text, ready to paste anywhere",
        success: "Copied",
      },
    ],
  },
  {
    id: "make-it-yours",
    title: "Make it yours",
    summary: "Themes, settings, a longer look back and where to look when you forget a key",
    keyboard: [
      {
        move: "theme.picker",
        prompt: "Press `theme.picker` to pick a theme. `Esc` closes it without changing anything",
        success: "Themes",
      },
      {
        move: "settings.open",
        prompt: "Press `settings.open` for settings. `Esc` closes them",
        success: "Settings",
      },
      {
        move: "done.lens-window",
        prompt: "Press `done.lens-window` to see what you've done this week",
        success: "Done this week. `done.lens-window` again looks further back",
      },
      {
        move: "done.lens",
        prompt: "Press `done.lens` to go back to your previous view",
        success: "Back where you were",
      },
      {
        move: "home.task-context-menu",
        prompt:
          "Forgot a key? Press `home.task-context-menu` for everything you can do with the active task. `Esc` closes it",
        success: "Task actions",
      },
      {
        move: "help.palette",
        prompt: "Press `help.palette` for every shortcut there is. `Esc` closes it",
        success: "Every shortcut",
      },
      {
        move: "learn.panel",
        prompt: "Press `learn.panel` to see every quest and the keys you've learned",
        success: "Your progress",
      },
      {
        move: "learn.panel",
        prompt: "Press `learn.panel` again to close it",
        success: "Closed",
      },
    ],
  },
] as const satisfies readonly QuestDefinition[];

export type QuestId = (typeof QUEST_DEFINITIONS)[number]["id"];

/** A quest as one device plays it. */
export type Quest = { id: QuestId; title: string; summary: string; steps: readonly QuestStep[] };

/** This device's quests, in teaching order. */
export function questsFor(device: Device): Quest[] {
  return QUEST_DEFINITIONS.flatMap((definition: QuestDefinition) => {
    const steps = definition[device];
    const { id, title, summary } = definition;
    return steps ? [{ id: id as QuestId, title, summary, steps }] : [];
  });
}

const REOPEN_STEPS: Record<Device, QuestStep> = {
  keyboard: {
    move: "home.open-editor",
    prompt: "Press `Enter` to open the active task, or `capture.open` for a new one",
    success: "Editing",
  },
  touch: {
    move: "home.open-editor",
    prompt: "Tap a task to open it, or + for a new one",
    success: "Editing",
  },
};

/** Shown in place of an editor step while the editor is closed (`quest.reopen`). */
export function reopenStep(device: Device): QuestStep {
  return REOPEN_STEPS[device];
}
