import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vite-plus/test";
import QuickCapture from "@/QuickCapture";
import { TooltipProvider } from "@/components/soleone/tooltip/tooltip";
import type { QuickCaptureState } from "@/platform/quickCaptureBridge";

const native = vi.hoisted(() => ({
  invoke: vi.fn(async (_command: string) => undefined),
  drafts: [] as unknown[],
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
}));

vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke: native.invoke,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: async (
    event: string,
    handler: (event: { payload: unknown }) => void,
    options?: { target: string },
  ) => {
    const key = `${options?.target}/${event}`;
    native.listeners.set(key, handler);
    return () => native.listeners.delete(key);
  },
  emitTo: async (_target: string, event: string, payload: { id: string; draft: unknown }) => {
    if (event === "quick-capture:request-state") {
      native.listeners.get("quick-capture/quick-capture:state")?.({
        payload: {
          categories: [],
          colors: {},
          theme: undefined,
          dark: false,
          userThemeCss: "",
          fontSize: 0,
        } satisfies QuickCaptureState,
      });
    } else if (event === "quick-capture:rpc") {
      if (payload.draft) native.drafts.push(payload.draft);
      native.listeners.get("quick-capture/quick-capture:rpc-reply")?.({
        payload: { id: payload.id, ok: true, result: { tags: [] } },
      });
    }
  },
}));

afterEach(() => {
  native.drafts.length = 0;
  native.invoke.mockClear();
});

test("platform.capture: Shift+Enter clears the overlay for another task and Enter hides it", async () => {
  const user = userEvent.setup();
  render(<QuickCapture />, { wrapper: TooltipProvider });
  const title = await screen.findByRole<HTMLInputElement>("textbox", { name: "Title" });
  await user.click(title);
  await user.keyboard("Check the export{Shift>}{Enter}{/Shift}");
  await waitFor(() =>
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Title" }).value).toBe(""),
  );
  expect(native.drafts).toEqual([expect.objectContaining({ text: "Check the export" })]);
  expect(native.invoke).not.toHaveBeenCalledWith("quick_capture_hide");

  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Title" })),
  );
  await user.keyboard("Review permissions !tmr{Enter}");
  await waitFor(() => expect(native.invoke).toHaveBeenCalledWith("quick_capture_hide"));
  expect(native.drafts).toEqual([
    expect.objectContaining({ text: "Check the export" }),
    expect.objectContaining({
      text: expect.stringMatching(/^!\d{4}-\d{2}-\d{2} Review permissions$/),
    }),
  ]);
});

test("platform.capture: blur hides an empty overlay and Escape hides an unfinished draft", async () => {
  const user = userEvent.setup();
  render(<QuickCapture />, { wrapper: TooltipProvider });
  const title = await screen.findByRole<HTMLInputElement>("textbox", { name: "Title" });
  fireEvent.blur(window);
  expect(native.invoke).toHaveBeenCalledWith("quick_capture_hide");
  native.invoke.mockClear();

  await user.click(title);
  await user.keyboard("Investigate @");
  fireEvent.blur(window);
  expect(native.invoke).not.toHaveBeenCalledWith("quick_capture_hide");

  await user.keyboard("{Escape}");
  expect(native.invoke).toHaveBeenCalledWith("quick_capture_hide");
  await act(async () => {
    native.listeners.get("quick-capture/quick-capture:open")?.({ payload: null });
  });
  expect(title.value).toBe("Investigate @");
  expect(native.drafts).toEqual([]);
});

test("platform.capture: header is a Tauri drag region while close stays clickable", async () => {
  render(<QuickCapture />, { wrapper: TooltipProvider });
  const heading = await screen.findByRole("heading", { name: "Quick capture" });
  expect(heading.closest("header")?.getAttribute("data-tauri-drag-region")).toBe("deep");
  expect(
    screen
      .getByRole("button", { name: "Close quick capture" })
      .hasAttribute("data-tauri-drag-region"),
  ).toBe(false);
});
