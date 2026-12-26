import type { Entry } from "./thread";

// Earlier conversations with the agent, kept per workspace in the browser's storage: the first question names one.
export interface Saved {
  id: string;
  title: string;
  at: number;
  entries: Entry[];
  session?: string; // the agent's id of it, for agents that can take a session up again
}

const KEEP = 30;
const key = (root: string) => `ayaz.agentHistory:${root}`;

export function loadHistory(root: string, store: Pick<Storage, "getItem"> = localStorage): Saved[] {
  try {
    const list = JSON.parse(store.getItem(key(root)) ?? "[]");
    return Array.isArray(list) ? list.filter((s) => s && typeof s.id === "string" && Array.isArray(s.entries)) : [];
  } catch {
    return [];
  }
}

// Stores the conversation under its id (newest first, the oldest fall off). A thread without a question isn't kept.
export function saveConversation(
  root: string,
  id: string,
  entries: readonly Entry[],
  store: Pick<Storage, "getItem" | "setItem"> = localStorage,
  title?: string,
  session?: string,
) {
  const first = entries.find((e) => e.kind === "user");
  if (first?.kind !== "user") {
    return;
  }
  const all = loadHistory(root, store);
  const rest = all.filter((s) => s.id !== id);
  const one: Saved = {
    id,
    title: title || first.text.split("\n")[0].slice(0, 80),
    at: Date.now(),
    entries: structuredClone([...entries]),
    session: session || all.find((s) => s.id === id)?.session,
  };
  const list = [one, ...rest].slice(0, KEEP);
  // Pasted images are megabytes of base64: when they don't fit, the conversations are kept without them.
  const bare = () =>
    list.map((s) => ({
      ...s,
      // only the image payload goes: the file chips are small and still name what was sent
      entries: s.entries.map((e) => (e.kind === "user" && e.images ? { ...e, images: undefined } : e)),
    }));
  try {
    store.setItem(key(root), JSON.stringify(list));
  } catch {
    try {
      store.setItem(key(root), JSON.stringify(bare()));
    } catch {
      // storage full: the conversation just isn't kept
    }
  }
}
