// Ghost completion through any OpenAI-compatible endpoint (Ollama, Codestral): fill in the middle between the text
// before and after the cursor. The request goes out from Go, so the API key never reaches the webview: the frontend
// sends the text and gets the suggestion back.
import type { Extension, Text } from "@codemirror/state";
import { backend } from "../core/backend";
import { notify } from "../core/notifications";
import { settings } from "../core/settings";
import { ghostSource, type GhostProvider } from "./ghost";

// How much of the document goes with the request: Go cuts the rest away, but sending less keeps the call quick.
const BEFORE = 4000;
const AFTER = 1000;

// The provider for the "openai-compatible" ghost provider. It reads the endpoint and the model at every request, so
// a change in settings.json takes effect right away, without a restart.
export function fimProvider(): GhostProvider {
  return {
    suggest: async (doc: Text, pos: number, signal: AbortSignal) => {
      const g = settings().ghost;
      const endpoint = g.endpoint.trim();
      const model = g.model.trim();
      if (!endpoint || !model) {
        return null; // not configured: nothing to ask
      }
      const prefix = doc.sliceString(Math.max(0, pos - BEFORE), pos);
      const suffix = doc.sliceString(pos, Math.min(doc.length, pos + AFTER));
      const onAbort = () => {
        void backend.ghostCancel();
      };
      signal.addEventListener("abort", onAbort, { once: true });
      let reply;
      try {
        reply = await backend.ghostSuggest({ prefix, suffix, endpoint, model });
      } finally {
        signal.removeEventListener("abort", onAbort);
      }
      if (reply.notice) {
        // The reason the provider failed, at most once per session: a toast, not an error on every keystroke. It is
        // shown even for an overtaken request, since Go won't send it again.
        notify.warn(reply.notice);
      }
      if (signal.aborted) {
        return null; // a newer request has taken over
      }
      return reply.text || null;
    },
  };
}

// The editor's ghost source: the OpenAI-compatible endpoint while settings.json asks for it.
export function fimGhost(): Extension {
  const p = fimProvider();
  return ghostSource.of(() => (settings().ghost.provider === "openai-compatible" ? p : null));
}
