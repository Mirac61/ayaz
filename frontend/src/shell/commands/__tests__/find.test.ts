import { expect, test, vi } from "vitest";
import type { Files } from "../../../core/backend";
import type { PickerSource } from "../../Picker";
import type { Ctx } from "../context";
import { byRecent, findCommands, matchBuffer, splitIn } from "../find";
import { forget, remember } from "../../resume";
import type { QuickfixTools } from "../quickfix";

function setup(current?: string) {
  forget();
  const fails: string[] = [];
  const greps: { query: string; regex: boolean }[] = [];
  const scopes: (string | undefined)[] = [];
  const pickers: PickerSource[] = [];
  const files = {
    grep: (query: string, o: { regex: boolean; in?: string }) => {
      greps.push({ query, regex: o.regex });
      scopes.push(o.in);
      return { done: Promise.resolve(null), cancel() {} };
    },
  } as unknown as Files;
  const c = {
    files,
    ed: { current: () => (current ? { path: current } : undefined) },
    qf: {},
    run() {},
    say() {},
    fail: (m: string) => fails.push(m),
    setPicker: (p: PickerSource | null) => p && pickers.push(p),
  } as unknown as Ctx;
  const cmds = findCommands(c, {} as QuickfixTools);
  const run = (id: string) => cmds.find((x) => x.id === id)!.run();
  return { greps, scopes, pickers, fails, run };
}

test("find.todos opens a regex search that starts at once; find.grep stays literal afterwards", () => {
  const { greps, pickers, run } = setup();
  run("find.todos");
  const todos = pickers[0];
  expect(todos.initial).toBe("\\b(TODO|FIXME|HACK|XXX)\\b");
  void todos.query(todos.initial!, () => {});
  expect(greps).toEqual([{ query: todos.initial, regex: true }]);

  run("find.grep");
  expect(pickers[1].initial).toBeUndefined();
  void pickers[1].query("TODO", () => {});
  expect(greps[1]).toEqual({ query: "TODO", regex: false });
});

test("find.toggleRegex still applies to find.grep and not to find.todos", () => {
  const { greps, pickers, run } = setup();
  run("find.toggleRegex");
  run("find.grep");
  void pickers[0].query("a.b", () => {});
  expect(greps[0].regex).toBe(true);
  run("find.todos");
  void pickers[1].query(pickers[1].initial!, () => {});
  expect(greps[1].regex).toBe(true);
});

test("find.resume reopens the last search with its text and its own regex; with none it says so", () => {
  const { greps, pickers, fails, run } = setup();
  run("find.resume");
  expect(fails).toEqual(["No picker to resume yet"]);
  expect(pickers).toEqual([]);

  run("find.todos");
  remember(pickers[0], "FIXME");
  run("find.toggleRegex"); // toggled off afterwards: the resumed todo search stays a regex
  run("find.toggleRegex");
  run("find.resume");
  expect(pickers[1]).toMatchObject({ title: pickers[0].title, initial: "FIXME" });
  void pickers[1].query("FIXME", () => {});
  expect(greps[0]).toEqual({ query: "FIXME", regex: true });
});

test("matchBuffer prefers the exact file name, else a unique part", () => {
  const paths = ["src/main.ts", "src/main.test.ts", "docs/readme.md"];
  expect(matchBuffer(paths, "main.ts")).toBe("src/main.ts");
  expect(matchBuffer(paths, "read")).toBe("docs/readme.md");
  expect(matchBuffer(paths, "main")).toEqual(["src/main.ts", "src/main.test.ts"]);
  expect(matchBuffer(paths, "nope")).toEqual([]);
  expect(matchBuffer(["main.ts", "src/main.ts"], "main.ts")).toBe("main.ts");
});

test("byRecent lifts recent files over close matches, not over a clearly better one", () => {
  const m = (path: string, score: number) => ({ path, score });
  const ms = [m("a/main.go", 100), m("b/main.go", 95), m("c/main.go", 90), m("d/x.go", 40)];
  // the newest file passes a slightly better match; an older recent one only gains a little
  expect(byRecent(ms, ["c/main.go", "d/x.go"]).map((x) => x.path)).toEqual(["c/main.go", "a/main.go", "b/main.go", "d/x.go"]);
  expect(byRecent(ms, []).map((x) => x.path)).toEqual(ms.map((x) => x.path));
});

test("splitIn takes a trailing in: off the text", () => {
  expect(splitIn("foo bar in:src,*.go")).toEqual({ text: "foo bar", in: "src,*.go" });
  expect(splitIn("foo in:")).toEqual({ text: "foo", in: "" });
  expect(splitIn("in:src")).toEqual({ text: "in:src", in: "" }); // nothing to search for yet: the text itself
  expect(splitIn("a in:b c")).toEqual({ text: "a in:b c", in: "" });
});

test("find.grepFolder searches the open file's folder; a typed in: replaces that scope", () => {
  vi.stubGlobal("document", { activeElement: null });
  const { greps, scopes, pickers, fails, run } = setup("src/shell/Tree.tsx");
  run("find.grepFolder");
  expect(pickers[0].title).toContain('"src/shell/"');
  void pickers[0].query("Search", () => {});
  void pickers[0].query("Search in:*.go", () => {});
  expect(greps.map((g) => g.query)).toEqual(["Search", "Search"]);
  expect(scopes).toEqual(["src/shell", "*.go"]);

  const lib = setup("/usr/lib/go/x.go");
  lib.run("find.grepFolder");
  expect(lib.fails).toEqual(["Search in folder works for files in the workspace only"]);
  expect(fails).toEqual([]);
  vi.unstubAllGlobals();
});
