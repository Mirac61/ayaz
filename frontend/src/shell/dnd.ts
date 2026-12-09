// Drag a file (tree row or tab) onto a pane, like VS Code or Zed: the middle opens it there, an edge splits that side.
// Plain mouse events, not HTML5 drag and drop: the webview's file-drop handling (EnableFileDrop) would swallow those.
export type Zone = "center" | "left" | "right" | "top" | "bottom";
type Drop = (path: string, pane: number, zone: Zone, fromPane: number) => void;
type TreeDrop = (from: string, toDir: string, isDir?: boolean) => void;

const EDGE = 0.15; // share of the pane's width or height that counts as its edge (15% split threshold)
const THRESHOLD = 6; // px the pointer moves before a press becomes a drag, so plain clicks still click

let onDrop: Drop = () => {};
export const setDropHandler = (f: Drop) => {
  onDrop = f;
};
let onTreeDrop: TreeDrop = () => {};
export const setTreeDropHandler = (f: TreeDrop) => {
  onTreeDrop = f;
};
export const dropInTree: TreeDrop = (from, toDir, isDir) => onTreeDrop(from, toDir, isDir);

export function canDropInDir(src: string, isDir: boolean, dir: string): boolean {
  const parent = src.includes("/") ? src.slice(0, src.lastIndexOf("/")) : "";
  return (
    !!src &&
    !src.includes("://") &&
    !src.startsWith("/") &&
    dir !== parent &&
    (!isDir || (dir !== src && !dir.startsWith(src + "/")))
  );
}

export function zoneAt(
  r: { left: number; top: number; width: number; height: number },
  x: number,
  y: number,
  isTabbar = false,
): Zone {
  if (isTabbar) {
    return "center";
  }
  const fx = (x - r.left) / r.width,
    fy = (y - r.top) / r.height;
  const near: [Zone, number][] = [
    ["left", fx],
    ["right", 1 - fx],
    ["top", fy],
    ["bottom", 1 - fy],
  ];
  const [zone, d] = near.reduce((a, b) => (b[1] < a[1] ? b : a));
  return d < EDGE ? zone : "center";
}

// The part of the pane's rect that the drop would fill.
function zoneRect(r: { left: number; top: number; width: number; height: number }, z: Zone) {
  const w = z === "left" || z === "right" ? r.width / 2 : r.width,
    h = z === "top" || z === "bottom" ? r.height / 2 : r.height;
  return {
    left: z === "right" ? r.left + r.width / 2 : r.left,
    top: z === "bottom" ? r.top + r.height / 2 : r.top,
    width: w,
    height: h,
  };
}

export function isTreeFileDrag(fromPane: number, fromTree: boolean) {
  return fromPane === -1 && fromTree;
}

export function startDrag(
  down: { clientX: number; clientY: number; button: number },
  path: string,
  fromPane = -1,
  termTitle?: string,
  isDir = false,
  fromTree = false,
) {
  if (down.button !== 0) {
    return;
  }
  let ghost: HTMLElement | null = null,
    mark: HTMLElement | null = null,
    dropEl: HTMLElement | null = null;
  let hit: { pane: number; zone: Zone } | null = null;
  let lastX = down.clientX,
    lastY = down.clientY;
  // Same [data-file-drop-target] + .file-drop-target-active contract Wails uses for macOS Finder drops.
  const setDropEl = (el: HTMLElement | null) => {
    if (el !== dropEl) {
      dropEl?.classList.remove("file-drop-target-active");
      el?.classList.add("file-drop-target-active");
      dropEl = el;
    }
  };
  const end = () => {
    window.removeEventListener("mousemove", move, true);
    window.removeEventListener("mouseup", up, true);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("blur", onBlur, true);
    window.removeEventListener("scroll", onScroll, true);
    setDropEl(null);
    ghost?.remove();
    mark?.remove();
    document.body.classList.remove("dragging");
  };
  const updateTarget = (x: number, y: number) => {
    if (!ghost) {
      return;
    }
    const under = document.elementFromPoint(x, y);
    const el = isDir ? null : under?.closest<HTMLElement>("[data-pane], [data-group]");
    if (el) {
      setDropEl(null);
      const paneId = Number(el.dataset.pane ?? el.dataset.group); // a tab group in the title bar stands for its pane
      const isTabbar = !!under?.closest(".tabbar, .panel-head, .pane-name");
      const r = el.getBoundingClientRect();
      const effectiveRect = { left: r.left, top: r.top, width: r.width, height: r.height };

      // Dragging the panel's only terminal closes the panel on drop,
      // so expand the preview rectangle to show the full final layout of the pane.
      if (fromPane === -1 && document.querySelectorAll(".panel-head .tab").length < 2) {
        const panelEl = document.querySelector(".panel:not([hidden])") as HTMLElement | null;
        if (panelEl && paneId !== -1) {
          const pr = panelEl.getBoundingClientRect();
          if (pr.top >= r.bottom - 8) {
            effectiveRect.height = pr.bottom - r.top;
          } else if (pr.left >= r.right - 8) {
            effectiveRect.width = pr.right - r.left;
          } else if (pr.bottom <= r.top + 8) {
            effectiveRect.top = pr.top;
            effectiveRect.height = r.bottom - pr.top;
          }
        }
      }

      const zone = zoneAt(effectiveRect, x, y, isTabbar);
      hit = { pane: paneId, zone };
      mark!.hidden = false;
      const zr = zoneRect(effectiveRect, zone);
      Object.assign(mark!.style, {
        left: `${zr.left}px`,
        top: `${zr.top}px`,
        width: `${zr.width}px`,
        height: `${zr.height}px`,
      });
    } else {
      hit = null;
      mark!.hidden = true;
      const t = isTreeFileDrag(fromPane, fromTree) ? (under?.closest<HTMLElement>("[data-file-drop-target]") ?? null) : null;
      setDropEl(t?.dataset.dropDir !== undefined && canDropInDir(path, isDir, t.dataset.dropDir) ? t : null);
    }
  };
  const onScroll = () => {
    // Virtualized trees unmount rows under the pointer during scroll; re-hit-test so the drop target stays accurate.
    updateTarget(lastX, lastY);
  };
  const move = (e: MouseEvent) => {
    lastX = e.clientX;
    lastY = e.clientY;
    if (!ghost) {
      if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < THRESHOLD) {
        return;
      }
      const title = termTitle ? termTitle : path.startsWith("term://") ? path.slice(7) : path.slice(path.lastIndexOf("/") + 1);
      ghost = Object.assign(document.createElement("div"), { className: "drag-ghost", textContent: title });
      mark = Object.assign(document.createElement("div"), { className: "drop-zone" });
      document.body.append(ghost, mark);
      document.body.classList.add("dragging");
      window.getSelection()?.removeAllRanges();
    }
    ghost.style.transform = `translate(${e.clientX + 12}px, ${e.clientY + 12}px)`;
    updateTarget(e.clientX, e.clientY);
  };
  const up = (e: MouseEvent) => {
    const was = ghost !== null;
    if (was) {
      updateTarget(e.clientX || lastX, e.clientY || lastY);
    }
    const h = hit,
      dir = dropEl?.dataset.dropDir;
    end();
    if (!was) {
      return;
    }
    // The mouseup of a drag would click the row it started on and open the file there.
    const swallow = (ev: MouseEvent) => {
      ev.stopPropagation();
      ev.preventDefault();
    };
    window.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", swallow, true), 0);
    if (h) {
      onDrop(path, h.pane, h.zone, fromPane);
    } else if (dir !== undefined) {
      dropInTree(path, dir, isDir);
    }
  };
  const cancel = () => {
    hit = null;
    setDropEl(null);
    end();
  };
  // Only the window losing focus cancels: capturing, this also sees every element that blurs, such as the terminal
  // the press just took the focus from.
  const onBlur = (e: FocusEvent) => {
    if (e.target === window) {
      cancel();
    }
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      cancel();
    }
  };
  window.addEventListener("mousemove", move, true);
  window.addEventListener("mouseup", up, true);
  window.addEventListener("keydown", key, true);
  window.addEventListener("blur", onBlur, true);
  window.addEventListener("scroll", onScroll, true);
}
