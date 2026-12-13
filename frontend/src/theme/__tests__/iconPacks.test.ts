import { expect, test } from "vitest";
import { fileIcon, folderIcon, symbolIcon } from "../icons";
import {
  applyIconPack,
  iconPackLabels,
  iconPackProblems,
  installIconPacks,
  parseIconPacks,
  subscribeIconPack,
} from "../iconPacks";

// The glyphs are written as escapes: they are private-use characters that no editor shows as themselves.
const TS = "\ue628";
const GITIGNORE = "\ue702";
const SRC = "\uf121";
const CLASS = "\ueb5b";
const GO = "\ue65e";
const DOCS = "\uf02d";
const FUNCTION = "\uea8c";

const pack = (id: string, body: unknown): { id: string; json: string } => ({ id, json: JSON.stringify(body) });

const nord = pack("nord", {
  id: "nord",
  name: "Nord Icons",
  version: "1.0.0",
  author: "Mirac61",
  description: "cold",
  file: { ts: [TS, "#81a1c1"], ".gitignore": [GITIGNORE, "#bf616a"] },
  folder: { src: [SRC, "#878d97"] },
  symbol: { class: [CLASS, "#8fbcbb"] },
});

test("a pack is read: the three maps, the name and the metadata", () => {
  const { packs, labels, problems } = parseIconPacks([nord]);
  expect(problems).toEqual({});
  expect(labels.nord).toBe("Nord Icons");
  const p = packs.nord;
  expect(p.file.ts).toEqual([TS, "#81a1c1"]);
  expect(p.folder.src).toEqual([SRC, "#878d97"]);
  expect(p.symbol.class).toEqual([CLASS, "#8fbcbb"]);
  expect(p.version).toBe("1.0.0");
  expect(p.author).toBe("Mirac61");
  expect(p.description).toBe("cold");
});

test("a pack without a name falls back to its id", () => {
  const { packs, labels } = parseIconPacks([pack("plain", { id: "plain" })]);
  expect(packs.plain.name).toBe("plain");
  expect(labels.plain).toBe("plain");
});

test("a pack that cannot be read keeps its problem and no glyphs", () => {
  const { packs, problems } = parseIconPacks([
    { id: "broken", json: "{" },
    { id: "empty", json: "[]" },
    { id: "wrongid", json: JSON.stringify({ id: "other" }) },
    { id: "typo", json: JSON.stringify({ id: "typo", sintax: {} }) },
  ]);
  expect(Object.keys(packs)).toEqual([]);
  expect(problems.broken).toBe("icons.json is not valid JSON");
  expect(problems.empty).toBe("icons.json must be an object");
  expect(problems.wrongid).toBe('icons/wrongid/icons.json: the "id" must be "wrongid"');
  expect(problems.typo).toContain('unknown key "sintax"');
});

test("a glyph or a color that the editor cannot draw is a problem", () => {
  const { packs, problems } = parseIconPacks([
    pack("long", { id: "long", file: { ts: ["\ue628\ue628\ue628\ue628\ue628", "#81a1c1"] } }),
    pack("empty", { id: "empty", file: { ts: ["", "#81a1c1"] } }),
    pack("color", { id: "color", file: { ts: [TS, "blue-ish"] } }),
    pack("shape", { id: "shape", file: { ts: [TS] } }),
    pack("part", { id: "part", file: [] }),
  ]);
  expect(Object.keys(packs)).toEqual([]);
  expect(problems.long).toContain("the glyph must be 1-4 characters");
  expect(problems.empty).toContain("the glyph must be 1-4 characters");
  expect(problems.color).toContain('the color must be a color like "#7e9cd8"');
  expect(problems.shape).toContain("must be [glyph, color]");
  expect(problems.part).toContain('"file" must be an object');
});

test("a pack that Go could not read keeps Go's problem", () => {
  const { packs, problems } = parseIconPacks([{ id: "nofile", problem: "no readable icons.json" }]);
  expect(Object.keys(packs)).toEqual([]);
  expect(problems.nofile).toBe("no readable icons.json");
});

test("the pack in use draws the files, the folders and the symbols it names", () => {
  installIconPacks([nord]);
  applyIconPack("nord");
  expect(fileIcon("main.ts")).toEqual([TS, "#81a1c1"]);
  expect(fileIcon(".gitignore")).toEqual([GITIGNORE, "#bf616a"]);
  expect(folderIcon(false, "src")).toEqual([SRC, "#878d97"]);
  expect(symbolIcon(5)).toEqual([CLASS, "#8fbcbb"]); // class
});

test("a pack names a file by its exact spelling, with the lowercase and extension forms as fallbacks", () => {
  const exact = pack("exact", {
    id: "exact",
    file: { Makefile: [TS, "#81a1c1"], ".gitignore": [GITIGNORE, "#bf616a"], ts: [CLASS, "#8fbcbb"] },
  });
  installIconPacks([exact]);
  applyIconPack("exact");
  expect(fileIcon("Makefile")).toEqual([TS, "#81a1c1"]);
  expect(fileIcon(".gitignore")).toEqual([GITIGNORE, "#bf616a"]);
  expect(fileIcon("main.ts")).toEqual([CLASS, "#8fbcbb"]);
});

test("what the pack does not name stays as the editor draws it", () => {
  installIconPacks([nord]);
  applyIconPack("nord");
  expect(fileIcon("main.go")).toEqual([GO, "#519aba"]);
  expect(folderIcon(false, "docs")).toEqual([DOCS, "#85858b"]);
  expect(symbolIcon(12)).toEqual([FUNCTION, "#7e9cd8"]); // function
});

test("an empty or unknown name leaves the editor's own glyphs in use", () => {
  installIconPacks([nord]);
  applyIconPack("");
  expect(fileIcon("main.ts")).toEqual([TS, "#519aba"]);
  applyIconPack("gone");
  expect(fileIcon("main.ts")).toEqual([TS, "#519aba"]);
});

test("the icons on the screen follow the pack that is chosen", () => {
  installIconPacks([nord]);
  let changes = 0;
  const off = subscribeIconPack(() => changes++);
  applyIconPack("nord");
  expect(changes).toBe(1);
  applyIconPack("nord"); // the same pack again changes nothing
  expect(changes).toBe(1);
  off();
  applyIconPack("");
  expect(changes).toBe(1);
});

test("a name that Object.prototype also has is taken from the pack alone", () => {
  installIconPacks([pack("odd", { id: "odd", file: { constructor: [TS, "#81a1c1"] } })]);
  applyIconPack("odd");
  expect(fileIcon("constructor")).toEqual([TS, "#81a1c1"]);
  applyIconPack("");
  // Without the pack the editor's own glyph stays; the map's prototype must not answer.
  expect(fileIcon("constructor")).toEqual(["\uf15b", "#6d8086"]);
});

test("the installed packs keep their names and their problems", () => {
  installIconPacks([nord, { id: "broken", problem: "icons.json is not valid JSON" }]);
  expect(iconPackLabels().nord).toBe("Nord Icons");
  expect(iconPackProblems().broken).toBe("icons.json is not valid JSON");
  applyIconPack("");
});
