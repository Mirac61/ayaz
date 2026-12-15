import { expect, test, vi } from "vitest";
import { Text } from "@codemirror/state";

// The real wiring of the app's copilot: one stream per workspace whatever the file's language, and "missing" from Go
// turns into the not-installed state.
const streams: unknown[] = [];
type Status = { lang: string; state: string; command: string };
const listeners: ((s: Status) => void)[] = [];
let unsubs = 0;
const status = (s: Status) => listeners.forEach((f) => f(s));
vi.mock("../../core/backend", () => ({
  backend: {
    stream: () => {
      const s = { readyState: 0, binaryType: "", send() {}, close() {} };
      streams.push(s);
      return s;
    },
    onLspStatus: (_ws: string, fn: (s: Status) => void) => {
      listeners.push(fn);
      return () => {
        unsubs++;
        const i = listeners.indexOf(fn);
        if (i >= 0) {
          listeners.splice(i, 1);
        }
      };
    },
  },
}));

import { copilot } from "../copilot";
import { closeLsp } from "../lsp";

const ask = (path: string) => {
  const ctl = new AbortController();
  const done = copilot
    .provider("w1", "/proj", path)
    .suggest(Text.of(["x"]), 1, ctl.signal)
    .catch(() => null);
  ctl.abort();
  return done;
};

test("the server starts once per workspace for files of any language, and not again for Go's 'missing'", async () => {
  await ask("main.go");
  await ask("notes.txt");
  await ask("style.css");
  expect(streams).toHaveLength(1);

  expect(copilot.info.state).toBe("unknown");
  status({ lang: "gopls", state: "missing", command: "gopls" });
  expect(copilot.info.state).toBe("unknown");
  status({ lang: "copilot", state: "missing", command: "copilot-language-server" });
  expect(copilot.info.state).toBe("not-installed");

  closeLsp("w1");
  expect(copilot.info.state).toBe("unknown");
});

test("a workspace's copilot status listener leaves on close, and a reopen registers one again", async () => {
  const before = listeners.length;
  await ask("main.go");
  expect(listeners.length).toBe(before + 2); // copilot's and the client's own
  const closes = unsubs;
  closeLsp("w1");
  expect(unsubs).toBe(closes + 1); // copilot's listener left with the workspace
  await ask("main.go");
  status({ lang: "copilot", state: "missing", command: "copilot-language-server" });
  expect(copilot.info.state).toBe("not-installed");
});
