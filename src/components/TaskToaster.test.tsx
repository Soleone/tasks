import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { TaskToaster, showTaskToast } from "./TaskToaster";
import { toast } from "./ui/toast";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function advance(ms: number): Promise<void> {
  await act(async () => vi.advanceTimersByTimeAsync(ms));
}

test("client.toast-expiry: a brief notification expires even with the pointer over it", async () => {
  render(<TaskToaster />);
  act(() => {
    toast.add({ title: "Update available", timeout: 0, actionProps: { children: "Update" } });
    showTaskToast("Task saved");
  });
  fireEvent.mouseMove(screen.getByText("Task saved"));
  await advance(3000);
  await advance(1000);
  expect(screen.queryByText("Task saved")).toBeNull();
  expect(screen.getByText("Update")).toBeTruthy();
});
