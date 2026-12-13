import { afterEach, expect, test, vi } from "vitest";
import type { Files } from "../../core/backend";
import { lastBrowse, rememberBrowse } from "../../core/viewers";
import { Editors } from "../editors";
import "../../theme/tokens.css";
import "../shell.css";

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

// The address bar types an address the pane already has as another tab: the current tab joins it instead of
// listing the address twice (two entries render as active and tabMove picks the same page).
test("navigating onto an address the pane already has keeps one tab for it", async () => {
  const { ed, pane, open } = mountBrowserTab();
  await open(); // browser://localhost:3000/
  await ed.open("browser://localhost:5173/", 1); // a second tab
  expect(ed.tabPaths(1)).toEqual(["browser://localhost:3000/", "browser://localhost:5173/"]);

  const input = pane.querySelector<HTMLInputElement>(".browser-field input")!;
  input.value = "localhost:3000/";
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

  await vi.waitFor(() => expect(ed.currentTab(1)).toBe("browser://localhost:3000/"));
  expect(ed.tabPaths(1)).toEqual(["browser://localhost:3000/"]); // one entry, the navigated page stays shown
});

// An address closed in one pane is that pane's history: another pane navigating away from it must not
// rewrite what reopen() opens.
test("an address closed in one pane reopens itself when another pane navigates away", async () => {
  const { ed, pane, open } = mountBrowserTab();
  await open(); // pane 1 shows browser://localhost:3000/
  const other = document.createElement("div");
  other.className = "pane";
  document.body.append(other);
  ed.attach(2, other);
  try {
    await ed.open("browser://localhost:3000/", 2); // the same address in pane 2
    await ed.open("browser://localhost:5173/", 2); // a second tab, so A can be closed
    await ed.tabClose("browser://localhost:3000/", 2); // closed: [A]

    const input = pane.querySelector<HTMLInputElement>(".browser-field input")!;
    input.value = "localhost:8000/";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await vi.waitFor(() => expect(ed.currentTab(1)).toBe("browser://localhost:8000/")); // pane 1 moved to B

    ed.focus(1);
    expect(await ed.reopen()).toBe(true);
    expect(ed.currentTab(1)).toBe("browser://localhost:3000/"); // A, not the B pane 1 navigated to
  } finally {
    ed.detach(2, true);
  }
});

// The same for <C-^>: the alternate address of a pane that did not navigate is its own history.
test("another pane's alternate address stays put when a pane navigates away", async () => {
  const { ed, pane, open } = mountBrowserTab();
  await open(); // pane 1 shows browser://localhost:3000/
  const other = document.createElement("div");
  other.className = "pane";
  document.body.append(other);
  ed.attach(2, other);
  try {
    await ed.open("browser://localhost:3000/", 2); // pane 2 shows A ...
    await ed.open("browser://localhost:5173/", 2); // ... then moves on, so its alternate is A

    const input = pane.querySelector<HTMLInputElement>(".browser-field input")!;
    input.value = "localhost:8000/";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await vi.waitFor(() => expect(ed.currentTab(1)).toBe("browser://localhost:8000/"));

    ed.focus(2);
    expect(await ed.alternateTab()).toBe(true);
    expect(ed.currentTab(2)).toBe("browser://localhost:3000/"); // A, not pane 1's new address
  } finally {
    ed.detach(2, true);
  }
});
