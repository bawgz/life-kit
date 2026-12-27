import { useSyncExternalStore } from "react";

let updated = false;
const listeners = new Set<() => void>();

/** Saves the app itself on the device, so it opens without signal. See sw.template.js. */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  const sw = navigator.serviceWorker;
  let hadVersion = sw.controller != null;
  sw.addEventListener("controllerchange", () => {
    if (hadVersion) {
      updated = true;
      for (const fn of listeners) fn();
    }
    hadVersion = true; // the first install isn't an update
  });
  sw.register("/sw.js")
    .then((reg) => {
      // An installed app can stay open for days without a page load.
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") reg.update().catch(() => {});
      });
    })
    .catch(() => {
      /* the app still works, just not offline */
    });
}

/** True once a newer version is saved and a reload will show it. */
export const useAppUpdated = (): boolean =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => updated
  );
