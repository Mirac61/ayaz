import { afterEach, expect, test, vi } from "vitest";
import { EditorState } from "@codemirror/state";

afterEach(() => vi.restoreAllMocks());
import { jumpToDefinition } from "@codemirror/lsp-client";
import { canRename, codeActions, hasLsp, references, runCommand, showHover } from "../../../editor/lsp";
import type { Ctx } from "../context";
import { lspCommands } from "../lsp";
import { copilot } from "../../../editor/copilot";
import { backend } from "../../../core/backend";
import { fileUri } from "../../../editor/lsp";
import type { PickerSource } from "../../Picker";

vi.mock("@codemirror/lsp-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@codemirror/lsp-client")>()),
  jumpToDefinition: vi.fn(),
}));

vi.mock("../../../editor/lsp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../editor/lsp")>()),
  showHover: vi.fn(),
  hasLsp: vi.fn(),
  canRename: vi.fn().mockResolvedValue(true),
  codeActions: vi.fn(),
  references: vi.fn(),
  runCommand: vi.fn().mockResolvedValue(undefined),
}));

async function runLspFormat(formatImpl: (force: boolean) => Promise<string>) {
  const log: string[] = [];
  const c = {
    ed: { format: (force = false) => formatImpl(force) },
    say: (m: string) => void log.push(`say ${m}`),
    fail: (m: string) => void log.push(`fail ${m}`),
  } as unknown as Ctx;
  const cmd = lspCommands(c, {} as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === "lsp.format")!;
  await cmd.run("");
  return log;
}

test("lsp.format reports success, skipped, none, and errors accurately", async () => {
  let forced = false;
  expect(
    await runLspFormat(async (force) => {
      forced = force;
      return "external";
    }),
  ).toEqual(["say Formatted"]);
  expect(forced).toBe(true);

  expect(await runLspFormat(async () => "skipped")).toEqual(["say Skipped formatting (document changed)"]);
  expect(await runLspFormat(async () => "none")).toEqual(["fail No formatter available for this file"]);
  expect(
    await runLspFormat(async () => {
      throw new Error("formatter not found: clang-format");
    }),
  ).toEqual(["fail formatter not found: clang-format"]);
});

test("lsp.hover reports missing info neutrally", async () => {
  const info = vi.fn();
  const say = vi.fn();
  const fail = vi.fn();
  vi.mocked(showHover).mockResolvedValue(false);
  const c = {
    ws: { id: "w" },
    ed: { activeView: () => ({}), current: () => ({ path: "src/a.go" }) },
    info,
    say,
    fail,
  } as unknown as Ctx;
  const cmd = lspCommands(c, {} as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === "lsp.hover")!;

  await cmd.run("");

  expect(info).toHaveBeenCalledWith("No hover info here");
  expect(say).not.toHaveBeenCalled();
  expect(fail).not.toHaveBeenCalled();
});

test("lsp.definition reports missing server and failed jumpToDefinition", async () => {
  const fail = vi.fn();
  const c = {
    ws: { id: "w" },
    ed: { activeView: () => ({}), current: () => ({ path: "src/a.go" }) },
    fail,
  } as unknown as Ctx;
  const cmd = lspCommands(c, {} as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === "lsp.definition")!;

  vi.mocked(hasLsp).mockReturnValueOnce(false);
  await cmd.run("");
  expect(fail).toHaveBeenCalledTimes(1);
  expect(jumpToDefinition).not.toHaveBeenCalled();

  fail.mockClear();
  vi.mocked(hasLsp).mockReturnValueOnce(true);
  vi.mocked(jumpToDefinition).mockReturnValueOnce(false);
  await cmd.run("");
  expect(fail).toHaveBeenCalledWith("Definition lookup is not available here");

  fail.mockClear();
  vi.mocked(hasLsp).mockReturnValueOnce(true);
  vi.mocked(jumpToDefinition).mockReturnValueOnce(true);
  await cmd.run("");
  expect(fail).not.toHaveBeenCalled();
});

test("lsp.codeAction reports an empty list as info", async () => {
  const info = vi.fn();
  const say = vi.fn();
  vi.mocked(codeActions).mockResolvedValue([]);
  const c = {
    ws: { id: "w" },
    ed: { activeView: () => ({ state: EditorState.create({ doc: "" }) }), current: () => ({ path: "src/a.go" }) },
    info,
    say,
    fail: vi.fn(),
  } as unknown as Ctx;
  const cmd = lspCommands(c, {} as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === "lsp.codeAction")!;

  await cmd.run("");

  expect(info).toHaveBeenCalledWith("No code actions here");
  expect(say).not.toHaveBeenCalled();
});

test("lsp.codeAction still offers inline rename when no code actions are available", async () => {
  vi.mocked(codeActions).mockResolvedValue([]);
  vi.mocked(references).mockResolvedValue(null);
  const setPicker = vi.fn();
  const c = {
    ws: { id: "w", root: "/proj" },
    ed: {
      activeView: () => ({ state: EditorState.create({ doc: "value", selection: { anchor: 2 } }) }),
      current: () => ({ path: "src/a.ts" }),
    },
    setPicker,
    fail: vi.fn(),
  } as unknown as Ctx;
  const cmd = lspCommands(c, {} as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === "lsp.codeAction")!;

  await cmd.run("");

  const source = setPicker.mock.calls[0][0] as PickerSource;
  expect(source.placeholder).toBe("Filter actions...");
  expect(source.unit).toEqual(["action", "actions"]);
  expect(source.footerRight).toBe("Esc cancel");
  const only = await source.query("", () => {});
  expect(only).toHaveLength(1);
  expect(only[0]).toMatchObject({ id: "inline-rename", label: "Rename symbol (value)", hint: "F2" });
  expect(only[0].svg).toBeTruthy();
});

test("lsp.codeAction opens a preview picker with inline rename and reference count", async () => {
  const view = {
    state: EditorState.create({ doc: "const value = 1;", selection: { anchor: 6 } }),
  };
  vi.mocked(references).mockResolvedValue([
    { path: "src/a.ts", line: 1, col: 6, len: 5, text: "" },
    { path: "src/a.ts", line: 2, col: 6, len: 5, text: "" },
    { path: "src/b.ts", line: 4, col: 2, len: 5, text: "" },
    { path: "src/b.ts", line: 9, col: 2, len: 5, text: "" },
  ]);
  vi.mocked(codeActions).mockResolvedValue([
    {
      title: "Extract function...",
      kind: "refactor.extract",
      edit: {
        changes: {
          [fileUri("/proj", "src/a.ts")]: [
            {
              range: { start: { line: 0, character: 6 }, end: { line: 0, character: 11 } },
              newText: "result",
            },
          ],
        },
      },
    },
  ]);
  const setPicker = vi.fn();
  const c = {
    ws: { id: "w", root: "/proj" },
    ed: { activeView: () => view, current: () => ({ path: "src/a.ts" }), applyEdit: vi.fn() },
    setPicker,
    fail: vi.fn(),
    say: vi.fn(),
  } as unknown as Ctx;
  const cmd = lspCommands(c, {} as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === "lsp.codeAction")!;

  await cmd.run("");

  const source = setPicker.mock.calls[0][0] as PickerSource;
  let items = await source.query("", (updated) => {
    items = updated;
  });
  await vi.waitFor(() => expect(items[1]?.hint).toBe("F2 · 4 refs"));
  expect(items.map((item) => item.label)).toEqual(["Extract function...", "Rename symbol (value)"]);
  expect(items[0].svg).toBeTruthy();
  expect(items[1].svg).toBeTruthy();
  const preview = await source.preview!(items[0], 0);
  expect(preview?.title).toContain("+1 −1");
  expect(preview?.badge).toBe("preview");
  expect(preview?.text).toBe("const value = 1;\nconst result = 1;");

  source.key!.run();
  const rename = setPicker.mock.calls[1][0] as PickerSource;
  expect(rename.title).toBe("Inline rename");
  expect(rename.initial).toBe("value");
  expect(rename.footerRight).toBe("Esc cancel");
  expect(await rename.query("renamed", () => {})).toEqual([{ id: "renamed", label: "Rename to renamed" }]);
});

test("lsp.references populates quickfix and opens the references picker with symbol name", async () => {
  const locs = [
    { path: "app/swap.go", line: 16, col: 6, len: 4, text: "type Swap struct {" },
    { path: "app/swap_test.go", line: 9, col: 12, len: 4, text: "s := Swap{}" },
  ];
  vi.mocked(references).mockResolvedValue(locs);
  const setPicker = vi.fn();
  const pickerSource = { title: "Quickfix: References: Swap" } as PickerSource;
  const q = {
    withText: vi.fn().mockResolvedValue(locs),
    set: vi.fn(),
    picker: vi.fn().mockReturnValue(pickerSource),
  };
  const c = {
    ws: { id: "w", root: "/proj" },
    ed: {
      activeView: () => ({ state: EditorState.create({ doc: "type Swap struct {", selection: { anchor: 6 } }) }),
      current: () => ({ path: "app/swap.go" }),
    },
    setPicker,
    fail: vi.fn(),
  } as unknown as Ctx;
  const cmd = lspCommands(c, q as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === "lsp.references")!;

  await cmd.run("");

  expect(q.set).toHaveBeenCalledWith("References: Swap", locs);
  expect(setPicker).toHaveBeenCalledWith(pickerSource);
});

test("lsp.codeAction keeps only refactoring, quickfix, and import actions", async () => {
  vi.mocked(references).mockResolvedValue(null);
  vi.mocked(codeActions).mockResolvedValue([
    { title: "Browse documentation for type Swap", kind: "source.doc", command: { title: "", command: "gopls.doc" } },
    { title: 'Split package "app"', kind: "source.splitPackage", command: { title: "", command: "gopls.split_package" } },
    { title: 'Show compiler optimization details for "7e"', kind: "source.gc_details" },
    { title: "Browse gopls feature documentation", kind: "gopls.doc.features" },
    { title: "Add test for cacheDir", kind: "source.addTest", command: { title: "", command: "gopls.add_test" } },
    { title: "Extract declarations to new file", kind: "refactor.extract.toNewFile" },
    { title: "Extract function", kind: "refactor.extract.function", data: { id: 1 } },
    { title: "Organize Imports", kind: "source.organizeImports", edit: { changes: {} } },
  ]);
  const setPicker = vi.fn();
  const c = {
    ws: { id: "w", root: "/proj" },
    ed: {
      activeView: () => ({ state: EditorState.create({ doc: "type Swap struct {}", selection: { anchor: 6 } }) }),
      current: () => ({ path: "app/swap.go" }),
    },
    setPicker,
    fail: vi.fn(),
  } as unknown as Ctx;
  const cmd = lspCommands(c, {} as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === "lsp.codeAction")!;

  await cmd.run("");

  const source = setPicker.mock.calls[0][0] as PickerSource;
  const items = await source.query("", () => {});
  expect(items.map((it) => it.label)).toEqual(["Extract function", "Rename symbol (Swap)", "Organize Imports"]);
});

test("lsp.codeAction hides Rename symbol when prepareRename says the token is not renameable", async () => {
  vi.mocked(canRename).mockResolvedValueOnce(false);
  vi.mocked(codeActions).mockResolvedValue([]);
  const info = vi.fn();
  const setPicker = vi.fn();
  const c = {
    ws: { id: "w", root: "/proj" },
    ed: {
      activeView: () => ({ state: EditorState.create({ doc: 'if dir == "" {}', selection: { anchor: 1 } }) }),
      current: () => ({ path: "app/swap.go" }),
    },
    setPicker,
    info,
    fail: vi.fn(),
  } as unknown as Ctx;
  const cmd = lspCommands(c, {} as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === "lsp.codeAction")!;

  await cmd.run("");

  expect(setPicker).not.toHaveBeenCalled();
  expect(info).toHaveBeenCalledWith("No code actions here");
});

test("lsp.codeAction prompts for a name with live preview before applying Extract function", async () => {
  const uri = fileUri("/proj", "app/swap.go");
  const doc = "func cacheDir(dir string) string {\n\treturn dir\n}";
  const applyEdit = vi.fn().mockResolvedValue(["app/swap.go"]);
  const setPicker = vi.fn();
  vi.mocked(references).mockResolvedValue(null);
  vi.mocked(codeActions).mockResolvedValue([
    {
      title: "Extract function",
      kind: "refactor.extract.function",
      edit: {
        changes: {
          [uri]: [
            {
              range: { start: { line: 1, character: 1 }, end: { line: 1, character: 11 } },
              newText: "return newFunction(dir)",
            },
            {
              range: { start: { line: 2, character: 1 }, end: { line: 2, character: 1 } },
              newText: "\n\nfunc newFunction(dir string) string {\n\treturn dir\n}",
            },
          ],
        },
      },
    },
  ]);
  const c = {
    ws: { id: "w", root: "/proj" },
    ed: {
      activeView: () => ({ state: EditorState.create({ doc, selection: { anchor: 36 } }) }),
      current: () => ({ path: "app/swap.go" }),
      applyEdit,
    },
    setPicker,
    fail: vi.fn(),
  } as unknown as Ctx;
  const cmd = lspCommands(c, {} as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === "lsp.codeAction")!;

  await cmd.run("");

  const refactor = setPicker.mock.calls[0][0] as PickerSource;
  const items = await refactor.query("", () => {});
  await refactor.pick(items[0], 0, false);

  expect(applyEdit).not.toHaveBeenCalled();
  const naming = setPicker.mock.calls[1][0] as PickerSource;
  expect(naming.title).toBe("Extract function");
  expect(naming.initial).toBe("newFunction");
  const renamedItems = await naming.query("resolveCacheDir", () => {});
  expect(renamedItems).toEqual([{ id: "resolveCacheDir", label: "Extract function as resolveCacheDir" }]);

  const preview = await naming.preview!(renamedItems[0], 0);
  expect(preview?.text).toContain("func resolveCacheDir(dir string) string {");
  expect(preview?.text).not.toContain("newFunction");

  await naming.pick(renamedItems[0], 0, false);
  expect(applyEdit).toHaveBeenCalledTimes(1);
  const applied = applyEdit.mock.calls[0][0];
  expect(applied.changes[uri][0].newText).toBe("return resolveCacheDir(dir)");
  expect(applied.changes[uri][1].newText).toContain("func resolveCacheDir(dir string) string {");
});

test("named extraction renames identifiers only, keeps literals/comments and runs the action command", async () => {
  const uri = fileUri("/proj", "src/a.js");
  const doc = 'function run(item) {\n  console.log("newFunction");\n  // newFunction\n  item.newFunction();\n  return true;\n}';
  const applyEdit = vi.fn().mockResolvedValue(["src/a.js"]);
  const setPicker = vi.fn();
  const command = { title: "Extract function", command: "test.extract", arguments: [] };
  vi.mocked(runCommand).mockClear();
  vi.mocked(references).mockResolvedValue(null);
  vi.mocked(codeActions).mockResolvedValue([
    {
      title: "Extract function",
      kind: "refactor.extract.function",
      command,
      edit: {
        changes: {
          [uri]: [
            {
              range: { start: { line: 0, character: 0 }, end: { line: 5, character: 1 } },
              newText:
                'function run(item) {\n  console.log("newFunction");\n  // newFunction\n  item.newFunction();\n  return newFunction();\n}\n\nfunction newFunction() {\n  return true;\n}',
            },
          ],
        },
      },
    },
  ]);
  const view = { state: EditorState.create({ doc, selection: { anchor: 5 } }) };
  const c = {
    ws: { id: "w", root: "/proj" },
    ed: { activeView: () => view, current: () => ({ path: "src/a.js" }), applyEdit },
    setPicker,
    fail: vi.fn(),
  } as unknown as Ctx;
  const cmd = lspCommands(c, {} as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === "lsp.codeAction")!;

  await cmd.run("");
  const refactor = setPicker.mock.calls[0][0] as PickerSource;
  const items = await refactor.query("", () => {});
  await refactor.pick(items[0], 0, false);

  const naming = setPicker.mock.calls[1][0] as PickerSource;
  expect(naming.initial).toBe("newFunction");
  const renamedItems = await naming.query("$$", () => {});
  expect(renamedItems).toEqual([{ id: "$$", label: "Extract function as $$" }]);
  await naming.pick(renamedItems[0], 0, false);

  const text = applyEdit.mock.calls[0][0].changes[uri][0].newText;
  expect(text).toContain("return $$();");
  expect(text).toContain("function $$() {");
  expect(text).toContain('console.log("newFunction")');
  expect(text).toContain("// newFunction");
  expect(text).toContain("item.newFunction();");
  expect(runCommand).toHaveBeenCalledWith(view, command);
});

test("lsp.codeAction finds the newly extracted gopls function when the edit rewrites the enclosing function", async () => {
  const uri = fileUri("/proj", "app/swap.go");
  const doc = "func writeAtomic(file string) error {\n\t_ = T{newFunction1: 1}\n\treturn nil\n}";
  const applyEdit = vi.fn().mockResolvedValue(["app/swap.go"]);
  const setPicker = vi.fn();
  vi.mocked(references).mockResolvedValue(null);
  vi.mocked(codeActions).mockResolvedValue([
    {
      title: "Extract function",
      kind: "refactor.extract.function",
      edit: {
        documentChanges: [
          {
            textDocument: { uri },
            edits: [
              {
                range: { start: { line: 0, character: 0 }, end: { line: 3, character: 1 } },
                newText:
                  "func writeAtomic(file string) error {\n\t_ = T{newFunction1: 1}\n\treturn newFunction1()\n}\n\nfunc newFunction1() error {\n\treturn nil\n}",
              },
            ],
          },
        ],
      },
    },
  ]);
  const c = {
    ws: { id: "w", root: "/proj" },
    ed: {
      activeView: () => ({ state: EditorState.create({ doc, selection: { anchor: 39 } }) }),
      current: () => ({ path: "app/swap.go" }),
      applyEdit,
    },
    setPicker,
    fail: vi.fn(),
  } as unknown as Ctx;
  const cmd = lspCommands(c, {} as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === "lsp.codeAction")!;

  await cmd.run("");
  const refactor = setPicker.mock.calls[0][0] as PickerSource;
  const items = await refactor.query("", () => {});
  await refactor.pick(items[0], 0, false);

  const naming = setPicker.mock.calls[1][0] as PickerSource;
  expect(naming.initial).toBe("newFunction1");
  const renamedItems = await naming.query("flushTmp", () => {});
  await naming.pick(renamedItems[0], 0, false);

  const applied = applyEdit.mock.calls[0][0];
  const text = applied.documentChanges[0].edits[0].newText;
  expect(text).toContain("func writeAtomic(file string) error {");
  expect(text).toContain("_ = T{newFunction1: 1}");
  expect(text).toContain("return flushTmp()");
  expect(text).toContain("func flushTmp() error {");
  expect(text).not.toContain("func newFunction1");
});

test("named extraction keeps unrelated field names in moved code from a separate insertion edit", async () => {
  const uri = fileUri("/proj", "app/swap.go");
  const doc = "func writeAtomic(file string) error {\n\t_ = T{newFunction1: 1}\n\treturn nil\n}";
  const applyEdit = vi.fn().mockResolvedValue(["app/swap.go"]);
  const setPicker = vi.fn();
  vi.mocked(references).mockResolvedValue(null);
  vi.mocked(codeActions).mockResolvedValue([
    {
      title: "Extract function",
      kind: "refactor.extract.function",
      edit: {
        documentChanges: [
          {
            textDocument: { uri },
            edits: [
              {
                range: { start: { line: 1, character: 0 }, end: { line: 3, character: 0 } },
                newText: "\treturn newFunction1()\n",
              },
              {
                range: { start: { line: 3, character: 1 }, end: { line: 3, character: 1 } },
                newText: "\n\nfunc newFunction1() error {\n\t_ = T{newFunction1: 1}\n\treturn nil\n}",
              },
            ],
          },
        ],
      },
    },
  ]);
  const c = {
    ws: { id: "w", root: "/proj" },
    ed: {
      activeView: () => ({ state: EditorState.create({ doc, selection: { anchor: 39 } }) }),
      current: () => ({ path: "app/swap.go" }),
      applyEdit,
    },
    setPicker,
    fail: vi.fn(),
  } as unknown as Ctx;
  const cmd = lspCommands(c, {} as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === "lsp.codeAction")!;

  await cmd.run("");
  const refactor = setPicker.mock.calls[0][0] as PickerSource;
  const items = await refactor.query("", () => {});
  await refactor.pick(items[0], 0, false);

  const naming = setPicker.mock.calls[1][0] as PickerSource;
  expect(naming.initial).toBe("newFunction1");
  const renamedItems = await naming.query("flushTmp", () => {});
  await naming.pick(renamedItems[0], 0, false);

  const applied = applyEdit.mock.calls[0][0];
  expect(applied.documentChanges[0].edits[0].newText).toBe("\treturn flushTmp()\n");
  const moved = applied.documentChanges[0].edits[1].newText;
  expect(moved).toContain("_ = T{newFunction1: 1}");
  expect(moved).toContain("func flushTmp() error {");
  expect(moved).not.toContain("func newFunction1");
});

test("named extraction renames a new call even when an unrelated function uses the same name", async () => {
  const uri = fileUri("/proj", "app/swap.go");
  const doc = [
    "func other(newFunction1 func() error) error {",
    "\treturn newFunction1()",
    "}",
    "",
    "func work() error {",
    "\treturn nil",
    "}",
  ].join("\n");
  const applyEdit = vi.fn().mockResolvedValue(["app/swap.go"]);
  const setPicker = vi.fn();
  vi.mocked(references).mockResolvedValue(null);
  vi.mocked(codeActions).mockResolvedValue([
    {
      title: "Extract function",
      kind: "refactor.extract.function",
      edit: {
        documentChanges: [
          {
            textDocument: { uri },
            edits: [
              {
                range: { start: { line: 5, character: 0 }, end: { line: 5, character: 11 } },
                newText: "\treturn newFunction1()",
              },
              {
                range: { start: { line: 6, character: 1 }, end: { line: 6, character: 1 } },
                newText: "\n\nfunc newFunction1() error {\n\treturn nil\n}",
              },
            ],
          },
        ],
      },
    },
  ]);
  const c = {
    ws: { id: "w", root: "/proj" },
    ed: {
      activeView: () => ({ state: EditorState.create({ doc, selection: { anchor: 70 } }) }),
      current: () => ({ path: "app/swap.go" }),
      applyEdit,
    },
    setPicker,
    fail: vi.fn(),
  } as unknown as Ctx;
  const cmd = lspCommands(c, {} as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === "lsp.codeAction")!;

  await cmd.run("");
  const refactor = setPicker.mock.calls[0][0] as PickerSource;
  const items = await refactor.query("", () => {});
  await refactor.pick(items[0], 0, false);

  const naming = setPicker.mock.calls[1][0] as PickerSource;
  expect(naming.initial).toBe("newFunction1");
  const renamedItems = await naming.query("flushTmp", () => {});
  await naming.pick(renamedItems[0], 0, false);

  const applied = applyEdit.mock.calls[0][0];
  expect(applied.documentChanges[0].edits[0].newText).toBe("\treturn flushTmp()");
  expect(applied.documentChanges[0].edits[1].newText).toContain("func flushTmp() error {");
  expect(applied.documentChanges[0].edits[1].newText).not.toContain("func newFunction1");
});

test("named extraction preserves unrelated locals inside a whole-function edit", async () => {
  const uri = fileUri("/proj", "app/swap.go");
  const doc = [
    "func work() {",
    "\t{",
    "\t\tnewFunction1 := 1",
    "\t\tflushTmp := 2",
    "\t\tprintln(newFunction1, flushTmp)",
    "\t}",
    "\tprintln()",
    "}",
    "",
  ].join("\n");
  const applyEdit = vi.fn().mockResolvedValue(["app/swap.go"]);
  const setPicker = vi.fn();
  vi.mocked(references).mockResolvedValue(null);
  vi.mocked(codeActions).mockResolvedValue([
    {
      title: "Extract function",
      kind: "refactor.extract.function",
      edit: {
        documentChanges: [
          {
            textDocument: { uri },
            edits: [
              {
                range: { start: { line: 0, character: 0 }, end: { line: 7, character: 1 } },
                newText: [
                  "func work() {",
                  "\t{",
                  "\t\tnewFunction1 := 1",
                  "\t\tflushTmp := 2",
                  "\t\tprintln(newFunction1, flushTmp)",
                  "\t}",
                  "\tnewFunction1()",
                  "}",
                  "",
                  'func newFunction1() { println("extracted") }',
                ].join("\n"),
              },
            ],
          },
        ],
      },
    },
  ]);
  const c = {
    ws: { id: "w", root: "/proj" },
    ed: {
      activeView: () => ({ state: EditorState.create({ doc, selection: { anchor: 20 } }) }),
      current: () => ({ path: "app/swap.go" }),
      applyEdit,
    },
    setPicker,
    fail: vi.fn(),
  } as unknown as Ctx;
  const cmd = lspCommands(c, {} as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === "lsp.codeAction")!;

  await cmd.run("");
  const refactor = setPicker.mock.calls[0][0] as PickerSource;
  const items = await refactor.query("", () => {});
  await refactor.pick(items[0], 0, false);

  const naming = setPicker.mock.calls[1][0] as PickerSource;
  expect(naming.initial).toBe("newFunction1");
  const renamedItems = await naming.query("flushTmp", () => {});
  await naming.pick(renamedItems[0], 0, false);

  const text = applyEdit.mock.calls[0][0].documentChanges[0].edits[0].newText;
  expect(text).toContain("newFunction1 := 1");
  expect(text).toContain("println(newFunction1, flushTmp)");
  expect(text).toContain("\tflushTmp()");
  expect(text).toContain("func flushTmp() {");
  expect(text).not.toContain("func newFunction1");
});

function copilotCmd(id: string) {
  const say = vi.fn();
  const fail = vi.fn();
  const c = { ws: { id: "w", root: "/proj" }, say, fail } as unknown as Ctx;
  const cmd = lspCommands(c, {} as unknown as Parameters<typeof lspCommands>[1]).find((x) => x.id === id)!;
  return { cmd, say, fail };
}

test("copilot.signIn copies the code, opens the sign-in dialog without stealing focus, and closes it on finish", async () => {
  const open = vi.spyOn(backend, "openURL").mockResolvedValue();
  const copy = vi.spyOn(backend, "copy").mockResolvedValue();
  let sawOpenDialog = false;
  const signIn = vi.spyOn(copilot, "signIn").mockImplementation(async (_w, _r, show) => {
    show("ABCD-1234", "https://github.com/login/device");
    sawOpenDialog = copilot.getView().dialogOpen;
    await Promise.resolve();
  });
  const ok = copilotCmd("copilot.signIn");
  await ok.cmd.run("");
  expect(sawOpenDialog).toBe(true);
  expect(copy).toHaveBeenCalledWith("ABCD-1234");
  // GitHub only opens when the user clicks the dialog button, never blindly before seeing the code
  expect(open).not.toHaveBeenCalled();
  expect(ok.say).toHaveBeenCalledWith("Copilot: signed in");
  expect(copilot.getView().dialogOpen).toBe(false);

  signIn.mockRejectedValue(new Error("timed out"));
  const bad = copilotCmd("copilot.signIn");
  await bad.cmd.run("");
  expect(bad.fail).toHaveBeenCalledWith("timed out");
  expect(copilot.getView().dialogOpen).toBe(false);

  signIn.mockRejectedValue(new Error("Copilot sign-in cancelled"));
  const cancelled = copilotCmd("copilot.signIn");
  await cancelled.cmd.run("");
  expect(cancelled.fail).not.toHaveBeenCalled();
});

test("copilot.signIn reports a failed copy without stopping the sign-in", async () => {
  vi.spyOn(backend, "copy").mockRejectedValue(new Error("no clipboard"));
  vi.spyOn(copilot, "signIn").mockImplementation(async (_w, _r, show) => {
    show("ABCD", "https://github.com/login/device");
    await Promise.resolve();
  });
  const { cmd, say, fail } = copilotCmd("copilot.signIn");
  await cmd.run("");
  await vi.waitFor(() => expect(fail).toHaveBeenCalledWith("Copilot: copying the code failed"));
  expect(say).toHaveBeenCalledWith("Copilot: signed in");
});

test("copilot.signIn reopens the dialog when a device code is active, refuses otherwise, and sign out reports", async () => {
  vi.spyOn(copilot, "signingIn", "get").mockReturnValue(true);
  const running = copilotCmd("copilot.signIn");
  await running.cmd.run("");
  expect(running.fail).toHaveBeenCalledWith("Copilot: a sign-in is already running");

  copilot.info = { state: "signed-out", code: "4CA0-45F6" };
  copilot.closeDialog();
  const reopen = copilotCmd("copilot.signIn");
  await reopen.cmd.run("");
  expect(reopen.fail).not.toHaveBeenCalled();
  expect(copilot.getView().dialogOpen).toBe(true);
  copilot.closeDialog();
  copilot.info = { state: "unknown" };

  vi.spyOn(copilot, "signOut").mockResolvedValue();
  const out = copilotCmd("copilot.signOut");
  await out.cmd.run("");
  expect(out.say).toHaveBeenCalledWith("Copilot: signed out");
});
