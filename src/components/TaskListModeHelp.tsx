import { useEffect, useState, type ReactElement } from "react";
import { cn } from "cn";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import type { MoveId } from "@/learning/moves";
import { bindingCaps, useKeymap, type BindingId } from "@/keymap";
import { useLearning } from "@/learning/progress";
import { Popover, PopoverDescription, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { GuidePopoverContent, InlinePopoverHeader } from "@/components/variants/popover";

export type TaskListMode = "filter" | "sort";

type ShortcutOption = {
  id: string;
  label: string;
  keys: string[];
};

type ShortcutGroup = {
  id: string;
  label: string;
  options: ShortcutOption[];
};

type ModeGuide = {
  title: string;
  description: string;
  groups: ShortcutGroup[];
};

const MODE_GUIDES: Record<TaskListMode, ModeGuide> = {
  filter: {
    title: "Filter",
    description:
      "Choose a filter option, or press its key again or Escape to return to the task list.",
    groups: [
      {
        id: "status",
        label: "Status",
        options: [
          { id: "status-preset", label: "Active / inactive", keys: ["S"] },
          { id: "status-all", label: "All", keys: ["A"] },
          { id: "open", label: "Open", keys: ["O"] },
          { id: "in-progress", label: "In progress", keys: ["I"] },
          { id: "done", label: "Done", keys: ["D"] },
          { id: "paused", label: "Paused", keys: ["P"] },
          { id: "canceled", label: "Canceled", keys: ["X"] },
        ],
      },
      {
        id: "more",
        label: "More filters",
        options: [
          { id: "priority", label: "Priority", keys: ["0–4"] },
          { id: "category", label: "Category", keys: ["C"] },
          { id: "tags", label: "Tags", keys: ["T"] },
          { id: "unblocked", label: "Unblocked", keys: ["U"] },
          { id: "milestones", label: "Milestones", keys: ["M"] },
        ],
      },
    ],
  },
  sort: {
    title: "Sort",
    description:
      "Choose a sort option, or press its key again or Escape to return to the task list.",
    groups: [
      {
        id: "order",
        label: "Order",
        options: [
          { id: "created", label: "Created", keys: ["C"] },
          { id: "updated", label: "Updated", keys: ["U"] },
          { id: "priority", label: "Priority", keys: ["P"] },
          { id: "effort", label: "Effort", keys: ["E"] },
          { id: "due", label: "Due date", keys: ["T"] },
          { id: "closed", label: "Completed, with the Done filter", keys: ["D"] },
          { id: "manual", label: "Manual order", keys: ["M"] },
          { id: "reverse", label: "Reverse sort direction", keys: ["R"] },
        ],
      },
    ],
  },
};

const MODE_MOVES: Record<TaskListMode, MoveId & BindingId> = {
  filter: "filter.mode",
  sort: "sort.mode",
};

// How long a practiced mode waits for its next key before showing the guide (`learn.hesitation`).
const HESITATION_MS = 600;

export function TaskListModeHelp({
  mode,
  onDismiss,
}: {
  mode: TaskListMode;
  onDismiss: () => void;
}): ReactElement | null {
  const guide = MODE_GUIDES[mode];
  useKeymap();
  const closeKey = bindingCaps(MODE_MOVES[mode]).join("+");
  const { learned } = useLearning();
  // Decided once per mode: choosing an option, which learns the mode, also ends it.
  const [shown, setShown] = useState(() => !learned.has(MODE_MOVES[mode]));
  useEffect(() => {
    if (shown) return undefined;
    const timer = window.setTimeout(() => setShown(true), HESITATION_MS);
    return () => window.clearTimeout(timer);
  }, [shown]);
  if (!shown) return null;

  return (
    <Popover
      open
      onOpenChange={(open, details) => {
        if (!open && details.reason !== "focus-out") onDismiss();
      }}
    >
      <PopoverTrigger
        nativeButton={false}
        render={
          <span aria-hidden="true" tabIndex={-1} className="pointer-events-none absolute inset-0" />
        }
      />
      <GuidePopoverContent
        data-shortcut-guide={mode}
        role="status"
        aria-live="polite"
        side="top"
        align="end"
        sideOffset={8}
        initialFocus={false}
        finalFocus={false}
      >
        <InlinePopoverHeader>
          <PopoverTitle>{guide.title}</PopoverTitle>
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <KbdGroup>
              {closeKey && (
                <>
                  <Kbd data-shortcut-key={closeKey}>{closeKey}</Kbd>
                  <span aria-hidden="true">or</span>
                </>
              )}
              <Kbd data-shortcut-key="Escape">Esc</Kbd>
            </KbdGroup>
            <span>close</span>
          </span>
        </InlinePopoverHeader>
        <PopoverDescription className="sr-only">{guide.description}</PopoverDescription>
        <div className="flex flex-col gap-2.5">
          {guide.groups.map((group, groupIndex) => (
            <div
              key={group.id}
              data-shortcut-group={group.id}
              className={cn(groupIndex > 0 && "border-t border-border/60 pt-2.5")}
            >
              <p className="mb-1 text-2xs font-medium uppercase tracking-wide text-muted-foreground">
                {group.label}
              </p>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                {group.options.map((option) => (
                  <span
                    key={option.id}
                    data-shortcut-option={option.id}
                    className="inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap text-xs"
                  >
                    <KbdGroup>
                      {option.keys.map((key) => (
                        <Kbd key={key} data-shortcut-key={key}>
                          {key}
                        </Kbd>
                      ))}
                    </KbdGroup>
                    <span className="truncate text-muted-foreground">{option.label}</span>
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </GuidePopoverContent>
    </Popover>
  );
}
