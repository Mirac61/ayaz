import { Copy, FolderOpen, PanelTopClose } from "lucide-react";
import type { ReactNode } from "react";
import { diff } from "../core/buffers";
import { revealLabel } from "../core/keymap";
import { isRemoteMode } from "../core/nativeBridge";
import type { MenuItem } from "../ui/ui";
import { COMPONENT } from "../core/viewers";
import type { Editors } from "./editors";
import { useStatus } from "./status";

export function previewKindForPath(fromPath: string | undefined): "svg" | "html" | "markdown" {
  if (fromPath && /\.svg$/i.test(fromPath)) {
    return "svg";
  }
  if (fromPath && /\.html?$/i.test(fromPath)) {
    return "html";
  }
  return "markdown";
}

export async function restoreSwap(ed: Editors, path: string, text: string) {
  await ed.open(path);
  const buf = ed.buffers.get(path) ?? (await ed.buffers.open(path));
  const b = await ed.edit(path, [diff(buf.state.doc.toString(), text)]);
  if (!b.mtime) {
    // the file is not on disk: the swap is the only sign that it was created, even when it is empty
    b.pendingCreate = true;
  }
  ed.buffers.adoptSwap(b);
}

// A native button turns Space into a click itself; the key sequencer must not swallow it.
export const nativeActivation = (target: Element | null, key: string) => key === "<Space>" && !!target?.closest?.("button");

// Subscribes to native application menu bar command dispatches (app/menu.go).
export function listenMenuCommands(
  target: Pick<EventTarget, "addEventListener" | "removeEventListener">,
  run: (id: string) => unknown,
  onError: (err: unknown) => void,
): () => void {
  const on = (e: Event) => {
    const id = (e as CustomEvent<unknown>).detail;
    if (typeof id === "string" && id) {
      void new Promise((done) => done(run(id))).catch(onError);
    }
  };
  target.addEventListener("ayaz:command", on);
  return () => target.removeEventListener("ayaz:command", on);
}

// The agent panel follows the cursor; subscribing here keeps Workbench itself out of the per-keystroke updates.
export function AgentLooking({ children }: { children(looking: string, selected: string): ReactNode }) {
  const s = useStatus();
  const looking =
    s.path && !s.path.startsWith("/") && !s.path.includes("://") ? `${s.path.slice(s.path.lastIndexOf("/") + 1)}:${s.line}` : "";
  return <>{children(looking, s.selected ?? "")}</>;
}

// The start page shows over an empty, untouched editor; typing into it (a new line or column) hides it.
export function WhenBlank({ children }: { children: ReactNode }) {
  const s = useStatus();
  return s.path === null && s.lines === 1 && s.col === 1 ? <>{children}</> : null;
}

// A Live Preview tab names its component file: path actions use the file, not the component:// URL.
export function tabMenuFile(path: string): string {
  return path.startsWith(COMPONENT) ? path.slice(COMPONENT.length) : path;
}

export function fileTabMenuItems(ops: { closeOthers: () => void; copyPath?: () => void; reveal?: () => void }): MenuItem[] {
  const items: MenuItem[] = [
    {
      label: "Close others",
      icon: <PanelTopClose />,
      run: ops.closeOthers,
    },
  ];
  // a tab that is not a file (Marketplace, Settings) has no path to copy or reveal
  if (ops.copyPath) {
    items.push({
      label: "Copy relative path",
      icon: <Copy />,
      sep: true,
      run: ops.copyPath,
    });
  }
  if (ops.reveal) {
    items.push({
      label: revealLabel(),
      icon: <FolderOpen />,
      disabled: isRemoteMode(),
      run: ops.reveal,
    });
  }
  return items;
}
