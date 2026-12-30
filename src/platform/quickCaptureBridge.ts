import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { ClassificationOption } from "@/components/taskView";
import type { FontSizeIncrease } from "@/fontSize";
import { randomUUID } from "@/lib/randomUUID";
import {
  createTask,
  listTags,
  readAttachment,
  setRemoteBackendBridge,
  writeAttachment,
  type CommandOptions,
  type TagListResult,
  type TaskMutationResult,
} from "./backendClient";
import type { InlineDraft } from "./editorClient";
import type { Swatch } from "./sharedSettings";

const MAIN_WINDOW = "main";
const OVERLAY_WINDOW = "quick-capture";

const EVENT_OPEN = "quick-capture:open";
const EVENT_STATE = "quick-capture:state";
const EVENT_REQUEST_STATE = "quick-capture:request-state";
const EVENT_RPC = "quick-capture:rpc";
const EVENT_RPC_REPLY = "quick-capture:rpc-reply";

export type QuickCaptureState = {
  categories: ClassificationOption[];
  category: string | null;
  colors: Readonly<Record<string, Swatch>>;
  theme: string | undefined;
  dark: boolean;
  userThemeCss: string;
  fontSize: FontSizeIncrease;
};

type RpcCall =
  | {
      method: "createTask";
      draft: InlineDraft;
      options: CommandOptions & { parentId?: string };
    }
  | { method: "listTags" }
  | { method: "readAttachment"; name: string }
  | { method: "writeAttachment"; dataUrl: string };

type RpcRequest = RpcCall & { id: string };

type RpcReply =
  | { id: string; ok: true; result: unknown }
  | { id: string; ok: false; error: string };

export function hideQuickCapture(): Promise<void> {
  return invoke("quick_capture_hide");
}

export function resizeQuickCapture(height: number): Promise<void> {
  return invoke("quick_capture_resize", { height });
}

export function openMainFromQuickCapture(): Promise<void> {
  return invoke("quick_capture_open_main");
}

export function onQuickCaptureOpen(handler: () => void): Promise<UnlistenFn> {
  return listen(EVENT_OPEN, handler, { target: OVERLAY_WINDOW });
}

export function onQuickCaptureState(
  handler: (state: QuickCaptureState) => void,
): Promise<UnlistenFn> {
  return listen<QuickCaptureState>(EVENT_STATE, (event) => handler(event.payload), {
    target: OVERLAY_WINDOW,
  });
}

export function requestQuickCaptureState(): Promise<void> {
  return emitTo(MAIN_WINDOW, EVENT_REQUEST_STATE, null);
}

export function pushQuickCaptureState(state: QuickCaptureState): Promise<void> {
  return emitTo(OVERLAY_WINDOW, EVENT_STATE, state);
}

/**
 * Main-window side of the quick-capture bridge: answers state requests and executes task/image
 * calls through the single open workspace so the overlay needs no second backend process.
 */
export function startQuickCaptureHost(handlers: {
  getState: () => QuickCaptureState;
  onTaskCreated: (result: TaskMutationResult) => void;
}): () => void {
  let stopped = false;
  const unlisteners: UnlistenFn[] = [];

  const register = (promise: Promise<UnlistenFn>) => {
    void promise.then((unlisten) => {
      if (stopped) unlisten();
      else unlisteners.push(unlisten);
    });
  };

  register(
    listen(
      EVENT_REQUEST_STATE,
      () => {
        void pushQuickCaptureState(handlers.getState());
      },
      { target: MAIN_WINDOW },
    ),
  );

  register(
    listen<RpcRequest>(
      EVENT_RPC,
      async ({ payload }) => {
        try {
          let result: unknown;
          if (payload.method === "createTask") {
            const created = await createTask(payload.draft, payload.options);
            handlers.onTaskCreated(created);
            result = created;
          } else if (payload.method === "listTags") {
            result = await listTags();
          } else if (payload.method === "readAttachment") {
            result = await readAttachment(payload.name);
          } else if (payload.method === "writeAttachment") {
            result = await writeAttachment(payload.dataUrl);
          }
          await emitTo(OVERLAY_WINDOW, EVENT_RPC_REPLY, {
            id: payload.id,
            ok: true,
            result,
          } satisfies RpcReply);
        } catch (caught) {
          await emitTo(OVERLAY_WINDOW, EVENT_RPC_REPLY, {
            id: payload.id,
            ok: false,
            error: caught instanceof Error ? caught.message : String(caught),
          } satisfies RpcReply);
        }
      },
      { target: MAIN_WINDOW },
    ),
  );

  return () => {
    stopped = true;
    for (const unlisten of unlisteners) unlisten();
  };
}

/**
 * Overlay-window side of the bridge: routes `TaskComposer` backend calls to the main window.
 */
export function installQuickCaptureBridge(): () => void {
  const pending = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  let stopped = false;
  let unlisten: UnlistenFn | null = null;

  const ready = listen<RpcReply>(
    EVENT_RPC_REPLY,
    ({ payload }) => {
      const entry = pending.get(payload.id);
      if (!entry) return;
      pending.delete(payload.id);
      if (payload.ok) entry.resolve(payload.result);
      else entry.reject(new Error(payload.error));
    },
    { target: OVERLAY_WINDOW },
  ).then((stop) => {
    if (stopped) stop();
    else unlisten = stop;
  });

  async function call<T>(request: RpcCall): Promise<T> {
    await ready;
    const id = randomUUID();
    return new Promise<T>((resolve, reject) => {
      pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      void emitTo(MAIN_WINDOW, EVENT_RPC, { ...request, id }).catch((error: unknown) => {
        pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
  }

  setRemoteBackendBridge({
    createTask: (draft, options) =>
      call<TaskMutationResult>({ method: "createTask", draft, options }),
    listTags: () => call<TagListResult>({ method: "listTags" }),
    readAttachment: (name) => call<string>({ method: "readAttachment", name }),
    writeAttachment: (dataUrl) => call<string>({ method: "writeAttachment", dataUrl }),
  });

  return () => {
    stopped = true;
    setRemoteBackendBridge(null);
    unlisten?.();
    for (const entry of pending.values()) {
      entry.reject(new Error("Quick capture closed."));
    }
    pending.clear();
  };
}
