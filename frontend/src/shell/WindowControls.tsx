import { useEffect, useState, type MouseEvent } from "react";
import { backend } from "../core/backend";
import { isMac } from "../core/keymap";
import { isRemoteMode } from "../core/nativeBridge";

const NO_DRAG_SELECTOR = "button, [role='tab'], input, .titlebar-tools, .win-controls, .titlebar-peek";

export function showWindowControls(mac = isMac, remote = isRemoteMode()): boolean {
  return !mac && !remote;
}

export function onTitlebarDoubleClick(e: MouseEvent<HTMLElement>): void {
  if (!showWindowControls()) {
    return;
  }
  const target = e.target as Element | null;
  if (target && target.closest(NO_DRAG_SELECTOR)) {
    return;
  }
  void backend.toggleMaximiseWindow().catch(() => {});
}

// Custom minimise / maximise / close buttons for frameless Windows and Linux windows.
export function WindowControls() {
  const [maximised, setMaximised] = useState(false);
  const visible = showWindowControls();

  useEffect(() => {
    if (!visible) {
      return;
    }
    let alive = true;
    const sync = () => {
      void backend
        .isMaximisedWindow()
        .then((m) => {
          if (alive) {
            setMaximised(m);
          }
        })
        .catch(() => {});
    };
    sync();
    const off = backend.onWindowMaximised((m) => {
      if (alive) {
        setMaximised(m);
      }
    });
    window.addEventListener("resize", sync);
    return () => {
      alive = false;
      off();
      window.removeEventListener("resize", sync);
    };
  }, [visible]);

  if (!visible) {
    return null;
  }

  return (
    <div className="win-controls" role="group" aria-label="Window controls">
      <button
        type="button"
        className="win-btn"
        aria-label="Minimize"
        title="Minimize"
        tabIndex={-1}
        onClick={() => void backend.minimiseWindow().catch(() => {})}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M1 5h8" stroke="currentColor" strokeWidth="1" fill="none" />
        </svg>
      </button>
      <button
        type="button"
        className="win-btn"
        aria-label={maximised ? "Restore" : "Maximize"}
        title={maximised ? "Restore" : "Maximize"}
        tabIndex={-1}
        onClick={() => void backend.toggleMaximiseWindow().catch(() => {})}
      >
        {maximised ? (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M3 3V1.5h5.5V7H7" stroke="currentColor" strokeWidth="1" fill="none" />
            <rect x="1.5" y="3" width="5.5" height="5.5" stroke="currentColor" strokeWidth="1" fill="none" />
          </svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <rect x="1.5" y="1.5" width="7" height="7" stroke="currentColor" strokeWidth="1" fill="none" />
          </svg>
        )}
      </button>
      <button
        type="button"
        className="win-btn close"
        aria-label="Close"
        title="Close"
        tabIndex={-1}
        onClick={() => void backend.requestCloseWindow().catch(() => {})}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M1.5 1.5l7 7M8.5 1.5l-7 7" stroke="currentColor" strokeWidth="1" fill="none" />
        </svg>
      </button>
    </div>
  );
}
