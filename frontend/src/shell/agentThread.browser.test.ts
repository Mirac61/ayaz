import { afterEach, expect, test } from "vitest";
import type { Files } from "../core/backend";
import { AGENT_THREAD } from "../core/buffers";
import { Editors } from "./editors";
import "../theme/tokens.css";
import "./shell.css";

afterEach(() => {
  document.body.replaceChildren();
});

test("the agent thread is read-only, shows a code block as code and never counts as modified", async () => {
  const pane = Object.assign(document.createElement("div"), { className: "pane" });
  document.body.append(pane);
  const files = { list: async () => [], readText: async () => ({ content: "", mtime: 1 }) } as unknown as Files;
  const ed = new Editors(files, "/ws", "", () => {});
  ed.attach(1, pane);
  await ed.showThread();
  await ed.setThread("## You\n\nhi\n\n```go\nfunc main() {}\n```");
  await ed.setThread("## You\n\nhi\n\n```go\nfunc main() {}\n```\n\nmore");

  const view = ed.activeView()!;
  expect(view.state.doc.toString()).toContain("func main() {}\n```\n\nmore");
  expect(view.state.readOnly).toBe(true);
  expect(pane.querySelector(".tab-dirty, .dirty")).toBeNull();
  expect((ed as unknown as { buffers: { dirty(): unknown[] } }).buffers.dirty()).toEqual([]);
  expect(ed.current()?.path).toBe(AGENT_THREAD);
  // the session keeps the pane, or a reload would leave an empty split behind
  expect(ed.snapshot().panes[1]).toBe(AGENT_THREAD);
  expect(ed.snapshot().tabs[1]).toEqual([AGENT_THREAD]);
});
