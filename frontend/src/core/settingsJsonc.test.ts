import { expect, test } from "vitest";
import { keepNewerDraft, writeSettings } from "./settingsJsonc";
import { parseSettings } from "./settings";
import template from "../../../app/settings.default.json?raw";

const FILE = `// Ayaz settings. Saving applies them right away.
{
  // Editor font.
  "font": "Iosevka",

  // Font size in px.
  "fontSize": 13, // the default

  /* The theme. */
  "theme": "graphite",
}
`;

test("replacing a value keeps every comment and other line", () => {
  const out = writeSettings(FILE, { fontSize: 16 });
  expect(out).toBe(FILE.replace('"fontSize": 13', '"fontSize": 16'));
});

test("a missing key is inserted into the object, commas and comments kept", () => {
  const out = writeSettings(FILE, { wrap: true });
  expect(parseSettings(out).wrap).toBe(true);
  expect(parseSettings(out).font).toBe("Iosevka");
  expect(out).toContain("// Editor font.");
  expect(out).toContain('"theme": "graphite"');
  expect(out.trimEnd().endsWith("}")).toBe(true);
});

test("a missing key goes into an empty object and into an empty file", () => {
  expect(parseSettings(writeSettings("{}", { vim: false })).vim).toBe(false);
  expect(parseSettings(writeSettings("", { vim: false })).vim).toBe(false);
  expect(writeSettings("", {})).toBe("{}\n");
});

test("removing drops the key's line, a missing key changes nothing", () => {
  const out = writeSettings(FILE, { fontSize: undefined });
  expect(out).not.toContain('"fontSize"');
  expect(out).toContain("// Font size in px.");
  expect(parseSettings(out).fontSize).toBe(parseSettings(FILE).fontSize);
  expect(writeSettings(FILE, { nothere: undefined })).toBe(FILE);
});

test("braces, commas and comment marks inside strings and nested values survive", () => {
  const text = `{
  "tasks": { "a": "echo '}' // not a comment", "b": "echo */" },
  "font": "a, b",
}
`;
  const array = `{
  "list": ["x", "*/", "}"],
  "font": "a",
}
`;
  expect(writeSettings(array, { font: "b" })).toContain('"list": ["x", "*/", "}"]');
  expect(parseSettings(writeSettings(text, { fontSize: 15 })).tasks).toEqual({
    a: "echo '}' // not a comment",
    b: "echo */",
  });
  const out = writeSettings(text, { font: "b, }" });
  expect(parseSettings(out).font).toBe("b, }");
  expect(parseSettings(out).tasks).toEqual(parseSettings(text).tasks);
});

test("the shipped template keeps its comments and language defaults", () => {
  const out = writeSettings(template, { fontSize: 15, glass: true, ligatures: undefined });
  const s = parseSettings(out);
  expect(s.fontSize).toBe(15);
  expect(s.glass).toBe(true);
  expect(out).toContain("// Ayaz settings.");
  expect(s.languages.go).toEqual(parseSettings(template).languages.go);
});

test("writing the same value twice changes nothing the second time", () => {
  const once = writeSettings(template, { fontSize: 15 });
  expect(writeSettings(once, { fontSize: 15 })).toBe(once);
});

test("single-line objects and repeated inserts after {} produce valid JSON", () => {
  const first = writeSettings("{}", { vim: false });
  const second = writeSettings(first, { wrap: true });
  expect(parseSettings(second).vim).toBe(false);
  expect(parseSettings(second).wrap).toBe(true);

  const added = writeSettings('{"font": "a"}', { wrap: true });
  expect(parseSettings(added).font).toBe("a");
  expect(parseSettings(added).wrap).toBe(true);

  const dropFirst = writeSettings('{"font": "a", "fontSize": 15}', { font: undefined });
  expect(parseSettings(dropFirst).fontSize).toBe(15);
  expect(dropFirst).not.toContain('"font"');

  const dropLast = writeSettings('{"font": "a", "fontSize": 15}', { fontSize: undefined });
  expect(parseSettings(dropLast).font).toBe("a");
  expect(dropLast).not.toContain('"fontSize"');
});

test("malformed settings text throws instead of silently wiping the file", () => {
  expect(() => writeSettings('{\n  // keep\n  "fontSize": 13\n  "wrap": true\n}', { vim: true })).toThrow();
  expect(() => writeSettings('{\n  "fontSize": 13', { vim: true })).toThrow();
});

test("a repeated key: the last copy is the one changed, a removal takes all of them", () => {
  const text = '{\n  "fontSize": 12,\n  "vim": true,\n  "fontSize": 13\n}\n';
  expect(JSON.parse(writeSettings(text, { fontSize: 15 })).fontSize).toBe(15);
  const removed = writeSettings(text, { fontSize: undefined });
  expect(removed).not.toContain("fontSize");
  expect(parseSettings(removed).vim).toBe(true);
});

test("an agent choice replaces the nested object and keeps the comments", () => {
  const text = '{\n  // the agent\n  "agent": {\n    "command": "claude",\n  },\n  "vim": true,\n}\n';
  const next = writeSettings(text, { agent: { command: "opencode acp" } });
  expect(next).toContain("// the agent");
  expect(next).toContain('"vim": true');
  expect(parseSettings(next).agent.command).toBe("opencode acp");
  expect(parseSettings(writeSettings("", { agent: { command: "x acp" } })).agent.command).toBe("x acp");
});

test("a background write keeps a newer JSON draft", () => {
  expect(keepNewerDraft("written", "written", "next")).toBe("next");
  expect(keepNewerDraft("typed", "written", "next")).toBe("typed");
});
