export type ConnectionState = "connected" | "reconnecting" | "disconnected";

export interface ReconnectOptions {
  ping: () => Promise<unknown>;
  onRetry?: () => Promise<unknown> | void;
  maxDurationMs?: number;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
}

type StateListener = (state: ConnectionState) => void;
type ReconnectListener = () => void;

export class ReconnectManager {
  private state: ConnectionState = "connected";
  private stateListeners = new Set<StateListener>();
  private reconnectListeners = new Set<ReconnectListener>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private deadline = 0;
  private backoff = 500;
  private readonly maxDurationMs: number;
  private readonly initialBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly ping: () => Promise<unknown>;
  private readonly onRetry?: () => Promise<unknown> | void;

  constructor(opts: ReconnectOptions) {
    this.ping = opts.ping;
    this.onRetry = opts.onRetry;
    this.maxDurationMs = opts.maxDurationMs ?? 60_000;
    this.initialBackoffMs = opts.initialBackoffMs ?? 500;
    this.maxBackoffMs = opts.maxBackoffMs ?? 10_000;
  }

  getState(): ConnectionState {
    return this.state;
  }

  isWriteLocked(): boolean {
    return this.state !== "connected";
  }

  subscribe(fn: StateListener): () => void {
    this.stateListeners.add(fn);
    return () => {
      this.stateListeners.delete(fn);
    };
  }

  onReconnect(fn: ReconnectListener): () => void {
    this.reconnectListeners.add(fn);
    return () => {
      this.reconnectListeners.delete(fn);
    };
  }

  notifyDisconnect(): void {
    if (this.state === "reconnecting") {
      return;
    }
    this.startReconnecting();
  }

  retryNow(): void {
    this.clearTimer();
    void this.onRetry?.();
    this.startReconnecting();
  }

  dispose(): void {
    this.clearTimer();
    this.stateListeners.clear();
    this.reconnectListeners.clear();
  }

  private setState(next: ConnectionState): void {
    if (this.state === next) {
      return;
    }
    this.state = next;
    for (const fn of this.stateListeners) {
      fn(next);
    }
  }

  private startReconnecting(): void {
    this.deadline = Date.now() + this.maxDurationMs;
    this.backoff = this.initialBackoffMs;
    this.setState("reconnecting");
    this.scheduleAttempt(0);
  }

  private scheduleAttempt(delayMs: number): void {
    this.clearTimer();
    this.timer = setTimeout(() => {
      void this.attempt();
    }, delayMs);
  }

  private async attempt(): Promise<void> {
    if (this.state !== "reconnecting") {
      return;
    }
    try {
      await this.ping();
      this.setState("connected");
      for (const fn of this.reconnectListeners) {
        fn();
      }
    } catch {
      if (Date.now() >= this.deadline) {
        this.setState("disconnected");
        return;
      }
      const delay = this.backoff;
      this.backoff = Math.min(this.backoff * 2, this.maxBackoffMs);
      this.scheduleAttempt(delay);
    }
  }

  private clearTimer(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }
}
