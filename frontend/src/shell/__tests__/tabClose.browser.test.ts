import { userEvent } from "vitest/browser";
import { afterEach, expect, test, vi } from "vitest";
import type { Files } from "../../core/backend";
import type { TermHandle } from "../../terminal/terminal";
import { Editors, PANEL } from "../editors";
import "../../theme/tokens.css";
import "../shell.css";

afterEach(() => {
  document.body.replaceChildren();
});

test("an editor tab always shows its close box, centred together with the name, and it can be clicked", async () => {
  const bar = document.createElement("div");
  bar.className = "tabbar";
  const tab = document.createElement("button");
  tab.type = "button";
  tab.className = "tab";
  const name = document.createElement("span");
  name.className = "tab-name";
  name.textContent = "main.go";
  const close = document.createElement("span");
  close.className = "tab-close";
  const onClose = vi.fn();
  close.addEventListener("mousedown", onClose);
  tab.append(name, close);
  bar.append(tab);
  document.body.append(bar);

  expect(getComputedStyle(close).display).toBe("flex");

  // inside the tab, clear of the name; the two together have about the same room left and right
  const tabRect = tab.getBoundingClientRect();
  const nameRect = name.getBoundingClientRect();
  const closeRect = close.getBoundingClientRect();
  expect(closeRect.left).toBeGreaterThanOrEqual(nameRect.right);
  expect(closeRect.right).toBeLessThanOrEqual(tabRect.right);
  expect(Math.abs(nameRect.left - tabRect.left - (tabRect.right - closeRect.right))).toBeLessThanOrEqual(4);

  await userEvent.click(close);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("tab-close neither overlaps .tab-plus nor gets clipped in .titlebar.peeking", async () => {
  const titlebar = Object.assign(document.createElement("header"), { className: "titlebar" });
  const tabsWrap = Object.assign(document.createElement("div"), { className: "titlebar-tabs" });
  const bar = Object.assign(document.createElement("div"), { className: "tabbar" });
  const tab = Object.assign(document.createElement("button"), { type: "button", className: "tab active" });
  const name = Object.assign(document.createElement("span"), { className: "tab-name", textContent: "main.go" });
  const close = Object.assign(document.createElement("span"), { className: "tab-close" });
  const plus = Object.assign(document.createElement("button"), { type: "button", className: "tab-plus", textContent: "+" });
  tab.append(name, close);
  bar.append(tab, plus);
  tabsWrap.append(bar);
  titlebar.append(tabsWrap);
  document.body.append(titlebar);

  await userEvent.hover(tab);
  const closeRect = close.getBoundingClientRect();
  const plusRect = plus.getBoundingClientRect();
  expect(closeRect.right).toBeLessThanOrEqual(plusRect.left);
  expect(document.elementFromPoint(plusRect.left + 1, plusRect.top + plusRect.height / 2)).toBe(plus);

  // When .titlebar.peeking hides .tab-plus and shrinks .titlebar-tabs, .tab-close must still fit inside .tabbar.
  titlebar.classList.add("peeking");
  await userEvent.hover(tab);
  const barRect = bar.getBoundingClientRect();
  expect(close.getBoundingClientRect().right).toBeLessThanOrEqual(barRect.right);
});

test("exiting a panel shell keeps DOM focus in the split editor while switching to the remaining panel shell", async () => {
  const pane1 = Object.assign(document.createElement("div"), { className: "pane" });
  const panelEl = Object.assign(document.createElement("div"), { className: "pane" });
  document.body.append(pane1, panelEl);

  const files = {
    list: async () => [],
    readText: async () => ({ content: "const x = 1;\n", mtime: 1000 }),
    gitHead: async () => ({ content: "", tracked: false }),
    gitIndex: async () => ({ content: "", staged: false }),
  } as unknown as Files;

  const ed = new Editors(files, "/ws", "", () => {});
  ed.attach(1, pane1);
  await ed.open("main.ts", 1);

  const makeShell = (title: string) => {
    const box = Object.assign(document.createElement("div"), { className: "pane-term" });
    box.dataset.mode = "terminal";
    const input = document.createElement("textarea");
    box.append(input);
    const term = {
      focus: () => input.focus(),
      gpu: () => {},
      dispose: () => {},
    } as unknown as TermHandle;
    return { term, box, input, title, cmd: "" };
  };

  const shellA = makeShell("shell 1");
  const shellB = makeShell("shell 2");
  const priv = ed as unknown as {
    showTerm(id: number, el: HTMLElement, h: typeof shellA): void;
    hide(p: { el: HTMLElement; term: TermHandle; title: string; cmd: string }): void;
    termExited(t: TermHandle): void;
  };

  priv.showTerm(PANEL, panelEl, shellA);
  priv.hide({ el: panelEl, term: shellA.term, title: shellA.title, cmd: "" });
  priv.showTerm(PANEL, panelEl, shellB);
  await ed.open("term://shell 1", PANEL);
  expect(document.activeElement).toBe(shellA.input);

  // Focus the split editor and let panel shell 1 exit while shell 2 remains.
  ed.focus(1);
  const cmContent = pane1.querySelector<HTMLElement>(".cm-content")!;
  expect(pane1.contains(document.activeElement)).toBe(true);
  expect(document.activeElement).toBe(cmContent);

  priv.termExited(shellA.term);
  await new Promise((r) => setTimeout(r, 0));

  expect(ed.currentTab(PANEL)).toBe("term://shell 2");
  expect(panelEl.contains(shellB.input)).toBe(true);
  expect(ed.active).toBe(1);
  expect(document.activeElement).toBe(cmContent);

  // Explicitly selecting the remaining panel tab focuses it.
  await ed.open("term://shell 2", PANEL);
  expect(ed.active).toBe(PANEL);
  expect(document.activeElement).toBe(shellB.input);

  ed.detach(PANEL);
  ed.detach(1, true);
  ed.dropHidden();
});
