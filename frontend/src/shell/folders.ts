import type { Info } from "../core/backend";

// Folders opened in any window, most recent first (shared by all windows: same origin).
const FOLDERS_KEY = "ayaz.folders";
const REMOTE_FOLDERS_KEY = "ayaz.remoteFolders";

export interface Recent {
  root: string;
  name: string;
  at?: number;
} // at: ms since epoch, missing in older entries

export interface RemoteRecent extends Recent {
  host: string;
}

export function recentFolders(): Recent[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(FOLDERS_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((f) => typeof f?.root === "string" && typeof f?.name === "string") : [];
  } catch {
    return []; // storage blocked or corrupt
  }
}

// Takes a folder out of the history (the folder on disk stays).
export function forgetFolder(root: string) {
  try {
    localStorage.setItem(FOLDERS_KEY, JSON.stringify(recentFolders().filter((f) => f.root !== root)));
  } catch {
    /* a convenience */
  }
}

export function rememberFolder(w: Info) {
  try {
    localStorage.setItem(
      FOLDERS_KEY,
      JSON.stringify(
        [{ root: w.root, name: w.name, at: Date.now() }, ...recentFolders().filter((f) => f.root !== w.root)].slice(0, 20),
      ),
    );
  } catch {
    /* a convenience */
  }
}

export function recentRemoteFolders(): RemoteRecent[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(REMOTE_FOLDERS_KEY) ?? "[]");
    return Array.isArray(v)
      ? v.filter((f) => typeof f?.host === "string" && typeof f?.root === "string" && typeof f?.name === "string")
      : [];
  } catch {
    return [];
  }
}

export function rememberRemoteFolder(host: string, root: string, name: string) {
  try {
    const prev = recentRemoteFolders().filter((f) => !(f.host === host && f.root === root));
    localStorage.setItem(REMOTE_FOLDERS_KEY, JSON.stringify([{ host, root, name, at: Date.now() }, ...prev].slice(0, 20)));
  } catch {
    /* a convenience */
  }
}

export function forgetRemoteFolder(host: string, root: string) {
  try {
    localStorage.setItem(
      REMOTE_FOLDERS_KEY,
      JSON.stringify(recentRemoteFolders().filter((f) => !(f.host === host && f.root === root))),
    );
  } catch {
    /* a convenience */
  }
}

const HOME = /^\/(?:Users|home)\/[^/]+/;

// What the folder switcher offers: no hidden folders (tool caches), no agent worktrees, each folder once.
export function switchableFolders(all: Recent[], current: string): Recent[] {
  const seen = new Set<string>();
  // only for comparing: Windows roots come with backslashes, the caller keeps them as they are
  const plain = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const here = plain(current);
  return all.filter((f) => {
    const root = plain(f.root);
    const skip =
      root === here || seen.has(root) || root.split("/").some((p) => p.startsWith(".")) || /-worktrees(\/|$)/.test(root);
    seen.add(root);
    return !skip;
  });
}

// A typed path ("~/code/x", "/tmp/y") as a folder to open; ~ is the home of the folders seen so far.
export function typedFolder(q: string, known: Recent[]): string | null {
  const s = q.trim();
  // C:\ or C:/, and \\server\share
  if (/^([A-Za-z]:[\\/]|\\\\[^\\])/.test(s)) {
    // a drive root keeps its separator: "C:" alone means the drive's current folder
    return s.replace(/[\\/]+$/, "").replace(/^[A-Za-z]:$/, "$&\\");
  }
  if (s.startsWith("/")) {
    return s.replace(/(.)\/+$/, "$1");
  }
  const home = known.map((f) => HOME.exec(f.root)?.[0]).find(Boolean);
  return home && (s === "~" || s.startsWith("~/")) ? home + s.slice(1).replace(/\/+$/, "") : null;
}
