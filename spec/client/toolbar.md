# Toolbar

One compact toolbar above the list, in this order:

```text
[ + ]  ⧩ [ Category Status Priority Tags Unblocked Search ]  [ Sort▾ Reverse ]  ☝ [ Details Reorder Undo Redo Task actions ]
```

Each button shows its value through its pressed state, label and tooltip. Filters, search and sort are remembered between launches.

The toolbar holds list-level controls (filters, sort, view) and global actions (New task, Undo, Redo). Actions that set a value on the active task belong in Task actions, not in a new toolbar button.

| Rule | When | Then |
| --- | --- | --- |
| `toolbar.layout` | Arranging the toolbar | Every control and group glyph is one cell, with no gaps between them. New task is an icon-only accent cell at the start of the first row. Filters and Actions are a glyph followed by their buttons; Sort is just its two cells. Groups flow beside New task and wrap whole onto rows that start one cell in, so every icon sits on a shared column at any width. On a wide window the column is a whole number of cells, so the top bar's buttons sit on the toolbar's columns. The header mark and root task status icons share New task's centerline, without enlarging the status icon. The count starts at the first cell's left edge. The mark sits beside the title without an extra gap and is optically centered on its letterforms. At the default text size the toolbar fits one row in a wide desktop window. In narrow windows it wraps whole groups onto additional rows without horizontal overflow, with mouse or touch input. Actions contains Details, Reorder, Undo, Redo and Task actions |
| `toolbar.button-kinds` | Any toolbar button | State buttons (filters, Reverse, Details) report pressed, and only they and Sort use the accent tint for "on". Sort is tinted while the sort isn't the view's default. Commands (New task, Sort, Undo, Redo, Reorder, Task actions) never report pressed; one that opens a menu or popover shows it as expanded |

## Folding

| Rule | When | Then |
| --- | --- | --- |
| `toolbar.fold` | Clicking the Filters or Actions glyph | The group folds to its glyph, or unfolds. Folded groups are remembered between launches. The count line still reports every active filter. At rest an open group's glyph reads as a quiet label, dimmer than its buttons but the same size; hovering it shows the fold direction. While the group is open, a short line as wide as the glyph's icon sits under it, so each group's start is easy to find. A folded glyph drops the line for a dashed outline, so it reads as a stub for hidden buttons rather than part of the group beside it. The outline is no bigger than a filled button, so stubs keep the same gap to their neighbors |
| `toolbar.fold-indicator` | A folded group has a pressed button | Its glyph shows a small dot |
| `toolbar.fold-mode` | `F` while Filters is folded | The group unfolds for the focus mode and folds again when the mode exits. Shortcuts work the same folded or not |

## Task actions

| Rule | When | Then |
| --- | --- | --- |
| `toolbar.task-actions` | Clicking the Task actions icon in Actions | A menu offers Blockers, Move under, New child, Copy text, Pause/resume and Priority and Effort submenus with their shortcuts. Undo and Task actions use the same compact icon buttons and tooltips as their neighbors; the open menu shows as expanded, not pressed. Task-specific entries act on the active task; Pause/resume uses the selection like `P`. The button is disabled without an active task; both action buttons are disabled while the editor is open. Closing the menu returns focus to the list unless an editor or dialog opened |

## Touch feedback

| Rule | When | Then |
| --- | --- | --- |
| `toolbar.tooltips` | Hovering toolbar buttons | Only one toolbar tooltip is open at a time. Moving to another button replaces it; leaving the trigger and tooltip dismisses it |
| `toolbar.touch-feedback` | Tapping Unblocked, Reverse or Details with touch | The action runs immediately and a tooltip above the button uses the same short text as desktop hover for 1.5 seconds. The next interaction dismisses or replaces it, without taking focus. Disabled controls do not show feedback. Buttons that open menus or pickers do not add tap feedback |

## Count line

| Rule | When | Then |
| --- | --- | --- |
| `count.line` | Any list state | One muted line under the toolbar reports the matching count and active filters, e.g. "12 active tasks". It never mentions sort and truncates instead of wrapping |
| `count.clear-one` | Clicking a filter in the count line | Only that filter resets. Hovering one says so at once, e.g. "Clear priority filter", without repeating the value it hovers; a tag list cut to "+N tags" names them all |

## Focus modes

| Rule | When | Then |
| --- | --- | --- |
| `filter.mode` | `F` | The filter group takes focus with a visible ring. The next key picks a filter |
| `sort.mode` | `S` | Sort and Reverse take focus. The next key picks a sort |
| `toolbar.mode-exit` | Choosing an option, pressing the same key again, `Escape`, leaving the app or hiding the page | Focus returns to the list. There is no timeout |
| `toolbar.dialog-return` | A category or tag dialog, or inline search opened from a mode, closes | Focus returns to the list |

## Filters

| Rule | When | Then |
| --- | --- | --- |
| `filter.status-toggle` | `F` `S` | Switches between active (open, in progress) and inactive (paused, done, canceled). Active is the default |
| `filter.status-all` | `F` `A` | Shows every status. `F` `S` from there returns to active |
| `filter.status-exact` | `F` then `O` / `I` / `D` / `P` / `X` | Shows only Open / In progress / Done / Paused / Canceled |
| `filter.priority` | `F` then `0`–`4` | Shows only that priority. The same key again clears it |
| `filter.unblocked` | `F` `U` | Hides tasks with any blocker. A done blocker still blocks; a canceled one doesn't |
| `filter.milestones` | `F` `M` | Opens the milestones lens (`milestone.lens`), or goes back from it |
| `filter.category` | `@`, or `F` `C` | Category picker with its search focused. One category at a time. Categories used only by canceled tasks are left out |
| `filter.tags` | `#`, or `F` `T` | Tag picker. Tags combine with AND. `Space` toggles, `Enter` picks the highlighted tag when none is picked, then closes. A Clear tags row empties the filter; `Enter` activates it even when tags are selected. Tags used only by canceled tasks are left out |
| `filter.classification-search` | Typing in the category or tag picker | Results update as you type and show the best match at the top, even after scrolling. Task counts aren't searched |
| `filter.rename` | `Ctrl/⌘+R` in the category or tag picker, or its footer button | The highlighted row becomes an input holding its slug, fully selected, and search is locked. The footer names the highlighted row (`Ctrl+R  Rename #wrk`), follows the highlight and is hidden when the list is empty; it is the way in on touch. The picker keeps the browser from reloading; outside the pickers `Ctrl/⌘+R` is left alone. `Enter` saves, making the input read-only and showing a spinner with `Renaming #wrk to #work…` in the footer until the reply. `Escape` leaves rename mode with no change; a second `Escape` closes the picker. Pressing `Escape` or closing the picker while saving lets the rename finish in the background with a loading toast that is replaced by the result or error toast. Afterwards the picker stays open with the new slug highlighted and a toast reads `Renamed #wrk to #work · 14 tasks`, counted from the reply. A failure, such as `FOLDER_IN_USE`, shows its plain message in the footer line with Retry and keeps the typed name |
| `filter.rename-input` | Typing a new name | Letters are lowercased and a space becomes `-`; characters a slug can't hold are refused with a short hint. The footer line under the list reads `Rename #wrk to #wark. Done and canceled tasks change too.` With the name unchanged or empty the line asks for a new name and `Enter` does nothing |
| `filter.rename-merge` | The new name is already listed | The line reads `Merges #wrk into #work (9 tasks).` After saving, the merged row is gone |
| `filter.rename-follow` | Renaming a category or tag the filter uses | The filter moves to the new name, and selected tags that end up the same collapse to one. Remembered filters move with it. Undo and redo of the rename leave the filter alone |
| `filter.search` | `/` or the Search toolbar button | A focused search input opens inline between the toolbar controls and count line, without a popup, explanatory text or action row. The list filters by titles and descriptions as you type, after a short pause. Enter closes the input and the query stays applied. Escape or the embedded Clear search × clears the search and closes the input. Closing returns focus to the list |
| `filter.escape` | `Escape` on the list with one or no task selected | All filters and search reset. Sort and Details stay |

## Sort

Sorts are exclusive, so one Sort cell shows the current sort and a menu holds the rest. Reverse sits beside it.

| Rule | When | Then |
| --- | --- | --- |
| `sort.menu` | Clicking Sort | A menu lists the sorts available in this view, each with its icon and `S` shortcut, and checks the current one. Choosing one sorts the list and returns focus to it. The Sort cell shows the current sort's icon and names it in its tooltip, so a sort that only some views offer never reflows the toolbar. It takes the accent tint when the sort isn't the view's default (Created, or Completed under Done) |
| `sort.default` | First launch | Created, newest first |
| `sort.created` | `S` `C` | Created date |
| `sort.updated` | `S` `U` | Updated date |
| `sort.priority` | `S` `P` | Priority, P0 first |
| `sort.effort` | `S` `E` | Effort, largest first. The same effort goes by priority (see `list.sort-effort`) |
| `sort.due` | `S` `T` | Due date, soonest first. Tasks without one stay last, also when reversed (see `list.sort-due`) |
| `sort.completed` | `S` `D` while the status filter is Done | Completed date, most recent first. It is in the Sort menu only under the Done filter, which starts on it; leaving Done returns to the sort chosen elsewhere. Without the Done filter, `S` `D` says it needs it |
| `sort.manual` | `S` `M` | Manual order, the order shared with the CLI and agents |
| `sort.reverse` | `S` `R` | Reverses date, priority, effort or due order. Not available for Manual |
