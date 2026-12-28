import { useEffect } from "react";
import { toast } from "@/components/ui/toast";
import {
  hyprlandLauncher,
  readGlobalHotkeys,
  registerGlobalHotkeys,
} from "@/platform/globalHotkeys";
import { isDesktopApp } from "@/platform/runtime";

/** Registers the saved global hotkeys on the desktop. */
export function useGlobalHotkeys(): void {
  useEffect(() => {
    if (!isDesktopApp()) return;
    void hyprlandLauncher()
      .then((launcher) => (launcher === null ? registerGlobalHotkeys(readGlobalHotkeys()) : null))
      .catch((error: unknown) =>
        toast.add({
          title: `${error instanceof Error ? error.message : String(error)} Pick another global hotkey in Settings.`,
          timeout: 0,
        }),
      );
  }, []);
}
