import { afterEach, expect, test, vi } from "vitest";
import template from "../../../../app/keymap.default.json?raw";
import {
  baseKeymap,
  defaultKeymap,
  keyName,
  keysFor,
  mergeKeymap,
  parseKeys,
  parseUserKeymap,
  presetKeymap,
  resetOnFocus,
  revealLabel,
  Sequencer,
  viewerOwnsKey,
  type Binding,
  withLeader,
} from "../keymap";

const ev = (key: string, mods: Partial<Record<"ctrlKey" | "altKey" | "shiftKey" | "metaKey", boolean>> = {}, code = "") => ({
  key,
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods,
});

test("revealLabel names the platform's file manager", () => {
  expect(revealLabel("Win32")).toBe("Reveal in Explorer");
  expect(revealLabel("MacIntel")).toBe("Reveal in Finder");
  expect(revealLabel("Linux x86_64")).toBe("Reveal in file manager");
});

test("parseKeys normalizes Vim notation", () => {
  expect(parseKeys("<Space>ff")).toEqual(["<Space>", "f", "f"]);
  expect(parseKeys("<S-C-P>")).toEqual(["<C-S-p>"]);
  expect(parseKeys("<c-w>h")).toEqual(["<C-w>", "h"]);
  expect(parseKeys("<F1>")).toEqual(["<F1>"]);
});

test("keyName matches parseKeys", () => {
  expect(keyName(ev(" "))).toBe("<Space>");
  expect(keyName(ev("J", { shiftKey: true }, "KeyJ"))).toBe("J");
  expect(keyName(ev("P", { ctrlKey: true, shiftKey: true }, "KeyP"))).toBe(parseKeys("<C-S-p>")[0]);
  expect(keyName(ev("π", { altKey: true }, "KeyP"))).toBe("<A-p>"); // macOS Option types a symbol
  expect(keyName(ev("p", { metaKey: true }, "KeyP"))).toBe("<D-p>");
  expect(keyName(ev("Shift", { shiftKey: true }))).toBe("");
  expect(keyName(ev("F1"))).toBe("<F1>");
  // AltGr on Windows/Linux (e.g. typing { } [ ] \ @ ~ |) should be ignored as shortcut
  const altGrEv = {
    ...ev("{", { ctrlKey: true, altKey: true }, "Digit7"),
    getModifierState: (m: string) => m === "AltGraph",
  };
  expect(keyName(altGrEv)).toBe("");
  expect(keyName(ev("}", { ctrlKey: true, altKey: true }, "Digit0"))).toBe("");
});

test("the image and PDF editors keep the bare brackets from the sequences", () => {
  // [ and ] really are sequence prefixes in the default keymap: without the pass-through the capture
  // handler swallows them and the viewer's rotate keys never arrive.
  const normal = keysFor(withLeader(defaultKeymap(false)), "other");
  const seq = new Sequencer(() => {});
  expect(seq.feed("[", normal)).toBe(true);
  expect(seq.feed("]", normal)).toBe(true);

  // The image viewer only owns them while it edits; in view mode [d and ]q must still start.
  const image = (editing: boolean) =>
    ({
      closest: (sel: string) => (editing && sel.includes('.image-viewer[data-editing="true"]') ? {} : null),
    }) as unknown as Element;
  expect(viewerOwnsKey(image(true), "[")).toBe(true);
  expect(viewerOwnsKey(image(true), "]")).toBe(true);
  expect(viewerOwnsKey(image(false), "[")).toBe(false);
  expect(viewerOwnsKey(image(false), "]")).toBe(false);
  expect(viewerOwnsKey(image(true), "d")).toBe(false); // only the brackets are the viewer's
  expect(viewerOwnsKey(image(true), "<D-[>")).toBe(false); // chords stay with the global handler
  const pdfEdit = { closest: (sel: string) => (sel.includes(".pdf-edit") ? {} : null) } as unknown as Element;
  expect(viewerOwnsKey(pdfEdit, "[")).toBe(true);
  const outside = { closest: () => null } as unknown as Element;
  expect(viewerOwnsKey(outside, "[")).toBe(false);
  expect(viewerOwnsKey(null, "[")).toBe(false);
});

test("user bindings replace or remove defaults per context and keys", () => {
  const d: Binding[] = [
    { keys: "<Space>ff", command: "find.files", context: "normal" },
    { keys: "<Space>e", command: "tree.focus", context: "normal" },
    { keys: "<D-p>", command: "find.files", context: "global" },
  ];
  const merged = mergeKeymap(d, [
    { keys: "<space>ff", command: "find.recent", context: "normal" },
    { keys: "<Space>e", command: "", context: "normal" },
    { keys: "<D-p>", command: "find.commands", context: "normal" }, // other context: both stay
  ]);
  expect(merged.map((b) => `${b.context} ${b.keys} ${b.command}`)).toEqual([
    "global <D-p> find.files",
    "normal <space>ff find.recent",
    "normal <D-p> find.commands",
  ]);
});

test("parseUserKeymap rejects bad entries with a readable message", () => {
  const known = (id: string) => id === "find.files";
  expect(parseUserKeymap('[{"keys":"<Space>p","command":"find.files"}]', known)).toEqual([
    { keys: "<Space>p", command: "find.files", context: "normal" },
  ]);
  expect(() => parseUserKeymap('{"a":1}', known)).toThrow("list of bindings");
  expect(() => parseUserKeymap('[{"keys":"x","command":"nope"}]', known)).toThrow('unknown command "nope"');
  expect(() => parseUserKeymap('[{"keys":"x","command":"","context":"insert"}]', known)).toThrow("context");
});

test("Ctrl+W closes a tab on Windows and Linux, Cmd+W on macOS", () => {
  expect(defaultKeymap(false).find((b) => b.context === "global" && b.keys === "<C-w>")?.command).toBe("tab.close");
  expect(defaultKeymap(true).some((b) => b.keys === "<C-w>")).toBe(false);
});

test("keysFor leaves <C-w> to Vim and to a terminal", () => {
  const all: Binding[] = [
    { keys: "<C-w>", command: "tab.close", context: "global" },
    { keys: "<C-b>", command: "view.sidebar", context: "global" },
    { keys: "<Space>ff", command: "find.files", context: "normal" },
    { keys: "<C-\\><C-n>", command: "term.normal", context: "terminal" },
  ];
  const ids = (where: "editor" | "terminal" | "other", vim = false) => keysFor(all, where, vim).map((b) => b.command);
  expect(ids("editor")).toEqual(["tab.close", "view.sidebar"]);
  expect(ids("editor", true)).toEqual(["view.sidebar"]);
  expect(ids("terminal")).toEqual(["view.sidebar", "term.normal"]);
  expect(ids("other")).toEqual(["tab.close", "view.sidebar", "find.files"]);
});

test("defaults have no duplicate keys per context", () => {
  for (const mac of [true, false]) {
    const ids = defaultKeymap(mac).map((b) => `${b.context} ${parseKeys(b.keys).join("")}`);
    expect(new Set(ids).size).toBe(ids.length);
  }
});

test("the refactor picker has the platform's standard shortcut", () => {
  expect(defaultKeymap(true).find((b) => b.keys === "<D-.>")?.command).toBe("lsp.codeAction");
  expect(defaultKeymap(false).find((b) => b.keys === "<C-.>")?.command).toBe("lsp.codeAction");
});

afterEach(() => vi.useRealTimers());

test("Sequencer: sequences, prefixes with timeout, fallthrough", () => {
  vi.useFakeTimers();
  const fired: string[] = [];
  const s = new Sequencer((b) => fired.push(b.command));
  const bs: Binding[] = [
    { keys: "<Space>t", command: "term", context: "normal" },
    { keys: "<Space>tc", command: "termSplit", context: "normal" },
    { keys: "<Space>ff", command: "files", context: "normal" },
  ];
  expect(s.feed("j", bs)).toBe(false);
  expect(s.feed("<Space>", bs)).toBe(true);
  expect(s.feed("f", bs)).toBe(true);
  expect(s.feed("f", bs)).toBe(true);
  expect(fired).toEqual(["files"]);

  s.feed("<Space>", bs);
  s.feed("t", bs);
  s.feed("c", bs);
  expect(fired).toEqual(["files", "termSplit"]);

  s.feed("<Space>", bs);
  s.feed("t", bs);
  vi.advanceTimersByTime(400);
  expect(fired).toEqual(["files", "termSplit", "term"]);

  // a dead end drops the prefix and tries the key on its own
  s.feed("<Space>", bs);
  expect(s.feed("j", bs)).toBe(false);
  vi.advanceTimersByTime(400);
  expect(fired.length).toBe(3);

  // prime: Vim already read "<Space>t"; the next key is matched against bs even if the caller passes others
  s.prime("<Space>t", bs);
  expect(s.feed("c", [])).toBe(true);
  expect(fired).toEqual(["files", "termSplit", "term", "termSplit"]);
  s.prime("<Space>t", bs);
  expect(s.feed("x", [])).toBe(false); // not a continuation: the prefix runs now, x goes on to Vim
  expect(fired[fired.length - 1]).toBe("term");
  vi.advanceTimersByTime(400);
  expect(fired.length).toBe(5);
});

test("Sequencer: a pure prefix waits and reports what may follow (which-key)", () => {
  vi.useFakeTimers();
  const fired: string[] = [],
    seen: string[] = [];
  const s = new Sequencer(
    (b) => fired.push(b.command),
    (keys, next) => seen.push(`${keys.join("")}:${next.map((b) => b.command).join(",")}`),
  );
  const bs: Binding[] = [
    { keys: "<Space>t", command: "term", context: "normal" },
    { keys: "<Space>tc", command: "termSplit", context: "normal" },
    { keys: "<Space>ff", command: "files", context: "normal" },
  ];
  s.feed("<Space>", bs);
  vi.advanceTimersByTime(5000); // no timeout: still waiting
  s.feed("t", bs);
  vi.advanceTimersByTime(400);
  expect(fired).toEqual(["term"]);
  expect(seen).toEqual(["<Space>:term,termSplit,files", "<Space>t:termSplit", ":"]);
  s.feed("<Space>", bs);
  s.feed("<Esc>", bs); // dead end: hints close
  expect(seen[seen.length - 1]).toBe(":");
});

test("a syntax error in keymap.json names the file", () => {
  expect(() => parseUserKeymap("[ broken", () => true)).toThrow(/^keymap\.json: /);
});

test("the keymap.json written for a new user parses and binds nothing", () => {
  expect(parseUserKeymap(template, () => true)).toEqual([]);
});

test("defaultKeymap binds Zen mode and toggle inline blame in view group", () => {
  const km = defaultKeymap();
  expect(km.find((b) => b.keys === "<Space>uz")?.command).toBe("view.zen");
  expect(km.find((b) => b.keys === "<Space>ub")?.command).toBe("git.toggleInlineBlame");
});

test("defaultKeymap binds Harpoon quick keys", () => {
  const km = defaultKeymap();
  expect(km.find((b) => b.keys === "<Space>a")?.command).toBe("harpoon.toggle");
  expect(km.find((b) => b.keys === "<Space>1")?.command).toBe("harpoon.goto1");
  expect(km.find((b) => b.keys === "<Space>2")?.command).toBe("harpoon.goto2");
  expect(km.find((b) => b.keys === "<Space>3")?.command).toBe("harpoon.goto3");
  expect(km.find((b) => b.keys === "<Space>4")?.command).toBe("harpoon.goto4");
  expect(km.find((b) => b.keys === "<Space>fa")?.command).toBe("harpoon.menu");
});

test("defaultKeymap binds the test commands", () => {
  const km = defaultKeymap();
  expect(km.find((b) => b.keys === "<Space>rn")?.command).toBe("test.nearest");
  expect(km.find((b) => b.keys === "<Space>rf")?.command).toBe("test.file");
  expect(km.find((b) => b.keys === "<Space>ra")?.command).toBe("test.all");
  expect(km.find((b) => b.keys === "<Space>rt")?.command).toBe("test.last");
  expect(km.find((b) => b.keys === "<Space>rd")?.command).toBe("debug.test");
  expect(km.find((b) => b.keys === "<Space>dD")?.command).toBe("debug.configs");
});

test("defaultKeymap binds terminal send, tab, move to editor and floating scratchpad", () => {
  const km = defaultKeymap();
  expect(km.find((b) => b.keys === "<Space>ts")?.command).toBe("term.send");
  expect(km.find((b) => b.keys === "<Space>tt")?.command).toBe("term.tab");
  expect(km.find((b) => b.keys === "<Space>to")?.command).toBe("term.moveToEditor");
  expect(km.find((b) => b.keys === "<Space>tf")?.command).toBe("term.float");
  expect(km.find((b) => b.keys === "<C-CR>")?.command).toBe("term.send");
});

test("defaultKeymap binds tree revealCurrent and md outline", () => {
  const km = defaultKeymap();
  expect(km.find((b) => b.keys === "<Space>er")?.command).toBe("tree.revealCurrent");
  expect(km.find((b) => b.keys === "<Space>mh")?.command).toBe("md.outline");
});

test("defaultKeymap binds <Space>f. to resuming the last picker", () => {
  expect(defaultKeymap().find((b) => b.keys === "<Space>f.")?.command).toBe("find.resume");
});

test("defaultKeymap binds <Space>fT to the TODO list", () => {
  expect(defaultKeymap().find((b) => b.keys === "<Space>fT")?.command).toBe("find.todos");
});

test("defaultKeymap binds <Space>go and <Space>gy to the GitHub line links", () => {
  const km = defaultKeymap();
  expect(km.find((b) => b.keys === "<Space>go")?.command).toBe("git.browse");
  expect(km.find((b) => b.keys === "<Space>gy")?.command).toBe("git.copyLink");
});

test("⌘K mirrors every leader binding, unless keymap.json uses ⌘K itself", () => {
  const all = withLeader(defaultKeymap(true), [], true);
  expect(all).toContainEqual(expect.objectContaining({ keys: "<D-k>gp", command: "git.push", context: "global" }));
  const own = [{ keys: "<D-k>", command: "file.save", context: "global" as const }];
  expect(withLeader(defaultKeymap(true), own, true).some((b) => b.keys === "<D-k>gp")).toBe(false);
  // a binding in normal mode would be swallowed by the capture handler all the same
  const normal = [{ keys: "<D-k>", command: "file.save", context: "normal" as const }];
  expect(withLeader(defaultKeymap(true), normal, true).some((b) => b.keys === "<D-k>gp")).toBe(false);
});

test("only withLeader's mirrors are marked as aliases", () => {
  const all = withLeader(defaultKeymap(true), [], true);
  expect(all.find((b) => b.keys === "<D-k>gp")?.alias).toBe(true);
  expect(all.find((b) => b.keys === "<Space>gp")?.alias).toBeUndefined();
});

test("⌘K mirrors a leader binding whose user spelling is canonicalized", () => {
  const user: Binding[] = [{ keys: "<space>ff", command: "find.recent", context: "normal" }];
  const all = withLeader(mergeKeymap(defaultKeymap(true), user), user, true);
  expect(all).toContainEqual(expect.objectContaining({ keys: "<D-k>ff", command: "find.recent", context: "global" }));
  // The replaced default must not leave a find.files mirror behind.
  expect(all.some((b) => b.keys === "<D-k>ff" && b.command === "find.files")).toBe(false);
});

test("the terminal keeps <C-w> and <C-s>, and hides the Alt+K leader", () => {
  const term = keysFor(withLeader(defaultKeymap(false), [], false), "terminal");
  expect(term.some((b) => b.keys === "<C-w>")).toBe(false);
  expect(term.some((b) => b.keys === "<C-s>")).toBe(false);
  expect(term.some((b) => b.keys.startsWith("<A-k>"))).toBe(false);
  expect(term.length).toBeGreaterThan(0);
  // on macOS the leader is ⌘K, which a shell does not use
  const mac = keysFor(withLeader(defaultKeymap(true), [], true), "terminal");
  expect(mac.some((b) => b.keys === "<D-k>gp")).toBe(true);
});

test("the terminal keeps the user's own Alt+K binding where Alt+K is no leader", () => {
  const user: Binding[] = [{ keys: "<A-k>x", command: "find.files", context: "global" }];
  const mac = keysFor(withLeader(mergeKeymap(defaultKeymap(true), user), user, true), "terminal");
  expect(mac.some((b) => b.keys === "<A-k>x")).toBe(true);
});

test("a focus change resets pending key sequences", () => {
  const a = { reset: vi.fn() },
    b = { reset: vi.fn() },
    target = new EventTarget();
  const stop = resetOnFocus([a, b], target);
  target.dispatchEvent(new Event("focusin"));
  expect(a.reset).toHaveBeenCalledTimes(1);
  expect(b.reset).toHaveBeenCalledTimes(1);
  stop();
  target.dispatchEvent(new Event("focusin"));
  expect(a.reset).toHaveBeenCalledTimes(1);
});

test("the vscode preset names only commands that exist, once per key, on both platforms", async () => {
  const { fallbackCommands } = await import("../../shell/commandCatalogue");
  const known = new Set(fallbackCommands().map((c) => c.id));
  for (const mac of [true, false]) {
    const preset = presetKeymap("vscode", mac);
    expect(preset.length).toBeGreaterThan(5);
    // a global F2 would also rename in the file tree and take F2 from terminal programs
    expect(preset.some((b) => b.keys === "<F2>")).toBe(false);
    expect(preset.filter((b) => !known.has(b.command)).map((b) => b.command)).toEqual([]);
    const keys = preset.map((b) => `${b.context} ${b.keys}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(preset.find((b) => b.command === "find.files")?.keys).toBe(mac ? "<D-p>" : "<C-p>");
  }
  expect(presetKeymap("vscode", true).find((b) => b.command === "term.panel")?.keys).toBe("<C-`>");
  expect(presetKeymap("vscode", false).find((b) => b.command === "term.panel")?.keys).toBe("<C-`>");
});

test("keymapPreset: none or default changes nothing, vscode sits between the defaults and keymap.json", () => {
  for (const mac of [true, false]) {
    expect(presetKeymap("default", mac)).toEqual([]);
    expect(presetKeymap("", mac)).toEqual([]);
    expect(baseKeymap("default", mac)).toEqual(defaultKeymap(mac));
  }
  const key = (all: Binding[], keys: string) => all.find((b) => parseKeys(b.keys).join("") === keys && b.context === "global");
  const base = baseKeymap("vscode", true);
  const preset = presetKeymap("vscode", true);
  // the preset comes last, after the defaults it does not replace; a key both have is there once
  expect(base.slice(-preset.length)).toEqual(preset);
  expect(base.filter((b) => b.context === "global" && b.keys === "<D-p>")).toHaveLength(1);
  // a new key: the preset adds it
  expect(key(defaultKeymap(true), "<C-`>")).toBeUndefined();
  expect(key(base, "<C-`>")?.command).toBe("term.panel");
  // a key both have with another command: the preset replaces the default
  const other = mergeKeymap([{ keys: "<D-p>", command: "find.recent", context: "global" }], preset);
  expect(key(other, "<D-p>")?.command).toBe("find.files");
  // keymap.json wins over the preset
  const user: Binding[] = [{ keys: "<C-`>", command: "file.rename", context: "global" }];
  expect(key(mergeKeymap(base, user), "<C-`>")?.command).toBe("file.rename");
  expect(key(mergeKeymap(base, [{ keys: "<C-`>", command: "", context: "global" }]), "<C-`>")).toBeUndefined();
});
