import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vite-plus/test";
import QuickCapture from "@/QuickCapture";
import { TooltipProvider } from "@/components/soleone/tooltip/tooltip";
import type { ClassificationOption } from "@/components/taskView";
import type { QuickCaptureState } from "@/platform/quickCaptureBridge";

const native = vi.hoisted(() => ({
  invoke: vi.fn(async (_command: string) => undefined),
  categories: [] as ClassificationOption[],
  tags: [] as ClassificationOption[],
  category: null as string | null,
  drafts: [] as unknown[],
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
}));

function makeState(category: string | null): QuickCaptureState {
  return {
    categories: native.categories,
    category,
    colors: {},
    theme: undefined,
    dark: false,
    userThemeCss: "",
    fontSize: 0,
  };
}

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
        payload: makeState(native.category),
      });
    } else if (event === "quick-capture:rpc") {
      if (payload.draft) native.drafts.push(payload.draft);
      native.listeners.get("quick-capture/quick-capture:rpc-reply")?.({
        payload: { id: payload.id, ok: true, result: { tags: native.tags } },
      });
    }
  },
}));

afterEach(() => {
  native.categories = [];
  native.tags = [];
  native.category = null;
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
  await user.keyboard("Review permissions !tmr {Enter}");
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

  // First Escape drops the marker being typed; a second hides the overlay with the draft intact.
  await user.keyboard("{Escape}");
  expect(native.invoke).not.toHaveBeenCalledWith("quick_capture_hide");
  expect(title.value).toBe("Investigate ");

  await user.keyboard("{Escape}");
  expect(native.invoke).toHaveBeenCalledWith("quick_capture_hide");
  await act(async () => {
    native.listeners.get("quick-capture/quick-capture:open")?.({ payload: null });
  });
  expect(title.value).toBe("Investigate ");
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

test("platform.capture: inherits the filtered category without blocking blur or clobbering a draft", async () => {
  const user = userEvent.setup();
  native.category = "work";
  render(<QuickCapture />, { wrapper: TooltipProvider });

  expect(await screen.findByRole("button", { name: "Remove category work" })).toBeTruthy();
  fireEvent.blur(window);
  expect(native.invoke).toHaveBeenCalledWith("quick_capture_hide");
  native.invoke.mockClear();

  // Filter changes while empty update the inherited pill.
  native.category = "home";
  await act(async () => {
    native.listeners.get("quick-capture/quick-capture:state")?.({
      payload: makeState("home"),
    });
  });
  expect(screen.getByRole("button", { name: "Remove category home" })).toBeTruthy();

  // Removing the inherited pill leaves the editor empty on blur, and reopening restores it.
  await user.click(screen.getByRole("button", { name: "Remove category home" }));
  fireEvent.blur(window);
  expect(native.invoke).toHaveBeenCalledWith("quick_capture_hide");
  await act(async () => {
    native.listeners.get("quick-capture/quick-capture:open")?.({ payload: null });
  });
  expect(screen.getByRole("button", { name: "Remove category home" })).toBeTruthy();

  // Typing a draft locks in the current category even if the main window changes filter.
  const title = screen.getByRole<HTMLInputElement>("textbox", { name: "Title" });
  await user.click(title);
  await user.keyboard("Fix roof");
  native.category = "errands";
  await act(async () => {
    native.listeners.get("quick-capture/quick-capture:state")?.({
      payload: makeState("errands"),
    });
  });
  expect(screen.getByRole("button", { name: "Remove category home" })).toBeTruthy();

  // Shift+Enter saves with the draft's category, then resets to the new main-window filter.
  await user.keyboard("{Shift>}{Enter}{/Shift}");
  await waitFor(() =>
    expect(native.drafts).toEqual([expect.objectContaining({ text: "@home Fix roof" })]),
  );
  expect(await screen.findByRole("button", { name: "Remove category errands" })).toBeTruthy();
});

test("platform.capture: Enter chooses highlighted @category, #tag and !date suggestions before saving", async () => {
  native.categories = [{ slug: "work", label: "work", taskCount: 1 }];
  native.tags = [{ slug: "urgent", label: "urgent", taskCount: 1 }];
  const user = userEvent.setup();
  render(<QuickCapture />, { wrapper: TooltipProvider });
  const title = await screen.findByRole<HTMLInputElement>("textbox", { name: "Title" });
  await user.click(title);

  await user.keyboard("Ship release @wo");
  await screen.findByRole("listbox", { name: "Categories autocomplete" });
  await user.keyboard("{Enter}");
  expect(native.drafts).toEqual([]);
  expect(native.invoke).not.toHaveBeenCalledWith("quick_capture_hide");
  expect(screen.getByRole("button", { name: "Remove category work" })).toBeTruthy();

  await user.keyboard("#ur");
  await screen.findByRole("listbox", { name: "Tags autocomplete" });
  await user.keyboard("{Enter}");
  expect(native.drafts).toEqual([]);
  expect(screen.getByRole("button", { name: "Remove tag urgent" })).toBeTruthy();

  await user.keyboard("!tmr");
  await screen.findByRole("group", { name: "Due date picker" });
  await user.keyboard("{Enter}");
  expect(native.drafts).toEqual([]);
  expect(screen.getByRole("button", { name: /^Remove due date/ })).toBeTruthy();

  await user.keyboard("{Enter}");
  await waitFor(() => expect(native.invoke).toHaveBeenCalledWith("quick_capture_hide"));
  expect(native.drafts).toEqual([
    expect.objectContaining({
      text: expect.stringMatching(/^@work #urgent !\d{4}-\d{2}-\d{2} Ship release$/),
    }),
  ]);
});

test("platform.capture: due date picker keeps the full month in the auto-sized overlay", async () => {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) =>
      ({
        matches: query === "(max-height: 600px)",
        media: query,
        addEventListener() {},
        removeEventListener() {},
      }) as unknown as MediaQueryList,
  );
  try {
    const user = userEvent.setup();
    render(<QuickCapture />, { wrapper: TooltipProvider });
    const title = await screen.findByRole<HTMLInputElement>("textbox", { name: "Title" });
    await user.click(title);
    await user.keyboard("Pay !");
    const picker = await screen.findByRole("group", { name: "Due date picker" });
    expect(picker.querySelectorAll("tbody tr").length).toBeGreaterThan(1);
  } finally {
    vi.restoreAllMocks();
  }
});

test("platform.capture: reopening after clicking close returns focus to the title", async () => {
  const user = userEvent.setup();
  render(<QuickCapture />, { wrapper: TooltipProvider });
  const title = await screen.findByRole<HTMLInputElement>("textbox", { name: "Title" });
  await user.click(title);
  await user.keyboard("Keep drafting");
  await user.click(screen.getByRole("button", { name: "Close quick capture" }));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close quick capture" }));

  await act(async () => {
    native.listeners.get("quick-capture/quick-capture:open")?.({ payload: null });
  });
  expect(document.activeElement).toBe(title);
});
