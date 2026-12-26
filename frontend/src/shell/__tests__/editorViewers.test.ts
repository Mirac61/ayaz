import { expect, test } from "vitest";
import { PREVIEW } from "../../core/viewers";
import { followAddress, toggleTarget } from "../editorViewers";

test("a preview tab toggles back to its source", () => {
  expect(toggleTarget(PREVIEW + "a.html", true)).toEqual({ to: "source", path: "a.html" });
});

test("an HTML file toggles between its source and the preview viewer", () => {
  expect(toggleTarget("INDEX.HTML", false)).toEqual({ to: "viewer", path: PREVIEW + "INDEX.HTML" });
  expect(toggleTarget("a.html", true)).toEqual({ to: "source", path: "a.html" });
});

test("an SVG toggles between its source and the viewer", () => {
  expect(toggleTarget("a.svg", false)).toEqual({ to: "viewer", path: "a.svg" });
  expect(toggleTarget("a.svg", true)).toEqual({ to: "source", path: "a.svg" });
});

test("a diagram file toggles between its source and the viewer", () => {
  expect(toggleTarget("a.mmd", false)).toEqual({ to: "viewer", path: "a.mmd" });
  expect(toggleTarget("a.mmd", true)).toEqual({ to: "source", path: "a.mmd" });
});

test("an absolute HTML path has no preview and toggles the reading view", () => {
  expect(toggleTarget("/abs/a.html", false)).toEqual({ to: "reading" });
});

test("other files toggle the Markdown reading view", () => {
  expect(toggleTarget("a.md", false)).toEqual({ to: "reading" });
  expect(toggleTarget("http://x/a.html", false)).toEqual({ to: "reading" });
});

test("a browser tab takes the new address in place", () => {
  const list = ["a", "b", "c"];
  followAddress(list, "b", "d");
  expect(list).toEqual(["a", "d", "c"]);
});

test("a browser tab joins the tab that already has the destination", () => {
  const list = ["a", "b", "c"];
  followAddress(list, "b", "c");
  expect(list).toEqual(["a", "c"]);
});

test("followAddress drops the tab when from and to are the same address", () => {
  // Base behavior kept: the only caller (browserNavigated) guards this case with `p.title === to`.
  const list = ["a", "b", "c"];
  followAddress(list, "b", "b");
  expect(list).toEqual(["a", "c"]);
});

test("followAddress ignores an unlisted tab and a missing list", () => {
  const list = ["a"];
  followAddress(list, "x", "y");
  followAddress(undefined, "x", "y");
  expect(list).toEqual(["a"]);
});

test("a notebook toggles between its view and its JSON source", () => {
  expect(toggleTarget("a.ipynb", true)).toEqual({ to: "source", path: "a.ipynb" });
  expect(toggleTarget("a.ipynb", false)).toEqual({ to: "viewer", path: "a.ipynb" });
});
