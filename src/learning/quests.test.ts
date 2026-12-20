import { expect, test } from "vite-plus/test";
import { BINDINGS } from "@/keymap";
import { movesFor } from "./moves";
import { questsFor } from "./quests";

// Shortcuts no quest teaches on purpose; the help palette still lists them.
const UNTAUGHT = ["details.open-link", "redo.latest", "agents.lens"];

test("quests: every shortcut is taught by a keyboard quest, apart from a known few", () => {
  const moveKeys = new Map(movesFor("keyboard").map((move) => [move.id, move.keys ?? []]));
  const taught = new Set(
    questsFor("keyboard").flatMap((quest) =>
      quest.steps.flatMap((step) => [
        ...(moveKeys.get(step.move) ?? []),
        ...(step.keys ?? []),
        // A prompt names an action's key by its id in backticks.
        ...[...step.prompt.matchAll(/`([^`]+)`/g)].map((match) => match[1]),
      ]),
    ),
  );
  const untaught = BINDINGS.map((binding) => binding.id).filter((id) => !taught.has(id));
  expect(untaught).toEqual(UNTAUGHT);
});
