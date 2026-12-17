import { expect, test } from "vitest";
import { DEFAULTS, parseSettings } from "../settings";
import { changedValues, fromSettings, toChanges } from "../settingsForm";

test("only the keys that moved are written, a switch back to its old value is no edit", () => {
  const saved = toChanges(fromSettings(DEFAULTS));
  expect(changedValues(saved, saved)).toEqual({});

  const f = fromSettings(DEFAULTS);
  const moved = changedValues(toChanges({ ...f, wrap: true, inlayHints: true }), saved);
  expect(moved).toEqual({ wrap: true, inlayHints: true });
  expect(changedValues(toChanges({ ...f, wrap: true }), toChanges({ ...f, wrap: true }))).toEqual({});

  // Back to the default: the key is written as undefined, which removes its line.
  expect(changedValues(saved, toChanges({ ...f, wrap: true }))).toEqual({ wrap: undefined });
});

test("the defaults carry no settings.json lines at all", () => {
  expect(Object.values(toChanges(fromSettings(DEFAULTS))).every((v) => v === undefined)).toBe(true);
});

test("a parsed file fills the form, its values go back to the same keys", () => {
  const s = parseSettings('{"font": "Iosevka", "fontSize": 15, "terminalFontSize": 13, "wrap": true, "glass": true}');
  const f = fromSettings(s);
  expect(f.font).toBe("Iosevka");
  expect(f.fontSize).toBe("15");
  expect(f.terminalFontSize).toBe("13");
  expect(f.glass).toBe(true);
  expect(toChanges(f)).toMatchObject({
    font: "Iosevka",
    fontSize: 15,
    terminalFontSize: 13,
    wrap: true,
    glass: true,
    tabWidth: undefined,
    vim: undefined,
  });
});

test("clearing the font, the terminal size and glass drops their lines", () => {
  const f = fromSettings(parseSettings('{"font": "Iosevka", "terminalFontSize": 15, "glass": true}'));
  const changes = toChanges({ ...f, font: "", terminalFontSize: "", glass: false });
  expect(changes.font).toBeUndefined();
  expect(changes.terminalFontSize).toBeUndefined();
  expect(changes.glass).toBeUndefined();
});

test("markdownHybrid goes back and forth, the default is no line and [] stays", () => {
  const f = fromSettings(parseSettings('{"markdownHybrid": ["code", "tables"]}'));
  expect(f.markdownHybrid).toEqual(["code", "tables"]);
  // The default set in another order: still no line.
  expect(toChanges(f).markdownHybrid).toBeUndefined();
  expect(toChanges(fromSettings(DEFAULTS)).markdownHybrid).toBeUndefined();

  expect(toChanges({ ...f, markdownHybrid: ["tables", "headings"] }).markdownHybrid).toEqual(["headings", "tables"]);

  const empty = toChanges({ ...f, markdownHybrid: [] }).markdownHybrid;
  expect(empty).toEqual([]);
  expect(fromSettings(parseSettings(JSON.stringify({ markdownHybrid: empty }))).markdownHybrid).toEqual([]);
});

test("an empty number is never valid, so the save is refused with the setting's own message", () => {
  const changes = toChanges({ ...fromSettings(DEFAULTS), fontSize: "" });
  expect(Number.isNaN(changes.fontSize)).toBe(true);
  const written = JSON.stringify(changes); // what writeSettings puts into the file
  const text = `{ "fontSize": ${JSON.parse(written).fontSize} }`;
  expect(() => parseSettings(text)).toThrow('"fontSize" must be a number from 6 to 48');
});

test("the agent line is written whole, and not at all for the defaults", () => {
  const f = fromSettings(DEFAULTS);
  expect(toChanges(f).agent).toBeUndefined();
  expect(toChanges({ ...f, agentAuth: "API key" }).agent).toEqual({ command: DEFAULTS.agent.command, auth: "apikey" });
  expect(toChanges({ ...f, agentAuth: "Login", agentCommand: "opencode acp" }).agent).toEqual({
    command: "opencode acp",
    auth: "login",
  });
  // a custom command alone is a line, without an auth
  expect(toChanges({ ...f, agentCommand: "opencode acp" }).agent).toEqual({ command: "opencode acp" });
  const back = fromSettings(parseSettings('{"agent": {"command": "opencode acp", "auth": "login"}}'));
  expect([back.agentCommand, back.agentAuth]).toEqual(["opencode acp", "Login"]);
});

test("ghost is written whole, and not at all while all of it is the default", () => {
  const f = fromSettings(DEFAULTS);
  expect(toChanges(f).ghost).toBeUndefined();
  expect(toChanges({ ...f, ghostEnabled: true }).ghost).toEqual({
    enabled: true,
    delayMs: 300,
    provider: "copilot",
    endpoint: "",
    model: "",
  });
  // a delay set in the JSON file survives switching the feature on in the form
  const withDelay = fromSettings(parseSettings('{"ghost": {"delayMs": 500}}'));
  expect(toChanges({ ...withDelay, ghostEnabled: true }).ghost).toEqual({
    enabled: true,
    delayMs: 500,
    provider: "copilot",
    endpoint: "",
    model: "",
  });
  expect(
    parseSettings(JSON.stringify({ ghost: toChanges({ ...f, ghostEnabled: true, ghostDelay: "120" }).ghost })).ghost,
  ).toEqual({
    enabled: true,
    delayMs: 120,
    provider: "copilot",
    endpoint: "",
    model: "",
  });
});

test("ghost: the endpoint and the model go with it, trimmed", () => {
  const f = fromSettings(DEFAULTS);
  expect(
    toChanges({
      ...f,
      ghostProvider: "openai-compatible",
      ghostEndpoint: "  http://localhost:11434 ",
      ghostModel: " qwen2.5-coder:1.5b ",
    }).ghost,
  ).toEqual({
    enabled: false,
    delayMs: 300,
    provider: "openai-compatible",
    endpoint: "http://localhost:11434",
    model: "qwen2.5-coder:1.5b",
  });
  // an endpoint alone is enough for the line to be written
  expect(toChanges({ ...f, ghostEndpoint: "http://localhost:11434" }).ghost).toEqual({
    enabled: false,
    delayMs: 300,
    provider: "copilot",
    endpoint: "http://localhost:11434",
    model: "",
  });
  // whitespace-only endpoint/model still counts as default
  expect(toChanges({ ...f, ghostEndpoint: "   ", ghostModel: "  " }).ghost).toBeUndefined();
  // and the form reads them back
  const back = fromSettings(parseSettings('{"ghost": {"endpoint": "http://x", "model": "m"}}'));
  expect([back.ghostEndpoint, back.ghostModel]).toEqual(["http://x", "m"]);
});
