import { expect, test } from "vitest";
import { EditorState } from "@codemirror/state";
import { ago, blameField, blameHidden, blameText, blameWaitsForSave, show } from "../blame";

const NOW = 1_800_000_000;

test("ago picks the biggest unit that fits", () => {
  expect(ago(NOW - 5, NOW)).toBe("just now");
  expect(ago(NOW - 60, NOW)).toBe("1 minute ago");
  expect(ago(NOW - 3 * 3600, NOW)).toBe("3 hours ago");
  expect(ago(NOW - 86400 * 2, NOW)).toBe("2 days ago");
  expect(ago(NOW - 86400 * 15, NOW)).toBe("2 weeks ago");
  expect(ago(NOW - 86400 * 400, NOW)).toBe("1 year ago");
  expect(ago(NOW + 100, NOW)).toBe("just now"); // a clock a bit ahead
});

test("the line shows author, age, commit and message; an uncommitted line says so", () => {
  const b = { hash: "a1b2c3d4", author: "Ada", time: NOW - 86400 * 3, summary: "fix the thing", committed: true };
  expect(blameText(b, NOW)).toBe("Ada, 3 days ago • a1b2c3d4 fix the thing");
  expect(blameText({ ...b, hash: "", committed: false }, NOW)).toBe("Not committed yet");
});

test("show effect sets the blame decoration and null removes it", () => {
  let s = EditorState.create({ doc: "line 1\nline 2", extensions: [blameField] });
  expect(s.field(blameField).size).toBe(0);
  s = s.update({ effects: show.of({ at: 6, text: "Ada, 1 day ago" }) }).state;
  expect(s.field(blameField).size).toBe(1);
  s = s.update({ effects: show.of(null) }).state;
  expect(s.field(blameField).size).toBe(0);
});

test("blame hides for a selection and while inserting", () => {
  const s = EditorState.create({ doc: "line 1\nline 2" });
  expect(blameHidden(s, false)).toBe(false);
  expect(blameHidden(s, true)).toBe(true);
  expect(blameHidden(s.update({ selection: { anchor: 0, head: 3 } }).state, false)).toBe(true);
});

test("a big unsaved file waits for its save, a big saved one and a small unsaved one do not", () => {
  expect(blameWaitsForSave(true, 1_048_577)).toBe(true);
  expect(blameWaitsForSave(true, 1_048_576)).toBe(false);
  expect(blameWaitsForSave(false, 5_000_000)).toBe(false);
  expect(blameWaitsForSave(true, 10)).toBe(false);
});
