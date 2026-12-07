// Reactive notification store for floating Noice-style toasts.
export type ToastKind = "info" | "success" | "warning" | "error";

export interface ToastAction {
  label: string;
  run(): void;
}

export interface Toast {
  id: string;
  text: string;
  kind: ToastKind;
  duration: number; // ms, 0 = sticky
  timestamp: number;
  action?: ToastAction;
  key?: string; // optional slot key (e.g. "settings.json") so updates replace in place and clear when fixed
}

type Listener = () => void;
const listeners = new Set<Listener>();
let toasts: Toast[] = [];
let nextId = 1;

interface TimerState {
  handle: ReturnType<typeof setTimeout> | null;
  remaining: number;
  startedAt: number;
}
const timers = new Map<string, TimerState>();

function clearTimer(id: string) {
  const s = timers.get(id);
  if (s?.handle !== null && s?.handle !== undefined) {
    clearTimeout(s.handle);
  }
  timers.delete(id);
}

function scheduleTimer(id: string, ms: number) {
  const prev = timers.get(id);
  if (prev?.handle !== null && prev?.handle !== undefined) {
    clearTimeout(prev.handle);
  }
  const handle = setTimeout(() => {
    timers.delete(id);
    notify.dismiss(id);
  }, ms);
  timers.set(id, { handle, remaining: ms, startedAt: Date.now() });
}

export const notify = {
  say(text: string, duration = 3200, action?: ToastAction) {
    return this.add({ text, kind: "success", duration, action });
  },
  info(text: string, duration = 3200, action?: ToastAction) {
    return this.add({ text, kind: "info", duration, action });
  },
  warn(text: string, duration = 4500, action?: ToastAction) {
    return this.add({ text, kind: "warning", duration, action });
  },
  fail(text: string, duration = 5500, action?: ToastAction, key?: string) {
    return this.add({ text, kind: "error", duration, action, key });
  },
  add(t: { text: string; kind: ToastKind; duration?: number; action?: ToastAction; key?: string }): string {
    const nextDuration = t.duration ?? 3200;
    // A keyed slot (config/swap error) or the same message again updates in place instead of stacking copies.
    const same = toasts.find((x) => (t.key ? x.key === t.key : x.text === t.text && x.kind === t.kind));
    if (same) {
      same.text = t.text;
      same.kind = t.kind;
      same.duration = t.key ? nextDuration : same.duration === 0 || nextDuration === 0 ? 0 : nextDuration;
      same.timestamp = Date.now();
      same.action = t.action;
      if (same.duration === 0) {
        clearTimer(same.id);
      } else {
        const prev = timers.get(same.id);
        if (prev && prev.handle === null) {
          prev.remaining = same.duration;
          prev.startedAt = Date.now();
        } else {
          clearTimer(same.id);
          scheduleTimer(same.id, same.duration);
        }
      }
      emit();
      return same.id;
    }
    const id = `toast-${++nextId}`;
    const toast: Toast = {
      id,
      text: t.text,
      kind: t.kind,
      duration: nextDuration,
      timestamp: Date.now(),
      action: t.action,
      key: t.key,
    };
    // Over the cap of 5 the oldest timed toast goes; sticky ones stay, they are the important ones.
    let next = [...toasts, toast];
    while (next.length > 5) {
      const drop = next.find((x) => x.duration > 0 && x.id !== id);
      if (!drop) {
        break;
      }
      clearTimer(drop.id);
      next = next.filter((x) => x !== drop);
    }
    toasts = next;
    emit();
    if (toast.duration > 0) {
      scheduleTimer(id, toast.duration);
    }
    return id;
  },
  pause(id: string) {
    const s = timers.get(id);
    if (!s || s.handle === null) {
      return;
    }
    clearTimeout(s.handle);
    const elapsed = Math.max(0, Date.now() - s.startedAt);
    s.handle = null;
    s.remaining = Math.max(400, s.remaining - elapsed);
  },
  resume(id: string) {
    const s = timers.get(id);
    if (!s || s.handle !== null) {
      return;
    }
    scheduleTimer(id, s.remaining);
  },
  dismiss(id: string) {
    clearTimer(id);
    const before = toasts.length;
    toasts = toasts.filter((t) => t.id !== id);
    if (toasts.length !== before) {
      emit();
    }
  },
  dismissKey(key: string) {
    const found = toasts.find((t) => t.key === key);
    if (found) {
      this.dismiss(found.id);
    }
  },
  clear() {
    for (const id of timers.keys()) {
      clearTimer(id);
    }
    toasts = [];
    emit();
  },
  subscribe(fn: Listener) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
  get toasts() {
    return toasts;
  },
};

function emit() {
  for (const fn of listeners) {
    fn();
  }
}
