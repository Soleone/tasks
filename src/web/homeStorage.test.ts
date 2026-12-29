import { afterEach, expect, test, vi } from "vite-plus/test";
import type { HomeSnapshot } from "./homeSnapshot";

const SNAPSHOT: HomeSnapshot = { nextIno: 1, releasedInos: [], entries: [] };

function stubIndexedDB(): void {
  const values = new Map<unknown, unknown>();
  const request = <T>(result: T) => {
    const req = { result, error: null, onsuccess: null as (() => void) | null, onerror: null };
    queueMicrotask(() => req.onsuccess?.());
    return req;
  };
  const objectStore = {
    get: (key: unknown) => request(values.get(key)),
    put: (value: unknown, key: unknown) => {
      values.set(key, value);
      return request(key);
    },
  };
  const db = {
    createObjectStore: () => objectStore,
    transaction: () => ({ objectStore: () => objectStore }),
  };
  vi.stubGlobal("indexedDB", { open: () => request(db) });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

test("platform.open-workspace: saveHome requests persistent storage once without blocking", async () => {
  stubIndexedDB();
  const persist = vi.fn(() => new Promise<boolean>(() => {}));
  vi.stubGlobal("navigator", { storage: { persist } });

  const { loadHome, saveHome } = await import("./homeStorage");
  await saveHome(SNAPSHOT);
  await saveHome(SNAPSHOT);

  expect(persist).toHaveBeenCalledTimes(1);
  expect(await loadHome()).toEqual(SNAPSHOT);
});

test("platform.open-workspace: saveHome ignores rejected or unavailable persistent storage", async () => {
  stubIndexedDB();
  const persist = vi.fn(() => Promise.reject(new Error("denied")));
  vi.stubGlobal("navigator", { storage: { persist } });

  const first = await import("./homeStorage");
  await expect(first.saveHome(SNAPSHOT)).resolves.toBeUndefined();
  expect(persist).toHaveBeenCalledTimes(1);

  vi.resetModules();
  stubIndexedDB();
  vi.stubGlobal("navigator", {});

  const second = await import("./homeStorage");
  await expect(second.saveHome(SNAPSHOT)).resolves.toBeUndefined();
});
