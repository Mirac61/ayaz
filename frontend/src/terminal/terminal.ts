// The terminal provider for panes and the bottom panel. xterm.js on a Wails "pty" stream (ADR-0013) lives in xterm.ts and
// loads with the first terminal; everything here stays small enough for the start chunk.
import type { Terminal } from "@xterm/xterm";
import { notify } from "../core/notifications";
import { settings } from "../core/settings";

// "terminal": keys go to the shell (nvim's terminal mode); "normal": scrollback, search, copy (Ctrl-\ Ctrl-n).
export type TermMode = "terminal" | "normal";

export interface TermOptions {
  // S6: no difference on macOS, so WebGL there (less main-thread work); DOM on Linux until measured on Hyprland.
  // ?renderer=dom forces DOM, E2E needs it (WebGL draws to a canvas, no text to assert on).
  renderer?: "dom" | "webgl";
  ws?: string; // workspace ID: start in its root; none = home
  cmd?: string; // run this instead of an interactive shell, e.g. "lazygit"
  // changes to the environment, null removes; not part of the command line, where its values would show
  env?: Record<string, string | null>;
  dir?: string; // start here instead of the workspace root (a folder the shell of another terminal had cd'ed to)
  onExit?(): void;
  title?: string; // the tab's name instead of the command
  onExitCode?(code: number): void; // the command's exit code (-1: none), just before onExit
  onOpen?(h: TermHandle): void; // the pane has made the terminal (the agent's commands read it)
  onOpenFile?(path: string, line: number, col?: number, cwd?: string): void; // a click on path:line:col in the output
  onOutput?(text: string): void; // at exit, everything it printed (scrollback included), for tasks' problem lines
  onLiveOutput?(text: string): void; // while running, debounced live output for watchers
  onMode?(m: TermMode): void;
  windowMs?: number; // batching knobs, Spike S6
  maxBytes?: number;
}

export interface TermHandle {
  term: Terminal;
  ws: WebSocket;
  ready: Promise<void>; // the stream is open and the shell is starting
  input(data: string): void;
  text(): string; // everything on screen and in the scrollback
  cwd(): string; // where the shell says it is (OSC 7), "" until it says
  setMode(m: TermMode): void;
  focus(): void;
  setFont(): void; // takes font and size from settings again
  // WebGL on or off: a terminal nobody sees gives its canvas and glyph atlas back
  gpu(on: boolean): void;
  dispose(): void;
}

// Zoom with a terminal focused changes this many px on top of the terminal's size, for every terminal.
const ZOOM_KEY = "ayaz.termZoom";
export function termZoom(): number {
  try {
    const z = Number(localStorage.getItem(ZOOM_KEY));
    return Number.isInteger(z) && z >= -6 && z <= 24 ? z : 0;
  } catch {
    return 0; // storage blocked
  }
}
export function setTermZoom(z: number) {
  try {
    localStorage.setItem(ZOOM_KEY, String(Math.min(24, Math.max(-6, z))));
  } catch {
    /* a convenience */
  }
}
// settings.json's terminalFontSize (else fontSize), plus the terminal zoom.
export const termFontSize = () => Math.max(6, (settings().terminalFontSize ?? settings().fontSize) + termZoom());

// Returns at once; xterm loads behind it. Calls made before that wait for it in order, `term` and `ws` exist after `ready`.
export function openTerminal(el: HTMLElement, opts: TermOptions = {}): TermHandle {
  let impl: TermHandle | undefined;
  let gone = false;
  // The mode xterm starts in; a pane shown right away reads it.
  el.dataset.mode = "terminal";
  const loaded = import("./xterm").then(({ openXterm }) => {
    if (!gone) {
      impl = openXterm(el, opts);
    }
    return impl;
  });
  const ready = loaded.then((h) => {
    if (!h) {
      throw new Error("terminal closed before it opened");
    }
    return h.ready;
  });
  // A stream that failed rejects `ready`; whoever awaits it handles that, the calls below don't need to.
  ready.catch(() => {});
  // xterm didn't load or open: say so and leave the way an ended shell does, so no blank terminal stays behind.
  loaded.catch((e) => {
    if (!gone) {
      notify.fail(`Terminal failed to start: ${e instanceof Error ? e.message : String(e)}`);
      opts.onExit?.();
    }
  });
  // At once when xterm is there, else in the order the calls came.
  // Once disposed, nothing reaches xterm any more (a late focus() or gpu() would touch a disposed Terminal).
  const later = (f: (h: TermHandle) => void) =>
    gone
      ? undefined
      : impl
        ? f(impl)
        : void loaded.then(
            (h) => h && !gone && f(h),
            () => {},
          );
  const need = <K extends "term" | "ws">(k: K): TermHandle[K] => {
    if (!impl) {
      throw new Error(`terminal.${k} is there after ready`);
    }
    return impl[k];
  };
  return {
    get term() {
      return need("term");
    },
    get ws() {
      return need("ws");
    },
    ready: ready as Promise<void>,
    // Input waits for the shell, not just for xterm: nothing is sent before the config frame, so it would be lost.
    input: (data) =>
      void ready.then(
        () => impl?.input(data),
        () => {},
      ),
    text: () => impl?.text() ?? "",
    cwd: () => impl?.cwd() ?? "",
    setMode: (m) => later((h) => h.setMode(m)),
    focus() {
      if (gone) {
        return;
      }
      if (impl) {
        return impl.focus();
      }
      // While xterm loads, the user may go elsewhere; focusing then would take their next keys.
      const before = document.activeElement;
      let clickedAway = false;
      const onDown = (e: Event) => (clickedAway ||= !el.contains(e.target as Node));
      document.addEventListener("pointerdown", onDown, true);
      void loaded
        .then(
          (h) => {
            const now = document.activeElement;
            if (h && !clickedAway && (now === before || now === document.body || el.contains(now))) {
              h.focus();
            }
          },
          () => {},
        )
        .finally(() => document.removeEventListener("pointerdown", onDown, true));
    },
    setFont: () => later((h) => h.setFont()),
    gpu: (on) => later((h) => h.gpu(on)),
    dispose() {
      gone = true;
      impl?.dispose();
      delete el.dataset.mode;
    },
  };
}
