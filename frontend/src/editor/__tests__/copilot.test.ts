import { describe, expect, test, vi } from "vitest";
import { Text } from "@codemirror/state";

// copilot.ts builds its real client on import; these tests use the class with a fake server instead.
vi.mock("../../core/backend", () => ({ backend: { onLspStatus: () => () => {} } }));

import { Copilot, fit, isPrivate, type InlineItem, type Rpc } from "../copilot";

const doc = (s: string) => Text.of(s.split("\n"));

describe("fit", () => {
  test("no range: the whole text, nothing typed", () => {
    expect(fit(doc("func add("), 9, { insertText: "a, b int) int {" })).toEqual({ text: "a, b int) int {", typed: 0 });
  });

  test("a range that starts before the cursor drops what is typed already", () => {
    const item: InlineItem = {
      insertText: "func add(a, b int) int {",
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 9 } },
    };
    expect(fit(doc("func add("), 9, item)).toEqual({ text: "a, b int) int {", typed: 9 });
  });

  test("a range on a later line is read in that line", () => {
    const item: InlineItem = {
      insertText: "return err",
      range: { start: { line: 1, character: 1 }, end: { line: 1, character: 4 } },
    };
    expect(fit(doc("x\n\tret"), 6, item)).toEqual({ text: "urn err", typed: 3 });
  });

  test("text that does not continue what is typed is dropped", () => {
    const item: InlineItem = {
      insertText: "other",
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } },
    };
    expect(fit(doc("fun"), 3, item)).toBeNull();
  });

  test("a range that runs behind the cursor keeps only what ends in the text there", () => {
    // foo(|) : the server replaces the closing bracket too
    const ok: InlineItem = {
      insertText: "foo(a, b)",
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } },
    };
    expect(fit(doc("foo()"), 4, ok)).toEqual({ text: "a, b", typed: 4 });
    const bad: InlineItem = { ...ok, insertText: "foo(a, b);" };
    expect(fit(doc("foo()"), 4, bad)).toBeNull();
  });

  test("a range that ends before the cursor is dropped: accepting it would lose document text", () => {
    const item: InlineItem = {
      insertText: "abcd!",
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 2 } },
    };
    expect(fit(doc("abcd"), 4, item)).toBeNull();
  });

  test("a range outside the document, or starting after the cursor, is dropped", () => {
    const at = (line: number, character: number) => ({ line, character });
    expect(fit(doc("ab"), 2, { insertText: "x", range: { start: at(5, 0), end: at(5, 1) } })).toBeNull();
    expect(fit(doc("ab"), 1, { insertText: "x", range: { start: at(0, 2), end: at(0, 2) } })).toBeNull();
    expect(fit(doc("ab"), 2, { insertText: "x", range: { start: at(0, 0), end: at(0, 9) } })).toBeNull();
  });

  test("windows line ends become newlines, and an item with nothing left is none", () => {
    expect(fit(doc("a"), 1, { insertText: "\r\n\tb" })?.text).toBe("\n\tb");
    expect(
      fit(doc("ab"), 2, { insertText: "ab", range: { start: { line: 0, character: 0 }, end: { line: 0, character: 2 } } }),
    ).toBeNull();
  });
});

describe("isPrivate", () => {
  test.each([
    ".env",
    "app/.env.local",
    ".envrc",
    ".git-credentials",
    "prod.tfvars",
    "certs/server.pem",
    "id_ed25519",
    "config/credentials.json",
    ".ssh/config",
    "/etc/hosts",
    "/Users/me/other/a.go",
  ])("%s never goes out", (p) => expect(isPrivate("/Users/me/proj", p)).toBe(true));
  test.each(["main.go", "src/env.ts", "README.md", "/Users/me/proj/src/a.go", "keyboard.ts"])("%s may", (p) =>
    expect(isPrivate("/Users/me/proj", p)).toBe(false),
  );
  test("a workspace root inside a protected folder keeps its files private", () => {
    expect(isPrivate("/home/u/.ssh", "config")).toBe(true);
    expect(isPrivate("/home/u/.aws", "settings.json")).toBe(true);
    expect(isPrivate("/home/u/proj/.gnupg", "options")).toBe(true);
    expect(isPrivate("/home/u/proj", "src/main.go")).toBe(false);
  });
  test("a private file asks nothing", async () => {
    const srv = fakeServer();
    srv.ready();
    const c = new Copilot(() => srv.rpc);
    const p = c.provider("w", "/proj", ".env");
    expect(await p.suggest(Text.of(["KEY="]), 4, sig())).toBeNull();
    expect(srv.sent).toEqual([]);
  });
});

// A server that answers by hand, and writes down what it was sent.
function fakeServer(answer: (method: string, params: any) => unknown = () => ({ items: [] })) {
  const sent: { method: string; params: any }[] = [];
  const cancelled: unknown[] = [];
  let ready: () => void = () => {};
  const rpc: Rpc = {
    initializing: new Promise<void>((r) => (ready = r)),
    request: async (method, params) => {
      sent.push({ method, params });
      return answer(method, params) as never;
    },
    notification: (method, params) => void sent.push({ method, params }),
    cancelRequest: (params) => void cancelled.push(params),
  };
  return { rpc, sent, cancelled, ready: () => ready() };
}

const sig = () => new AbortController().signal;
const methods = (sent: { method: string }[]) => sent.map((s) => s.method);

describe("Copilot provider", () => {
  test("an inlineCompletion answer becomes the suggestion; the file is opened first", async () => {
    const srv = fakeServer(() => ({ items: [{ insertText: "a, b int) int {" }] }));
    srv.ready();
    const c = new Copilot(() => srv.rpc);
    const p = c.provider("w", "/proj", "main.go");
    expect(await p.suggest(doc("func add("), 9, sig())).toBe("a, b int) int {");
    expect(methods(srv.sent)).toEqual(["textDocument/didOpen", "textDocument/inlineCompletion"]);
    expect(srv.sent[0].params.textDocument).toMatchObject({ uri: "file:///proj/main.go", languageId: "go", version: 1 });
    expect(srv.sent[1].params).toMatchObject({
      textDocument: { uri: "file:///proj/main.go", version: 1 },
      position: { line: 0, character: 9 },
    });
  });

  test("the range of an item is honoured", async () => {
    const srv = fakeServer(() => ({
      items: [{ insertText: "func add(a int)", range: { start: { line: 0, character: 0 }, end: { line: 0, character: 9 } } }],
    }));
    srv.ready();
    const p = new Copilot(() => srv.rpc).provider("w", "/proj", "main.go");
    expect(await p.suggest(doc("func add("), 9, sig())).toBe("a int)");
  });

  test("a changed text goes over as a full didChange with the next version; an equal one is not sent again", async () => {
    const srv = fakeServer();
    srv.ready();
    const p = new Copilot(() => srv.rpc).provider("w", "/proj", "a.ts");
    await p.suggest(doc("a"), 1, sig());
    await p.suggest(doc("a"), 1, sig());
    await p.suggest(doc("ab"), 2, sig());
    expect(methods(srv.sent)).toEqual([
      "textDocument/didOpen",
      "textDocument/inlineCompletion",
      "textDocument/inlineCompletion",
      "textDocument/didChange",
      "textDocument/inlineCompletion",
    ]);
    expect(srv.sent[3].params).toEqual({
      textDocument: { uri: "file:///proj/a.ts", version: 2 },
      contentChanges: [{ text: "ab" }],
    });
  });

  test("a new initialize (the server restarted) opens the file again", async () => {
    const first = fakeServer();
    first.ready();
    let rpc = first.rpc;
    const p = new Copilot(() => rpc).provider("w", "/proj", "a.ts");
    await p.suggest(doc("a"), 1, sig());
    const second = fakeServer();
    second.ready();
    // same client object, new session: only `initializing` is a new promise
    rpc = { ...first.rpc, initializing: second.rpc.initializing };
    await p.suggest(doc("a"), 1, sig());
    expect(first.sent.filter((s) => s.method === "textDocument/didOpen")).toHaveLength(2);
  });

  test("an abort ends the request and cancels it on the server; a late answer is not used", async () => {
    let release: (v: unknown) => void = () => {};
    const srv = fakeServer(() => new Promise((r) => (release = r)) as never);
    srv.ready();
    const p = new Copilot(() => srv.rpc).provider("w", "/proj", "main.go");
    const ctl = new AbortController();
    const asked = p.suggest(doc("x"), 1, ctl.signal);
    await vi.waitFor(() => expect(methods(srv.sent)).toContain("textDocument/inlineCompletion"));
    ctl.abort();
    await expect(asked).rejects.toThrow("aborted");
    // the library cancels by the params object the request was sent with
    expect(srv.cancelled).toEqual([srv.sent.find((s) => s.method === "textDocument/inlineCompletion")!.params]);
    release({ items: [{ insertText: "late" }] });
  });

  test("not installed and signed out ask nothing", async () => {
    const srv = fakeServer();
    srv.ready();
    const c = new Copilot(() => srv.rpc);
    const p = c.provider("w", "/proj", "main.go");
    c.missing();
    expect(c.info.state).toBe("not-installed");
    expect(await p.suggest(doc("x"), 1, sig())).toBeNull();
    c.status({ kind: "Error" });
    expect(c.info.state).toBe("signed-out");
    expect(await p.suggest(doc("x"), 1, sig())).toBeNull();
    expect(srv.sent).toEqual([]);
  });

  test("taking the whole item sends its command, taking a word reports how much was taken", async () => {
    const item = {
      insertText: "foo bar",
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 2 } },
      command: { command: "github.copilot.didAcceptCompletionItem", arguments: ["id1"] },
    };
    const srv = fakeServer(() => ({ items: [item] }));
    srv.ready();
    const p = new Copilot(() => srv.rpc).provider("w", "/proj", "a.txt");
    await p.suggest(doc("fo"), 2, sig());
    srv.sent.length = 0;
    p.accepted!("o", false);
    expect(srv.sent).toEqual([{ method: "textDocument/didPartiallyAcceptCompletion", params: { item, acceptedLength: 3 } }]);
    srv.sent.length = 0;
    p.accepted!(" bar", true);
    expect(srv.sent).toEqual([
      { method: "workspace/executeCommand", params: { command: "github.copilot.didAcceptCompletionItem", arguments: ["id1"] } },
    ]);
  });
});

describe("Copilot sign-in", () => {
  const signInServer = () =>
    fakeServer((method) =>
      method === "signIn"
        ? { userCode: "ABCD-EFGH", command: { command: "github.copilot.finishDeviceFlow", arguments: [] } }
        : null,
    );

  test("shows the code, runs the finish command, and ends when the status turns Normal", async () => {
    const srv = signInServer();
    srv.ready();
    const c = new Copilot(() => srv.rpc);
    const codes: string[] = [];
    const done = c.signIn("w", "/proj", (code) => codes.push(code));
    await vi.waitFor(() => expect(codes).toEqual(["ABCD-EFGH"]));
    expect(c.info).toEqual({ state: "signed-out", code: "ABCD-EFGH" });
    expect(srv.sent.map((s) => s.method)).toEqual(["signIn", "workspace/executeCommand"]);
    expect(srv.sent[1].params).toEqual({ command: "github.copilot.finishDeviceFlow", arguments: [] });
    c.status({ kind: "Normal" });
    await done;
    expect(c.info).toEqual({ state: "signed-in", code: undefined });
    expect(c.signingIn).toBe(false);
  });

  test("a second sign-in is refused while one runs, and allowed again after", async () => {
    const srv = signInServer();
    srv.ready();
    const c = new Copilot(() => srv.rpc);
    const first = c.signIn("w", "/proj", () => {});
    await vi.waitFor(() => expect(c.signingIn).toBe(true));
    await expect(c.signIn("w", "/proj", () => {})).rejects.toThrow("already running");
    expect(srv.sent.filter((s) => s.method === "signIn")).toHaveLength(1);
    c.status({ kind: "Normal" });
    await first;
    const again = c.signIn("w", "/proj", () => {});
    await vi.waitFor(() => expect(c.signingIn).toBe(true));
    c.status({ kind: "Normal" });
    await again;
  });

  test("an Error status while the flow waits does not flip the state back", async () => {
    const srv = signInServer();
    srv.ready();
    const c = new Copilot(() => srv.rpc);
    const done = c.signIn("w", "/proj", () => {});
    await vi.waitFor(() => expect(c.info.code).toBe("ABCD-EFGH"));
    c.status({ kind: "Error" });
    expect(c.info.state).toBe("signed-out");
    c.status({ kind: "Normal" });
    await done;
    expect(c.info.state).toBe("signed-in");
  });

  test("closing the workspace stops a waiting sign-in and frees the lock", async () => {
    const srv = signInServer();
    srv.ready();
    const c = new Copilot(() => srv.rpc);
    const done = c.signIn("w", "/proj", () => {});
    await vi.waitFor(() => expect(c.info.code).toBe("ABCD-EFGH"));
    c.reset();
    await expect(done).rejects.toThrow("stopped");
    expect(c.signingIn).toBe(false);
    expect(c.info.state).toBe("unknown");
  });

  test("a server that never starts (missing) frees the lock; reset does too", async () => {
    const srv = signInServer(); // ready() is never called: initializing stays open
    const c = new Copilot(() => srv.rpc);
    const first = c.signIn("w", "/proj", () => {});
    await vi.waitFor(() => expect(c.signingIn).toBe(true));
    c.missing();
    await expect(first).rejects.toThrow("not installed");
    expect(c.signingIn).toBe(false);
    expect(c.info.state).toBe("not-installed");

    c.installed();
    const second = c.signIn("w", "/proj", () => {});
    await vi.waitFor(() => expect(c.signingIn).toBe(true));
    c.reset();
    await expect(second).rejects.toThrow("stopped");
    expect(c.signingIn).toBe(false);
  });

  test("sign out refuses when not installed instead of hanging", async () => {
    const srv = signInServer();
    const c = new Copilot(() => srv.rpc);
    c.missing();
    await expect(c.signOut("w", "/proj")).rejects.toThrow("not installed");
  });

  test("sign out fails at once when the server turns out missing, and when the workspace closes", async () => {
    const srv = signInServer(); // ready() is never called: initializing stays open
    const c = new Copilot(() => srv.rpc);
    const out = c.signOut("w", "/proj");
    c.missing();
    await expect(out).rejects.toThrow("not installed");

    c.installed();
    const again = c.signOut("w", "/proj");
    c.reset();
    await expect(again).rejects.toThrow("stopped");
  });

  test("the verification page comes with the code, with a fallback", async () => {
    const srv = fakeServer((m) =>
      m === "signIn" ? { userCode: "X", verificationUri: "https://github.com/login/device", command: { command: "c" } } : null,
    );
    srv.ready();
    const c = new Copilot(() => srv.rpc);
    const seen: string[] = [];
    const done = c.signIn("w", "/proj", (code, url) => seen.push(code, url));
    await vi.waitFor(() => expect(seen).toEqual(["X", "https://github.com/login/device"]));
    c.status({ kind: "Normal" });
    await done;
  });

  test("sign in without the server refuses at once and holds no lock", async () => {
    const c = new Copilot(() => fakeServer().rpc);
    c.missing();
    await expect(c.signIn("w", "/proj", () => {})).rejects.toThrow("not installed");
    expect(c.signingIn).toBe(false);
  });

  test("no verificationUri from the server: the device page is the fallback", async () => {
    const srv = fakeServer((m) => (m === "signIn" ? { userCode: "X", command: { command: "c" } } : null));
    srv.ready();
    const c = new Copilot(() => srv.rpc);
    const seen: string[] = [];
    const done = c.signIn("w", "/proj", (_code, url) => seen.push(url));
    await vi.waitFor(() => expect(seen).toEqual(["https://github.com/login/device"]));
    c.status({ kind: "Normal" });
    await done;
  });

  test("installed() leaves not-installed and nothing else", () => {
    const c = new Copilot(() => fakeServer().rpc);
    c.missing();
    c.installed();
    expect(c.info.state).toBe("unknown");
    c.status({ kind: "Normal" });
    c.installed();
    expect(c.info.state).toBe("signed-in");
  });

  test("a server that says it is signed in already needs no code", async () => {
    const srv = fakeServer(() => ({ status: "AlreadySignedIn", user: "me" }));
    srv.ready();
    const c = new Copilot(() => srv.rpc);
    const codes: string[] = [];
    await c.signIn("w", "/proj", (code) => codes.push(code));
    expect(codes).toEqual([]);
    expect(c.info.state).toBe("signed-in");
  });

  test("an empty signIn answer is an error, not a sign-in", async () => {
    const srv = fakeServer(() => ({}));
    srv.ready();
    const c = new Copilot(() => srv.rpc);
    await expect(c.signIn("w", "/proj", () => {})).rejects.toThrow("unexpected answer");
    expect(c.info.state).not.toBe("signed-in");
    expect(c.signingIn).toBe(false);
  });

  test("sign out asks the server and marks the state", async () => {
    const srv = fakeServer();
    srv.ready();
    const c = new Copilot(() => srv.rpc);
    c.status({ kind: "Normal" });
    await c.signOut("w", "/proj");
    expect(methods(srv.sent)).toEqual(["signOut"]);
    expect(c.info.state).toBe("signed-out");
  });

  test("a Warning or Inactive status changes nothing", () => {
    const c = new Copilot(() => fakeServer().rpc);
    c.status({ kind: "Normal" });
    c.status({ kind: "Warning" });
    c.status({ kind: "Inactive" });
    expect(c.info.state).toBe("signed-in");
  });

  test("completes at once when finishDeviceFlow returns OK without a didChangeStatus notification", async () => {
    let finish!: (v: unknown) => void;
    const srv = fakeServer((method) => {
      if (method === "signIn") {
        return { userCode: "4CA0-45F6", command: { command: "github.copilot.finishDeviceFlow", arguments: [] } };
      }
      if (method === "workspace/executeCommand") {
        return new Promise((r) => (finish = r));
      }
      return null;
    });
    srv.ready();
    const c = new Copilot(() => srv.rpc);
    const done = c.signIn("w", "/proj", () => {});
    await vi.waitFor(() => expect(c.info.code).toBe("4CA0-45F6"));
    finish({ status: "OK", user: "Mirac61" });
    await done;
    expect(c.info).toEqual({ state: "signed-in", code: undefined });
    expect(c.getView().user).toBe("Mirac61");
    expect(c.signingIn).toBe(false);
  });

  test("polls checkStatus while waiting so browser authorization updates status without typing", async () => {
    vi.useFakeTimers();
    try {
      let authorized = false;
      const srv = fakeServer((method) => {
        if (method === "signIn") {
          return { userCode: "1234-5678", command: { command: "github.copilot.finishDeviceFlow", arguments: [] } };
        }
        if (method === "checkStatus") {
          return authorized ? { status: "OK", user: "Mirac61" } : { status: "NotSignedIn" };
        }
        return null;
      });
      srv.ready();
      const c = new Copilot(() => srv.rpc);
      const done = c.signIn("w", "/proj", () => {});
      await vi.waitFor(() => expect(c.info.code).toBe("1234-5678"));
      await vi.advanceTimersByTimeAsync(2_500);
      expect(c.info.state).toBe("signed-out");
      authorized = true;
      await vi.advanceTimersByTimeAsync(2_500);
      await done;
      expect(c.info).toEqual({ state: "signed-in", code: undefined });
      expect(c.getView().user).toBe("Mirac61");
    } finally {
      vi.useRealTimers();
    }
  });

  test("check() queries checkStatus proactively, deduplicates concurrent calls, and respects missing()", async () => {
    let answer = { status: "NotSignedIn" as string, user: undefined as string | undefined };
    const srv = fakeServer((method) => (method === "checkStatus" ? answer : null));
    srv.ready();
    const c = new Copilot(() => srv.rpc);

    const [a, b] = await Promise.all([c.check("w", "/proj"), c.check("w", "/proj")]);
    expect([a, b]).toEqual(["signed-out", "signed-out"]);
    expect(srv.sent.filter((s) => s.method === "checkStatus")).toHaveLength(1);

    answer = { status: "OK", user: "Mirac61" };
    expect(await c.check("w", "/proj")).toBe("signed-in");
    expect(c.getView().user).toBe("Mirac61");

    c.missing();
    srv.sent.length = 0;
    expect(await c.check("w", "/proj")).toBe("not-installed");
    expect(srv.sent).toEqual([]);
  });

  test("cancelSignIn() aborts a waiting device flow, closes the dialog, and frees the lock", async () => {
    const srv = signInServer();
    srv.ready();
    const c = new Copilot(() => srv.rpc);
    const done = c.signIn("w", "/proj", () => c.openDialog());
    await vi.waitFor(() => expect(c.getView().dialogOpen).toBe(true));
    c.cancelSignIn();
    await expect(done).rejects.toThrow("cancelled");
    expect(c.getView().dialogOpen).toBe(false);
    expect(c.signingIn).toBe(false);
  });
});
