import { useSyncExternalStore } from "react";
import type { Status } from "./editors";

// The status line changes on every cursor move, i.e. on almost every keystroke. Keeping it outside Workbench's state
// means only the components that show it re-render, not the tree, the tabs and the whole shell around them.
let current: Status = { pane: 1, path: null, dirty: false, mode: "normal", line: 1, col: 1, lines: 1 };
const listeners = new Set<() => void>();

export const statusNow = () => current;

export function setStatus(next: Status) {
  current = next;
  for (const listener of listeners) {
    listener();
  }
}

// Before another folder's Workbench mounts: nothing of the old one may show on its first frame.
export const resetStatus = () => setStatus({ pane: 1, path: null, dirty: false, mode: "normal", line: 1, col: 1, lines: 1 });

export const subscribeStatus = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useStatus = (): Status => useSyncExternalStore(subscribeStatus, statusNow);

// Selectors that return primitives: React bails out when the value did not change, so the shell re-renders on a file
// switch or a focus change, not on line and column.
export const useStatusPane = (): number => useSyncExternalStore(subscribeStatus, () => current.pane);
export const useStatusPath = (): string | null => useSyncExternalStore(subscribeStatus, () => current.path);
