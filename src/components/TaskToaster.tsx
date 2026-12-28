import type { LucideIcon } from "lucide-react";
import { Toast } from "@/components/variants/toast";
import type { TaskPriority } from "@/backend/taskModel";
import { priorityMeta } from "@/components/taskFilters";
import {
  ToastAction,
  ToastClose,
  ToastContent,
  ToastPortal,
  ToastProvider,
  ToastTitle,
  ToastViewport,
  toast,
  useToastManager,
} from "@/components/ui/toast";

export type TaskToastData = {
  icon?: LucideIcon;
  completion?: boolean;
  spin?: boolean;
  priority?: TaskPriority;
};

const TOAST_TIMEOUT_MS = 3000;

export function showTaskToast(title: string, data: TaskToastData = {}): void {
  // Base UI pauses the whole stack on hover or blur and can miss focus while it's empty.
  // Brief notices use their own deadline; persistent notices still use the manager directly.
  const id = toast.add({ title, data, timeout: 0, onClose: () => window.clearTimeout(timer) });
  const timer = window.setTimeout(() => toast.close(id), TOAST_TIMEOUT_MS);
}

/**
 * The stock toaster, with task status icons and priority dots in place of the stock type icons.
 * A toast added with `actionProps` shows its one action button.
 * Toasts stack above open dialogs, whose portals come later in the page (`client.feedback`).
 */
export function TaskToaster() {
  return (
    <ToastProvider toastManager={toast}>
      <ToastPortal>
        <ToastViewport className="z-[60]">
          <TaskToastList />
        </ToastViewport>
      </ToastPortal>
    </ToastProvider>
  );
}

function TaskToastList() {
  const { toasts } = useToastManager<TaskToastData>();
  return toasts.map((item) => {
    const Icon = item.data?.icon;
    return (
      <Toast key={item.id} toast={item}>
        <ToastContent>
          {Icon ? (
            <Icon
              aria-hidden="true"
              className={
                item.data?.completion
                  ? "size-4 shrink-0 task-completion-icon"
                  : item.data?.spin
                    ? "size-4 shrink-0 animate-spin"
                    : "size-4 shrink-0"
              }
            />
          ) : null}
          {item.data?.priority !== undefined ? (
            <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
              <span
                className={`size-2 rounded-full ${priorityMeta(item.data.priority).dot}`}
                data-priority={priorityMeta(item.data.priority).shortLabel}
              />
            </span>
          ) : null}
          <div className="min-w-0 flex-1">
            <ToastTitle />
          </div>
          <ToastAction />
          <ToastClose />
        </ToastContent>
      </Toast>
    );
  });
}
