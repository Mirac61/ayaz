import { describe, expect, test, vi, beforeEach } from "vitest";
import { Text } from "@codemirror/state";

// The provider asks the Go service; these tests stand in for it.
const suggest = vi.fn();
const cancel = vi.fn(async () => {});
// The notice the provider failed with goes to a toast; these tests watch it.
const warn = vi.fn();
vi.mock("../../core/backend", () => ({
  backend: {
    ghostSuggest: (req: unknown) => suggest(req),
    ghostCancel: () => cancel(),
  },
}));
vi.mock("../../core/notifications", () => ({
  notify: {
    warn: (text: string) => warn(text),
  },
}));

import { fimProvider, fimGhost } from "../ghostFim";
import { loadSettings } from "../../core/settings";
import { ghostSource } from "../ghost";
import { EditorState } from "@codemirror/state";

const doc = (s: string) => Text.of(s.split("\n"));
const signal = () => new AbortController().signal;

const withGhost = (json: string) =>
  loadSettings(
    JSON.stringify({
      ghost: { enabled: true, provider: "openai-compatible", endpoint: "http://localhost:11434", model: "qwen2.5-coder:1.5b" },
      ...JSON.parse(json),
    }),
  );

beforeEach(() => {
  suggest.mockReset();
  suggest.mockResolvedValue({ text: "" });
  cancel.mockClear();
  warn.mockReset();
});

describe("the openai-compatible provider", () => {
  test("it asks the Go service with the text around the cursor, the endpoint and the model", async () => {
    withGhost("{}");
    const p = fimProvider();
    const text = await p.suggest(doc("func add(a, b int) int {"), 24, signal());
    expect(text).toBeNull(); // the fake answers with nothing
    expect(suggest).toHaveBeenCalledWith({
      prefix: "func add(a, b int) int {",
      suffix: "",
      endpoint: "http://localhost:11434",
      model: "qwen2.5-coder:1.5b",
    });
  });

  test("the answer comes back as the suggestion", async () => {
    withGhost("{}");
    suggest.mockResolvedValue({ text: "\n\treturn a + b" });
    const p = fimProvider();
    expect(await p.suggest(doc("func add(a, b int) int {"), 23, signal())).toBe("\n\treturn a + b");
  });

  test("the text after the cursor goes with it", async () => {
    withGhost("{}");
    await fimProvider().suggest(doc("a\nb\nc"), 2, signal());
    expect(suggest).toHaveBeenCalledWith(expect.objectContaining({ prefix: "a\n", suffix: "b\nc" }));
  });

  test("only the text around the cursor goes with it: 4000 before, 1000 after", async () => {
    withGhost("{}");
    const long = "x".repeat(9000);
    await fimProvider().suggest(doc(long), 5000, signal());
    const req = suggest.mock.calls[0][0];
    expect(req.prefix).toHaveLength(4000);
    expect(req.suffix).toHaveLength(1000);
  });

  test("without an endpoint or a model it asks nothing", async () => {
    loadSettings(JSON.stringify({ ghost: { enabled: true, provider: "openai-compatible" } }));
    expect(await fimProvider().suggest(doc("a"), 1, signal())).toBeNull();
    expect(suggest).not.toHaveBeenCalled();
  });

  test("a request that was overtaken gives no suggestion", async () => {
    withGhost("{}");
    suggest.mockResolvedValue({ text: "late" });
    const ctl = new AbortController();
    ctl.abort();
    expect(await fimProvider().suggest(doc("a"), 1, ctl.signal)).toBeNull();
  });

  test("aborting an in-flight request cancels the Go call", async () => {
    withGhost("{}");
    let resolveSuggest!: (v: { text: string }) => void;
    suggest.mockImplementation(
      () =>
        new Promise((r) => {
          resolveSuggest = r;
        }),
    );
    const ctl = new AbortController();
    const pending = fimProvider().suggest(doc("a"), 1, ctl.signal);
    ctl.abort();
    expect(cancel).toHaveBeenCalledTimes(1);
    resolveSuggest({ text: "late" });
    expect(await pending).toBeNull();
  });

  test("the notice of a failure goes to a toast, and the provider gives no suggestion", async () => {
    withGhost("{}");
    suggest.mockResolvedValue({ text: "", notice: "Ghost completion: the provider did not answer." });
    expect(await fimProvider().suggest(doc("a"), 1, signal())).toBeNull();
    // one toast with the reason, not an error on every keystroke
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("Ghost completion: the provider did not answer.");
  });

  test("a good answer says nothing", async () => {
    withGhost("{}");
    suggest.mockResolvedValue({ text: "return err" });
    expect(await fimProvider().suggest(doc("a"), 1, signal())).toBe("return err");
    expect(warn).not.toHaveBeenCalled();
  });

  test("a request that was overtaken drops its text but still shows the session's one notice", async () => {
    withGhost("{}");
    suggest.mockResolvedValue({ text: "stale", notice: "too late" });
    const ctl = new AbortController();
    ctl.abort();
    expect(await fimProvider().suggest(doc("a"), 1, ctl.signal)).toBeNull();
    expect(warn).toHaveBeenCalledWith("too late");
  });
});

describe("the provider in the editor", () => {
  test("it is the source while settings.json asks for it", () => {
    withGhost("{}");
    const state = EditorState.create({ doc: "a", extensions: [fimGhost()] });
    expect(state.facet(ghostSource)()).not.toBeNull();
  });

  test("another provider leaves it out", () => {
    loadSettings(JSON.stringify({ ghost: { enabled: true, provider: "copilot" } }));
    const state = EditorState.create({ doc: "a", extensions: [fimGhost()] });
    expect(state.facet(ghostSource)()).toBeNull();
  });

  test("switching the provider at runtime takes the new one without a restart", () => {
    loadSettings(JSON.stringify({ ghost: { enabled: true, provider: "copilot" } }));
    // one open editor: the same state before and after the switch
    const state = EditorState.create({ doc: "a", extensions: [fimGhost()] });
    expect(state.facet(ghostSource)()).toBeNull();
    // the settings.json changes while the editor is open
    withGhost("{}");
    expect(state.facet(ghostSource)()).not.toBeNull();
  });
});
