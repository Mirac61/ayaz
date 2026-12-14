import type { Summary } from "../core/backend";

// The start page's sky, and the texts it shares with the empty window's hub.

const DAY = 86_400_000;

// "2 hours ago", "yesterday", "last week". Empty for entries from before the time was stored.
export function ago(then: number | undefined, now = Date.now()): string {
  if (!then) {
    return "";
  }
  const ms = Math.max(0, now - then);
  const n = (v: number, unit: string) => `${v} ${unit}${v === 1 ? "" : "s"} ago`;
  if (ms < 60_000) {
    return "just now";
  }
  if (ms < 3_600_000) {
    return n(Math.floor(ms / 60_000), "minute");
  }
  if (ms < DAY) {
    return n(Math.floor(ms / 3_600_000), "hour");
  }
  if (ms < 2 * DAY) {
    return "yesterday";
  }
  if (ms < 7 * DAY) {
    return n(Math.floor(ms / DAY), "day");
  }
  if (ms < 14 * DAY) {
    return "last week";
  }
  if (ms < 30 * DAY) {
    return n(Math.floor(ms / (7 * DAY)), "week");
  }
  return ms < 60 * DAY ? "last month" : n(Math.floor(ms / (30 * DAY)), "month");
}

// "dev, 2 commits ahead", "main, up to date", "No git repository".
export function branchText(s: Summary): string {
  if (!s.repo) {
    return "No git repository";
  }
  const commits = (n: number) => `${n} commit${n === 1 ? "" : "s"}`;
  const parts: string[] = [];
  if (s.ahead) {
    parts.push(`${commits(s.ahead)} ahead`);
  }
  if (s.behind) {
    parts.push(`${commits(s.behind)} behind`);
  }
  return `${s.branch || "detached HEAD"}, ${parts.join(", ") || "up to date"}`;
}

// Deterministic night sky: dense at the top, none at the bottom, a few brighter stars.
export function sky(count = 110, w = 1200, h = 720) {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: count }, () => {
    const y = Math.pow(rnd(), 1.6) * h * 0.8;
    const big = rnd() > 0.94;
    return { x: rnd() * w, y, r: big ? 1.1 : 0.35 + rnd() * 0.45, o: (big ? 0.95 : 0.35 + rnd() * 0.45) * (1 - y / (h * 0.95)) };
  });
}

// "Later" holds until the app is restarted, across project switches (each opens a new Workbench) but not in another window.
let postponed = false;
export const postponeOnboarding = (on = true) => {
  postponed = on;
};

// Whether the start page still asks which keys to use: until settings.json says "onboarded": true or the user put it off.
export const needsOnboarding = (s: { onboarded?: boolean }) => s.onboarded !== true && !postponed;
