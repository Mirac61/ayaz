// One width for both sidebars: the file tree's and the settings categories'. Dragged by its edge, reset by a double
// click, remembered across windows and restarts, so the two windows line up.
import { useEffect, useState } from "react";

export const SIDEBAR_W = 248; // px; the width both sidebars start with and return to on a double click
export const SIDEBAR_KEY = "ayaz.sidebarWidth";
export const SIDEBAR_CLOSE = 100; // dragging the file tree's edge below this width closes the tree
export const clampSidebar = (w: number) => (Number.isFinite(w) ? Math.round(Math.min(640, Math.max(160, w))) : SIDEBAR_W);

// The width, kept in localStorage. A window reads it at start; each drag is remembered for the next one.
export function useSidebarWidth(): [number, (w: number) => void] {
  const [width, setWidth] = useState(() => {
    try {
      return clampSidebar(Number(localStorage.getItem(SIDEBAR_KEY)) || SIDEBAR_W);
    } catch {
      return SIDEBAR_W;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_KEY, String(width));
    } catch {
      /* a convenience */
    }
  }, [width]);
  return [width, setWidth];
}
