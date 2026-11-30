import { expect, test } from "vite-plus/test";
import { literalWordScore } from "./commandFilter";

test("a word that starts with the search ranks above one that only contains it", () => {
  expect(literalWordScore("asset-browser asset-browser", "as")).toBeGreaterThan(
    literalWordScore("tasks tasks", "as"),
  );
});
