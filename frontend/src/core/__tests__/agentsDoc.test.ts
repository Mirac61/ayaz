import { expect, test } from "vitest";
import doc from "../../../../app/agents.default.md?raw";
import template from "../../../../app/settings.default.json?raw";
import { DEFAULTS } from "../settings";
import keymap from "../keymap.ts?raw";
import vscodeKeymap from "../keymap.vscode.json?raw";

const sources = import.meta.glob<string>(["../../**/*.{ts,tsx}", "!../../**/__tests__/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});

test("AGENTS.md lists every command ID", () => {
  const ids = Object.values(sources).flatMap((s) => [...s.matchAll(/\bid:\s*"([a-z]+\.[a-zA-Z0-9]+)"/g)].map((m) => m[1]));
  expect(ids.length).toBeGreaterThan(150);
  expect(ids.filter((id) => !doc.includes(`\`${id}\``))).toEqual([]);
});

// catches the IDs built from a template (test.${scope}), which the scan above cannot see
test("AGENTS.md lists every bound command", () => {
  const ids = [...`${keymap}${vscodeKeymap}`.matchAll(/"([a-z]+\.[a-zA-Z0-9]+)"/g)].map((m) => m[1]);
  expect(ids.filter((id) => !doc.includes(`\`${id}\``))).toEqual([]);
});

test("AGENTS.md explains every setting", () => {
  const keys = [...Object.keys(DEFAULTS), "terminalFontSize", "debugProgram", "glass"];
  expect(keys.filter((k) => !doc.includes(`"${k}"`) && !template.includes(`"${k}"`))).toEqual([]);
});
