import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { TaskComposer } from "@/components/TaskComposer";
import { TaskToaster } from "@/components/TaskToaster";
import { toast } from "@/components/ui/toast";
import { applyFontSizeIncrease } from "./fontSize";
import { copyImage } from "./platform/imageClipboard";
import { applyRemoteSharedColors } from "./platform/sharedSettings";
import {
  hideQuickCapture,
  installQuickCaptureBridge,
  onQuickCaptureOpen,
  onQuickCaptureState,
  openMainFromQuickCapture,
  requestQuickCaptureState,
  resizeQuickCapture,
  type QuickCaptureState,
} from "./platform/quickCaptureBridge";

function reportError(error: unknown): void {
  toast.add({ title: error instanceof Error ? error.message : String(error) });
}

export default function QuickCapture() {
  const [state, setState] = useState<QuickCaptureState>();
  const [composer, setComposer] = useState<{ key: number; category: string | null }>({
    key: 0,
    category: null,
  });
  const hasDraft = useRef(false);
  const latestCategory = useRef<string | null>(null);
  const resetOnState = useRef(false);
  const content = useRef<HTMLElement>(null);

  function hide() {
    void hideQuickCapture().catch(reportError);
  }

  function resetComposer(category: string | null) {
    hasDraft.current = false;
    setComposer((current) => ({ key: current.key + 1, category }));
  }

  useEffect(() => {
    const applyState = (next: QuickCaptureState) => {
      setState(next);
      latestCategory.current = next.category;
      const forceReset = resetOnState.current;
      resetOnState.current = false;
      if (!hasDraft.current) {
        setComposer((current) =>
          !forceReset && current.category === next.category
            ? current
            : { key: current.key + 1, category: next.category },
        );
      }
    };
    const uninstall = installQuickCaptureBridge();
    const stateListener = onQuickCaptureState(applyState);
    const openListener = onQuickCaptureOpen(() => {
      if (!hasDraft.current) resetOnState.current = true;
      void requestQuickCaptureState().catch(reportError);
      const form = content.current?.querySelector("form");
      if (form && !form.contains(document.activeElement)) {
        form.querySelector("input")?.focus();
      }
    });
    void stateListener.then(requestQuickCaptureState).catch(reportError);
    const blur = () => {
      if (!hasDraft.current) hide();
    };
    const escape = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.key !== "Escape" ||
        event.isComposing ||
        event.keyCode === 229 ||
        document.querySelector('[role="dialog"]')
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      hide();
    };
    window.addEventListener("blur", blur);
    window.addEventListener("keydown", escape);
    return () => {
      uninstall();
      void stateListener.then((stop) => stop());
      void openListener.then((stop) => stop());
      window.removeEventListener("blur", blur);
      window.removeEventListener("keydown", escape);
    };
  }, []);

  useLayoutEffect(() => {
    if (!state) return;
    const root = document.documentElement;
    if (state.theme) root.dataset.theme = state.theme;
    root.classList.toggle("dark", state.dark);
    const style = document.createElement("style");
    style.textContent = state.userThemeCss;
    document.head.append(style);
    applyFontSizeIncrease(state.fontSize);
    return () => style.remove();
  }, [state]);

  useEffect(() => {
    if (state) applyRemoteSharedColors(state.colors);
  }, [state]);

  useEffect(() => {
    const element = content.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      void resizeQuickCapture(Math.ceil(element.getBoundingClientRect().height)).catch(reportError);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="h-dvh overflow-y-auto bg-card">
      <main ref={content} data-tauri-drag-region className="space-y-3 border border-border p-4">
        <header
          data-tauri-drag-region="deep"
          className="flex cursor-grab select-none items-center justify-between gap-2 active:cursor-grabbing"
        >
          <h1 className="text-sm font-semibold">Quick capture</h1>
          <button
            type="button"
            aria-label="Close quick capture"
            className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted"
            onClick={hide}
          >
            <X className="size-4" />
          </button>
        </header>
        {state ? (
          <TaskComposer
            key={composer.key}
            categories={state.categories}
            initialTitle={composer.category ? `@${composer.category}` : undefined}
            categoryColumn={false}
            queueColumn={false}
            milestoneColumn={false}
            onSaved={() => {
              hide();
              resetComposer(latestCategory.current);
            }}
            onSaveAndContinue={() => resetComposer(latestCategory.current)}
            onDraftChange={(draft) => {
              hasDraft.current = draft;
            }}
            onCreatePending={() => undefined}
            onCreateFailed={() => undefined}
            onCancel={hide}
            onCopyImage={(name) =>
              void copyImage(name).then(
                () => toast.add({ title: "Image copied to clipboard" }),
                reportError,
              )
            }
          />
        ) : (
          <button
            type="button"
            className="text-sm text-muted-foreground underline"
            onClick={() => void openMainFromQuickCapture().catch(reportError)}
          >
            Open Tasks to choose a home
          </button>
        )}
      </main>
      <TaskToaster />
    </div>
  );
}
