import { EditorState } from "@codemirror/state";
import { beforeEach, expect, test, vi } from "vitest";
import { backend } from "../../core/backend";
import { pluginCommands } from "../commands/plugins";
import type { Ctx } from "../commands/context";

vi.mock("../../core/backend", () => ({ backend: { runPlugin: vi.fn() } }));
const runPlugin = vi.mocked(backend.runPlugin);

function setup(anchor = 0, head = 0, readOnly = false) {
  const view = {
    state: EditorState.create({ doc: "one two", selection: { anchor, head }, extensions: EditorState.readOnly.of(readOnly) }),
    dispatch: vi.fn(),
  };
  let active: unknown = view;
  const say = vi.fn();
  const fail = vi.fn();
  const [cmd] = pluginCommands({ ed: { activeView: () => active }, say, fail } as unknown as Ctx, ["p"]);
  return { view, say, fail, run: () => cmd.run() as Promise<unknown>, leave: () => (active = undefined) };
}

beforeEach(() => runPlugin.mockReset());

test("transform replaces the selection, or the whole file without one", async () => {
  runPlugin.mockResolvedValue({ text: "X", replace: true });
  const some = setup(4, 7);
  await some.run();
  expect(runPlugin).toHaveBeenLastCalledWith("p", "two");
  expect(some.view.dispatch).toHaveBeenCalledWith({ changes: { from: 4, to: 7, insert: "X" }, userEvent: "input" });
  const all = setup();
  await all.run();
  expect(runPlugin).toHaveBeenLastCalledWith("p", "one two");
});

test("show only reports", async () => {
  runPlugin.mockResolvedValue({ text: "2 words", replace: false });
  const t = setup();
  await t.run();
  expect(t.say).toHaveBeenCalledWith("2 words");
  expect(t.view.dispatch).not.toHaveBeenCalled();
});

test("nothing is written to a read-only file or a view that is no longer active", async () => {
  runPlugin.mockResolvedValue({ text: "X", replace: true });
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
  runPlugin.mockResolvedValue({ text: "X", replace: true });
  const t = setup();
  const running = t.run();
  t.view.state = t.view.state.update({ changes: { from: 0, insert: "typed " } }).state;
  await running;
  expect(t.view.dispatch).not.toHaveBeenCalled();
  expect(t.fail).toHaveBeenCalled();
});
