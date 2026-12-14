import { useEffect, useRef, useState, type ReactNode } from "react";
import { CircleCheck, CircleX, Info, TriangleAlert, X } from "lucide-react";
import { notify, type Toast } from "../core/notifications";
import "./notifications.css";

const ICONS: Record<string, ReactNode> = {
  success: <CircleCheck />,
  info: <Info />,
  warning: <TriangleAlert />,
  error: <CircleX />,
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
  const exitTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    const timers = exitTimers.current;
    const unsub = notify.subscribe(() => {
      const active = notify.toasts;
      const fadeMs = reducedMotion() ? 0 : TOAST_FADE_MS;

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
                  setItems((cur) => cur.filter((x) => x.id !== id));
                }, fadeMs),
              );
            }
          }
        }
        for (const a of active) {
          if (!seen.has(a.id)) {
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
    const activeBefore = document.activeElement;
    notify.dismiss(id);
    if (!wasFocused) {
      return;
    }
    const remaining = notify.toasts;
    requestAnimationFrame(() => {
      // Do not steal focus if a toast action already moved it to another element outside the container.
      const active = document.activeElement;
      if (active && active !== document.body && active !== activeBefore && !containerRef.current?.contains(active)) {
        priorFocusRef.current = null;
        return;
      }
      if (remaining.length > 0) {
        const nextBtn = containerRef.current?.querySelector<HTMLButtonElement>(
          ".notification-toast:not(.toast-closing) .toast-close",
        );
        if (nextBtn) {
          nextBtn.focus();
          return;
        }
      }
      const prior = priorFocusRef.current;
      priorFocusRef.current = null; // a stale target must not steal focus from a later mouse click
      if (prior?.isConnected) {
        prior.focus();
      }
    });
  };

  return (
    <div ref={containerRef} className="notifications-container" role="region" aria-label="Notifications">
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
          title="Click to close"
        >
          <span className="toast-icon" aria-hidden="true">
            {ICONS[t.kind] ?? ICONS.info}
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
                dismissToast(t.id, e.currentTarget.contains(document.activeElement));
              }
            }}
            aria-label="Dismiss notification"
          >
            <X />
          </button>
          {t.duration > 0 && <span key={t.timestamp} className="toast-time" style={{ animationDuration: `${t.duration}ms` }} />}
        </div>
      ))}
    </div>
  );
}
