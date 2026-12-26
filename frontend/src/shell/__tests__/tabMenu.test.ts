import { afterEach, expect, test, vi } from "vitest";
import { revealLabel } from "../../core/keymap";
import { editorMenuItems, fileTabMenuItems, tabMenuFile } from "../Workbench";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("fileTabMenuItems disables the reveal item in remote mode", () => {
  vi.stubGlobal("window", { location: { search: "?remote=1&host=vm&folder=/proj" } });
  const remoteItems = fileTabMenuItems({ closeOthers: () => {}, copyPath: () => {}, reveal: () => {} });
  const remoteReveal = remoteItems.find((it) => it.label === revealLabel());
  expect(remoteReveal?.disabled).toBe(true);

  vi.stubGlobal("window", { location: { search: "" } });
  const localItems = fileTabMenuItems({ closeOthers: () => {}, copyPath: () => {}, reveal: () => {} });
  const localReveal = localItems.find((it) => it.label === revealLabel());
  expect(localReveal?.disabled).toBe(false);
});

test("tabMenuFile strips the component:// prefix so copy and reveal name the file", () => {
  expect(tabMenuFile("component://src/Card.tsx")).toBe("src/Card.tsx");
  expect(tabMenuFile("src/Card.tsx")).toBe("src/Card.tsx");
  expect(tabMenuFile("term://shell")).toBe("term://shell");
  expect(tabMenuFile("")).toBe("");
});

test("fileTabMenuItems drops the path actions for a tab that is not a file", () => {
  const market = fileTabMenuItems({ closeOthers: () => {} });
  expect(market.map((it) => it.label)).toEqual(["Close others"]);

  vi.stubGlobal("window", { location: { search: "" } });
  const file = fileTabMenuItems({ closeOthers: () => {}, copyPath: () => {}, reveal: () => {} });
  expect(file.map((it) => it.label)).toEqual(["Close others", "Copy relative path", revealLabel()]);
});

test("editorMenuItems provides icons and platform shortcuts for every item", () => {
  const noop = () => {};
  const ops = {
    selected: false,
    editable: true,
    hasLsp: true,
    cut: noop,
    copy: noop,
    paste: noop,
    selectAll: noop,
    refactor: noop,
    rename: noop,
    definition: noop,
    references: noop,
    callers: noop,
    callees: noop,
    format: noop,
  };
  const macItems = editorMenuItems(ops, true);
  expect(macItems.every((it) => Boolean(it.icon))).toBe(true);
  expect(macItems.map((it) => [it.label, it.hint])).toEqual([
    ["Cut", "⌘X"],
    ["Copy", "⌘C"],
    ["Paste", "⌘V"],
    ["Select all", "⌘A"],
    ["Refactor…", "⌘."],
    ["Rename symbol", "F2"],
    ["Go to definition", "F12"],
    ["Find references", "⇧F12"],
    ["Show callers", "Space ci"],
    ["Show called functions", "Space co"],
    ["Format document", "⇧⌥F"],
  ]);
  expect(macItems[0].disabled).toBe(true);
  expect(macItems[1].disabled).toBe(true);
  expect(macItems[2].disabled).toBe(false);

  const linuxItems = editorMenuItems({ ...ops, selected: true, hasLsp: false }, false);
  expect(linuxItems.map((it) => it.hint)).toEqual([
    "Ctrl+X",
    "Ctrl+C",
    "Ctrl+V",
    "Ctrl+A",
    "Ctrl+.",
    "F2",
    "F12",
    "Shift+F12",
    "Space ci",
    "Space co",
    "Shift+Alt+F",
  ]);
  expect(linuxItems.find((it) => it.label === "Refactor…")?.disabled).toBe(true);
  expect(linuxItems.find((it) => it.label === "Go to definition")?.disabled).toBe(true);

  const readOnlyLsp = editorMenuItems({ ...ops, editable: false, hasLsp: true }, true);
  expect(readOnlyLsp.find((it) => it.label === "Refactor…")?.disabled).toBe(true);
  expect(readOnlyLsp.find((it) => it.label === "Rename symbol")?.disabled).toBe(true);
  expect(readOnlyLsp.find((it) => it.label === "Format document")?.disabled).toBe(true);
  expect(readOnlyLsp.find((it) => it.label === "Go to definition")?.disabled).toBe(false);
  expect(readOnlyLsp.find((it) => it.label === "Find references")?.disabled).toBe(false);
  expect(readOnlyLsp.find((it) => it.label === "Show callers")?.disabled).toBe(false);
  expect(readOnlyLsp.find((it) => it.label === "Show called functions")?.disabled).toBe(false);
});
