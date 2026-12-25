import { EditorState } from "@codemirror/state";
import { beforeEach, expect, test, vi } from "vitest";
import { backend } from "../../core/backend";
import { pluginCommands } from "../commands/plugins";
import type { Ctx } from "../commands/context";

vi.mock("../../core/backend", () => ({ backend: { runPluginIn: vi.fn(), allowPluginRead: vi.fn() } }));
const runPlugin = vi.mocked(backend.runPluginIn);

function setup(anchor = 0, head = 0, readOnly = false) {
  const view = {
    state: EditorState.create({ doc: "one two", selection: { anchor, head }, extensions: EditorState.readOnly.of(readOnly) }),
    dispatch: vi.fn(),
  };
  let active: unknown = view;
  const say = vi.fn();
  const setPicker = vi.fn();
  const fail = vi.fn();
  const [cmd] = pluginCommands({ ws: { id: "w" }, ed: { activeView: () => active }, say, fail, setPicker } as unknown as Ctx, {
    p: { commands: null },
  });
  return { view, say, fail, setPicker, run: () => cmd.run() as Promise<unknown>, leave: () => (active = undefined) };
}

beforeEach(() => runPlugin.mockReset());

test("transform replaces the selection, or the whole file without one", async () => {
  runPlugin.mockResolvedValue({ text: "X", replace: true, needsRead: false, sum: "" });
  const some = setup(4, 7);
  await some.run();
  expect(runPlugin).toHaveBeenLastCalledWith("w", "p", "", "two");
  expect(some.view.dispatch).toHaveBeenCalledWith({ changes: { from: 4, to: 7, insert: "X" }, userEvent: "input" });
  const all = setup();
  await all.run();
  expect(runPlugin).toHaveBeenLastCalledWith("w", "p", "", "one two");
});

test("show only reports", async () => {
  runPlugin.mockResolvedValue({ text: "2 words", replace: false, needsRead: false, sum: "" });
  const t = setup();
  await t.run();
  expect(t.say).toHaveBeenCalledWith("2 words");
  expect(t.view.dispatch).not.toHaveBeenCalled();
});

test("nothing is written to a read-only file or a view that is no longer active", async () => {
  runPlugin.mockResolvedValue({ text: "X", replace: true, needsRead: false, sum: "" });
  const locked = setup(0, 0, true);
  await locked.run();
  const gone = setup();
  const running = gone.run();
  gone.leave();
  await running;
  for (const t of [locked, gone]) {
    expect(t.view.dispatch).not.toHaveBeenCalled();
    expect(t.fail).toHaveBeenCalled();
  }
});

test("text typed while the plugin ran is not overwritten", async () => {
  runPlugin.mockResolvedValue({ text: "X", replace: true, needsRead: false, sum: "" });
  const t = setup();
  const running = t.run();
  t.view.state = t.view.state.update({ changes: { from: 0, insert: "typed " } }).state;
  await running;
  expect(t.view.dispatch).not.toHaveBeenCalled();
  expect(t.fail).toHaveBeenCalled();
});

test("a plugin that wants to read the folder runs only after the user allowed it", async () => {
  runPlugin.mockResolvedValueOnce({ text: "", replace: false, needsRead: true, sum: "abc" });
  runPlugin.mockResolvedValue({ text: "done", replace: false, needsRead: false, sum: "" });
  vi.mocked(backend.allowPluginRead).mockResolvedValue();
  const t = setup();
  await t.run();
  expect(backend.allowPluginRead).not.toHaveBeenCalled();
  t.setPicker.mock.calls[0][0].pick();
  await new Promise((r) => setTimeout(r));
  expect(backend.allowPluginRead).toHaveBeenCalledWith("w", "abc");
  expect(t.say).toHaveBeenCalledWith("done");
});
