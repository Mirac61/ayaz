// The launch configuration chosen last, per folder. Only a convenience: without storage everything still runs.
const key = (root: string) => `ayaz.launch:${root}`;

export function loadLast(root: string): string | null {
  try {
    return localStorage.getItem(key(root));
  } catch {
    // storage blocked
    return null;
  }
}

export function saveLast(root: string, name: string) {
  try {
    localStorage.setItem(key(root), name);
  } catch {
    /* a convenience */
  }
}
