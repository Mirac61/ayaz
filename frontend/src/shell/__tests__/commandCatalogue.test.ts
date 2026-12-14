import { expect, test } from "vitest";
import { fallbackCommands } from "../commandCatalogue";

// The commands that used to be registered inline by the Workbench and now live in modules beside it.
const fromTheWorkbench = [
  "ayaz.checkForUpdates",
  "ayaz.whatsNew",
  "app.quit",
  "app.quitAllSave",
  "app.docs",
  "app.docsTopics",
  "file.info",
  "file.openSide",
  "file.saveAll",
  "view.cmdline",
  "view.zen",
  "view.sidebar",
  "tree.focus",
  "md.preview",
  "folder.switch",
  "folder.open",
  "pane.close",
  "pane.splitRight",
  "pane.only",
  "pane.equal",
  "term.maximize",
  "term.dock",
  "term.send",
  "term.lazygit",
  "term.normal",
  "git.status",
  "git.toggleHistory",
  "git.toggleGraphLines",
  "task.run",
  "task.last",
  "find.commands",
  "keymap.show",
];

test("the static catalogue lists every command once, including the workbench's own", () => {
  const all = fallbackCommands();
  const ids = all.map((c) => c.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of fromTheWorkbench) {
    expect(ids, id).toContain(id);
  }
  expect(all.find((c) => c.id === "file.save")?.title).toBe("Save file (:w)");
  expect(all.every((c) => c.title.length > 0)).toBe(true);
  expect(all.length).toBeGreaterThan(100);
});
