import { afterEach, expect, test, vi } from "vitest";
import type { Files } from "../core/backend";
import { lastBrowse, rememberBrowse } from "../core/viewers";
import { Editors } from "./editors";
import "../theme/tokens.css";
import "./shell.css";

const files = {
  list: async () => [],
  readText: async () => ({ content: "", mtime: 1000 }),
  gitHead: async () => ({ content: "", tracked: false }),
  gitIndex: async () => ({ content: "", staged: false }),
} as unknown as Files;

const opened: Editors[] = [];
afterEach(() => {
  for (const ed of opened.splice(0)) {
    ed.detach(1, true); // drop the viewer and its retry timer
  }
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  rememberBrowse("localhost:3000"); // lastBrowse is module-global; no test leaves it moved
});

function mountBrowserTab(path = "browser://localhost:3000/") {
  const fetchMock = vi.fn(() => Promise.resolve(new Response("")));
  vi.stubGlobal("fetch", fetchMock);
  const pane = document.createElement("div");
  pane.className = "pane";
  document.body.append(pane);
  const ed = new Editors(files, "/ws", "", () => {});
  ed.attach(1, pane);
  opened.push(ed);
  return { ed, pane, fetchMock, open: () => ed.open(path, 1) };
}

test("opening the tab that is already showing keeps its page instead of reloading it", async () => {
  const { ed, pane, fetchMock, open } = mountBrowserTab();
  await open();
  const frame = pane.querySelector("iframe");
  const probes = fetchMock.mock.calls.length;

  await ed.open("browser://localhost:3000/", 1); // a tab click

  expect(pane.querySelector("iframe")).toBe(frame); // not remounted
  expect(fetchMock.mock.calls.length).toBe(probes); // and not probed/reloaded again
});

test("an address typed into the bar moves the tab, so the new port sticks", async () => {
  const { ed, pane, open } = mountBrowserTab();
  await open();
  const input = pane.querySelector<HTMLInputElement>(".browser-field input")!;

  input.value = "localhost:8000/";
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

  await vi.waitFor(() => expect(ed.currentTab(1)).toBe("browser://localhost:8000/"));
  expect(lastBrowse).toBe("localhost:8000/"); // the next :browse starts here too
});

test("the tab bar carries the new address, and clicking that tab keeps the moved page", async () => {
  const { ed, pane, open } = mountBrowserTab();
  await open();
  const frame = pane.querySelector("iframe");
  const input = pane.querySelector<HTMLInputElement>(".browser-field input")!;

  input.value = "localhost:8000/";
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

  // The strip renders from tabPaths: the tab itself must move, not just the pane's title.
  await vi.waitFor(() => expect(ed.tabPaths(1)).toEqual(["browser://localhost:8000/"]));

  await ed.open(ed.tabPaths(1)[0], 1); // a click on the tab goes through the tab bar's path
  expect(pane.querySelector("iframe")).toBe(frame); // the moved page stays, no reload
});

test("an https address keeps its scheme in the tab, so restoring does not load http", async () => {
  const { ed, pane, open } = mountBrowserTab("browser://https://localhost:5173");
  await open();
  expect(ed.currentTab(1)).toBe("browser://https://localhost:5173");

  const input = pane.querySelector<HTMLInputElement>(".browser-field input")!;
  input.value = "https://localhost:5174/";
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

  await vi.waitFor(() => expect(ed.currentTab(1)).toBe("browser://https://localhost:5174/"));
});

test("a watcher rescan does not reload a browser tab", async () => {
  const { ed, fetchMock, open } = mountBrowserTab();
  await open();
  const probes = fetchMock.mock.calls.length;

  await ed.diskChanged(null);

  expect(fetchMock.mock.calls.length).toBe(probes);
});
