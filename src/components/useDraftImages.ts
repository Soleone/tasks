import { useEffect, useEffectEvent, useRef, useState, type ClipboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ATTACHMENT_TYPES, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS } from "@/backend/taskModel";
import { practice } from "@/learning/progress";
import { writeAttachment } from "@/platform/backendClient";
import { pickImage } from "@/platform/mobileImages";
import { isDesktopApp, platformName } from "@/platform/runtime";

function refusal(file: File, count: number): string | null {
  if (!(ATTACHMENT_TYPES as readonly string[]).includes(file.type))
    return "Only PNG, JPEG, WebP and GIF images can be added.";
  if (file.size > MAX_ATTACHMENT_BYTES) return "Images must be at most 10 MiB.";
  if (count >= MAX_ATTACHMENTS) return `A task can have at most ${MAX_ATTACHMENTS} images.`;
  return null;
}

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("The image could not be read."));
    reader.readAsDataURL(file);
  });
}

/**
 * The editor's image list. Pasted images are stored right away, one at a time so the list keeps
 * paste order; the task lists them only when the editor saves.
 */
export function useDraftImages(initial: readonly string[], shared?: File) {
  const [attachments, setAttachments] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [writing, setWriting] = useState(false);
  const latest = useRef(initial);
  const writes = useRef(Promise.resolve());
  const queued = useRef(0);

  function change(next: readonly string[]): void {
    latest.current = next;
    setAttachments(next);
  }

  function add(source: File | Promise<File | null>, fromClipboard: boolean): void {
    queued.current += 1;
    setWriting(true);
    writes.current = Promise.all([writes.current, source])
      .then(async ([, file]) => {
        if (!file) return null;
        const refused = refusal(file, latest.current.length);
        if (refused) throw new Error(refused);
        return writeAttachment(await readDataUrl(file));
      })
      .then(
        (name) => {
          if (!name) return;
          if (fromClipboard) practice("attach.paste");
          change([...latest.current, name]);
        },
        (caught: unknown) => setError(caught instanceof Error ? caught.message : String(caught)),
      )
      .finally(() => {
        queued.current -= 1;
        if (queued.current === 0) setWriting(false);
      });
  }

  // An image that arrived with the editor is stored like a picked one, once.
  const sharedAdded = useRef(false);
  const addShared = useEffectEvent(() => {
    if (!shared || sharedAdded.current) return;
    sharedAdded.current = true;
    add(shared, false);
  });
  useEffect(() => addShared(), []);

  /** Takes over a paste with an image and no plain text; text pastes go through unchanged. */
  function paste(event: ClipboardEvent<HTMLElement>): void {
    const { clipboardData } = event;
    const files = Array.from(clipboardData.files).filter((file) => file.type.startsWith("image/"));
    if (clipboardData.getData("text/plain")) return;
    if (files.length === 0) {
      if (clipboardData.types.length === 0 && isDesktopApp() && platformName() === "Linux") {
        setError(null);
        add(
          invoke<ArrayBuffer>("clipboard_image").then((bytes) =>
            bytes.byteLength ? new File([bytes], "clipboard.png", { type: "image/png" }) : null,
          ),
          true,
        );
      }
      return;
    }
    event.preventDefault();
    setError(null);
    for (const file of files) add(file, true);
  }

  async function pick(): Promise<void> {
    setError(null);
    setPicking(true);
    try {
      const file = await pickImage();
      if (file) add(file, false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setPicking(false);
    }
  }

  function remove(name: string): void {
    change(latest.current.filter((listed) => listed !== name));
  }

  /** The list once every pasted image is stored. */
  async function settled(): Promise<readonly string[]> {
    await writes.current;
    return latest.current;
  }

  return { attachments, error, paste, pick, picking, remove, settled, writing };
}
