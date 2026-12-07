import { userEvent } from "vitest/browser";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import type { Command } from "../core/commands";
import { Cmdline } from "./Cmdline";

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
});

const commands: Command[] = [
  { id: "term.split", title: "Terminal in a split (:terminal)", run: () => {} },
  { id: "view.outline", title: "Document headings / outline", run: () => {} },
  { id: "file.open", title: "Open file (edit README.md)", run: () => {} },
];

async function open() {
  const onExecuteEx = vi.fn();
  const onExecuteCommand = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(createElement(Cmdline, { commands, onExecuteEx, onExecuteCommand, onClose: () => {} }));
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  await vi.waitFor(() => expect(document.activeElement?.tagName).toBe("INPUT"));
  return { onExecuteEx, onExecuteCommand };
}

test("a typed ex line runs as typed", async () => {
  const { onExecuteEx, onExecuteCommand } = await open();
  await userEvent.keyboard("terminal{Enter}");
  expect(onExecuteEx).toHaveBeenCalledWith("terminal");
  expect(onExecuteCommand).not.toHaveBeenCalled();
});

test("a full-word ex command with arguments runs as typed instead of a matching command", async () => {
  const { onExecuteEx, onExecuteCommand } = await open();
  await userEvent.keyboard("edit README.md{Enter}");
  expect(onExecuteEx).toHaveBeenCalledWith("edit README.md");
  expect(onExecuteCommand).not.toHaveBeenCalled();
});

test("a suggestion chosen with Tab runs, also when its title reads as an ex line", async () => {
  const { onExecuteEx, onExecuteCommand } = await open();
  await userEvent.keyboard("outline");
  await userEvent.keyboard("{Tab}{Enter}");
  expect(onExecuteCommand).toHaveBeenCalledWith("view.outline");
  expect(onExecuteEx).not.toHaveBeenCalled();
});

test("a suggestion chosen with the arrow runs", async () => {
  const { onExecuteEx, onExecuteCommand } = await open();
  await userEvent.keyboard("terminal");
  await userEvent.keyboard("{ArrowDown}{Enter}");
  expect(onExecuteCommand).toHaveBeenCalledTimes(1);
  expect(onExecuteEx).not.toHaveBeenCalled();
});
