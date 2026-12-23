import { expect, test } from "vitest";
import { mergeBreakpoints, mergeCursors, parseSession, withoutCommands } from "../session";

const layout = { dir: "row", children: [{ pane: 1 }, { pane: 2 }], sizes: [0.3, 0.7] };

test("parseSession keeps a valid session and drops entries of panes that aren't in the layout", () => {
  const s = parseSession(
    JSON.stringify({
      layout,
      panes: { 1: "a.go", 2: 7, 5: "gone.go" },
      tabs: { 1: ["a.go", 3, "b.go"], 9: ["x"] },
      active: 2,
      cursors: { "a.go": 12, "b.go": -1, "c.go": 1.5 },
    }),
  );
  expect(s).toEqual({
    layout,
    panes: { 1: "a.go" },
    tabs: { 1: ["a.go", "b.go"] },
    active: 2,
    cursors: { "a.go": 12 },
    breakpoints: {},
    previews: [],
    terms: {},
  });
});

test("parseSession keeps previews and terminals of panes in the layout", () => {
  const s = parseSession(
    JSON.stringify({
      layout,
      panes: { 1: "a.md" },
      tabs: {},
      active: 1,
      cursors: {},
      previews: [1, 9, "x"],
      terms: { 2: "", 7: "lazygit", 1: 3 },
    }),
  );
  expect(s?.previews).toEqual([1]);
  expect(s?.terms).toEqual({ 2: "" });
});

test("parseSession accepts legacy number[] breakpoints and migrates to Breakpoint[]", () => {
  const s = parseSession(
    JSON.stringify({
      layout,
      panes: {},
      tabs: {},
      cursors: {},
      breakpoints: { "a.go": [9, 3, 3, 0, 1.5, "x"], "b.go": [], "c.go": "no" },
    }),
  );
  expect(s?.breakpoints).toEqual({ "a.go": [{ line: 3 }, { line: 9 }] });
});

test("parseSession accepts Breakpoint[] with conditions, logMessage, and hitCondition", () => {
  const s = parseSession(
    JSON.stringify({
      layout,
      panes: {},
      tabs: {},
      cursors: {},
      breakpoints: {
        "a.go": [
          { line: 5, condition: "i == 2" },
          { line: 8, logMessage: "msg" },
          { line: 12, hitCondition: "3" },
        ],
        "b.go": [{ line: 0 }, { line: 2.5 }],
      },
    }),
  );
  expect(s?.breakpoints).toEqual({
    "a.go": [
      { line: 5, condition: "i == 2" },
      { line: 8, logMessage: "msg" },
      { line: 12, hitCondition: "3" },
    ],
  });
});

test("mergeBreakpoints: loaded files replace theirs (an empty list clears it), the others stay", () => {
  const old = { "a.go": [{ line: 1 }], "b.go": [{ line: 2 }], "c.go": [{ line: 3 }] };
  expect(mergeBreakpoints(old, { "a.go": [{ line: 5 }, { line: 6 }], "b.go": [] })).toEqual({
    "a.go": [{ line: 5 }, { line: 6 }],
    "c.go": [{ line: 3 }],
  });
});

test("parseSession rejects broken input and falls back to the first pane", () => {
  const ok = { layout, panes: {}, tabs: {}, cursors: {} };
  for (const bad of [
    null,
    "",
    "{",
    "[]",
    JSON.stringify({ ...ok, layout: { pane: -1 } }),
    JSON.stringify({ ...ok, layout: { dir: "row", children: [{ pane: 1 }] } }),
    JSON.stringify({ ...ok, layout: { dir: "row", children: [{ pane: 1 }, { pane: 1 }] } }),
    JSON.stringify({ ...ok, layout: { ...layout, sizes: [1] } }),
    JSON.stringify({ ...ok, panes: [] }),
  ]) {
    expect(parseSession(bad)).toBeNull();
  }
  expect(parseSession(JSON.stringify({ ...ok, active: 99 }))?.active).toBe(1);
});

test("mergeCursors: newer wins and moves to the end, at most 200 files", () => {
  expect(Object.keys(mergeCursors({ a: 1, b: 2 }, { a: 5 }))).toEqual(["b", "a"]);
  const many = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`f${i}`, i]));
  const m = mergeCursors(many, { new: 1 });
  expect(Object.keys(m)).toHaveLength(200);
  expect(m.new).toBe(1);
  expect(m.f0).toBeUndefined();
});

test("withoutCommands keeps the terminal panes and drops what they would run", () => {
  const s = { terms: { 2: "make deploy", 3: "" } } as unknown as Parameters<typeof withoutCommands>[0];
  expect(withoutCommands(s).terms).toEqual({ 2: "", 3: "" });
});

test("parseSession reads the other workspaces and keeps their panes' files", () => {
  const rest = { 3: { layout: { pane: 3 }, active: 3 } };
  const text = { layout, space: 2, rest, panes: { 3: "c.go" }, tabs: { 3: ["c.go"] }, active: 3, cursors: {} };
  const s = parseSession(JSON.stringify(text))!;
  expect(s).toMatchObject({ space: 2, rest, panes: { 3: "c.go" }, tabs: { 3: ["c.go"] }, active: 1 });
  // a pane in two workspaces is a broken session
  expect(parseSession(JSON.stringify({ ...text, rest: { 3: { layout: { pane: 1 }, active: 1 } } }))).toBeNull();
});
