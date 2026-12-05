import { useEffect, useRef, useState } from "react";
import { notify, type Toast } from "../core/notifications";
import "./notifications.css";

const ICONS: Record<string, string> = {
  success: "\uf00c", // checkmark
  info: "\uf05a", // info-circle
  warning: "\uf071", // exclamation-triangle
  error: "\uf06a", // exclamation-circle
};

export const TOAST_FADE_MS = 180;

interface RenderedToast extends Toast {
  closing?: boolean;
}

const reducedMotion = () =>
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false;

export function Notifications() {
  const [items, setItems] = useState<RenderedToast[]>(() => notify.toasts.map((t) => ({ ...t })));
  const containerRef = useRef<HTMLDivElement>(null);
  const priorFocusRef = useRef<HTMLElement | null>(null);
  const announcedRef = useRef<Set<string>>(new Set());
  const exitTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    const timers = exitTimers.current;
    const unsub = notify.subscribe(() => {
      const active = notify.toasts;
      const activeIds = new Set(active.map((t) => t.id));
      const fadeMs = reducedMotion() ? 0 : TOAST_FADE_MS;

      for (const t of active) {
        if (!announcedRef.current.has(t.id)) {
          announcedRef.current.add(t.id);
          const doc = document as Document & { ariaNotify?: (msg: string) => void };
          if (typeof doc.ariaNotify === "function") {
            doc.ariaNotify(t.action ? `${t.text}. Actions available` : t.text);
          }
        }
      }

      if (fadeMs === 0) {
        for (const tm of timers.values()) {
          clearTimeout(tm);
        }
        timers.clear();
        setItems(active.map((t) => ({ ...t })));
        return;
      }

      setItems((prev) => {
        const next: RenderedToast[] = [];
        const seen = new Set<string>();
        for (const old of prev) {
          const live = active.find((a) => a.id === old.id);
          if (live) {
            seen.add(live.id);
            next.push({ ...live, closing: false });
          } else {
            next.push({ ...old, closing: true });
            if (!timers.has(old.id)) {
              const id = old.id;
              timers.set(
                id,
                setTimeout(() => {
                  timers.delete(id);
                  announcedRef.current.delete(id);
                  setItems((cur) => cur.filter((x) => x.id !== id));
                }, fadeMs),
              );
            }
          }
        }
        for (const a of active) {
          if (!seen.has(a.id) && !activeIds.has("")) {
            next.push({ ...a, closing: false });
          }
        }
        return next;
      });
    });
    return () => {
      unsub();
      for (const tm of timers.values()) {
        clearTimeout(tm);
      }
      timers.clear();
    };
  }, []);

  const dismissToast = (id: string, wasFocused: boolean) => {
    notify.dismiss(id);
    if (!wasFocused) {
      return;
    }
    const remaining = notify.toasts;
    requestAnimationFrame(() => {
      if (remaining.length > 0) {
        const nextBtn = containerRef.current?.querySelector<HTMLButtonElement>(
          ".notification-toast:not(.toast-closing) .toast-close",
        );
        if (nextBtn) {
          nextBtn.focus();
          return;
        }
      }
      if (priorFocusRef.current && priorFocusRef.current.isConnected) {
        priorFocusRef.current.focus();
      }
    });
  };

  return (
    <div ref={containerRef} className="notifications-container" aria-live="polite" role="region" aria-label="Notifications">
      {items.map((t) => (
        <div
          key={t.id}
          data-toast-id={t.id}
          className={`notification-toast toast-${t.kind}${t.closing ? " toast-closing" : ""}`}
          role={t.kind === "error" || t.kind === "warning" ? "alert" : "status"}
          onMouseEnter={() => notify.pause(t.id)}
          onMouseLeave={(e) => {
            if (!e.currentTarget.contains(document.activeElement)) {
              notify.resume(t.id);
            }
          }}
          onFocus={(e) => {
            if (!containerRef.current?.contains(e.relatedTarget as Node | null) && e.relatedTarget instanceof HTMLElement) {
              priorFocusRef.current = e.relatedTarget;
            }
            notify.pause(t.id);
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null) && !e.currentTarget.matches(":hover")) {
              notify.resume(t.id);
            }
          }}
          onClick={(e) => {
            if (!t.closing) {
              dismissToast(t.id, e.currentTarget.contains(document.activeElement));
            }
          }}
          title="Click to dismiss"
        >
          <span className="toast-icon" aria-hidden="true">
            {ICONS[t.kind] || ICONS.info}
          </span>
          <span className="toast-body">{t.text}</span>
          {t.action && (
            <button
              type="button"
              className="toast-action"
              onClick={(e) => {
                e.stopPropagation();
                if (!t.closing) {
                  dismissToast(t.id, e.currentTarget.contains(document.activeElement));
                  t.action?.run();
                }
              }}
            >
              {t.action.label}
            </button>
          )}
          <button
            type="button"
            className="toast-close"
            onClick={(e) => {
              e.stopPropagation();
              if (!t.closing) {
                dismissToast(t.id, true);
              }
            }}
            aria-label="Dismiss notification"
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
