import { expect, test } from "vitest";
import { TRIGGER, encodeRelPath, linkLabel, relPath } from "./mdlinks";

test("relPath writes the link from one file to another", () => {
  expect(relPath("docs/spec/test-design.md", "docs/spec/assets/a.png")).toBe("./assets/a.png");
  expect(relPath("docs/spec/test-design.md", "docs/context.md")).toBe("../context.md");
  expect(relPath("docs/spec/test-design.md", "backend/x/y.go")).toBe("../../backend/x/y.go");
  expect(relPath("README.md", "docs/a.md")).toBe("./docs/a.md");
  expect(relPath("docs/a.md", "docs/b.md")).toBe("./b.md");
});

test("encodeRelPath keeps the relative structure and encodes what breaks a link", () => {
  expect(encodeRelPath("./a b.md")).toBe("./a%20b.md");
  expect(encodeRelPath("./a(b).md")).toBe("./a%28b%29.md");
  expect(encodeRelPath("./a#b.md")).toBe("./a%23b.md");
  expect(encodeRelPath("./a%b.md")).toBe("./a%25b.md");
  expect(encodeRelPath("../a.md")).toBe("../a.md");
  expect(encodeRelPath("./a.md")).toBe("./a.md");
});

test("linkLabel: a ]( link is relative and encoded, a [[ wikilink is the bare name", () => {
  expect(linkLabel("docs/spec/test-design.md", "docs/spec/assets/a(b).png", false)).toBe("./assets/a%28b%29.png");
  expect(linkLabel("README.md", "docs/notes.md", false)).toBe("./docs/notes.md");
  expect(linkLabel("README.md", "docs/notes.md", true)).toBe("notes");
  expect(linkLabel("README.md", "docs/notes.test.ts", true)).toBe("notes.test");
  // dotfiles keep their name instead of being emptied
  expect(linkLabel("README.md", ".gitignore", true)).toBe(".gitignore");
});

test('TRIGGER matches a ]( and a [[ link, and keeps ")" inside the path', () => {
  expect(TRIGGER.exec("](foo.md")?.slice(1)).toEqual(["", "](", "foo.md"]);
  expect(TRIGGER.exec("![[foo")?.slice(1)).toEqual(["!", "[[", "foo"]);
  expect(TRIGGER.exec("](my(file)")?.slice(1)).toEqual(["", "](", "my(file)"]);
  expect(TRIGGER.exec("](my(file).md)")?.slice(1)).toEqual(["", "](", "my(file).md)"]);
  // whitespace or "]" closes the link, so the match does not run past it
  expect(TRIGGER.exec("](foo.md) trailing")).toBeNull();
  expect(TRIGGER.exec("[[foo]]")).toBeNull();
});
