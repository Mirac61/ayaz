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
  fail(text: string, duration = 5500, action?: ToastAction) {
    return this.add({ text, kind: "error", duration, action });
  },
  add(t: { text: string; kind: ToastKind; duration?: number; action?: ToastAction }): string {
    // The same message again restarts the one on screen instead of stacking a copy.
    const same = toasts.find((x) => x.text === t.text && x.kind === t.kind);
    if (same) {
      clearTimer(same.id);
      if (same.duration > 0) {
        scheduleTimer(same.id, same.duration);
      }
      return same.id;
    }
    const id = `toast-${++nextId}`;
    const toast: Toast = {
      id,
      text: t.text,
      kind: t.kind,
      duration: t.duration ?? 3200,
      timestamp: Date.now(),
      action: t.action,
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
