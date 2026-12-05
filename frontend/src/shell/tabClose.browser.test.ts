import { userEvent } from "vitest/browser";
import { afterEach, expect, test, vi } from "vitest";
import "../theme/tokens.css";
import "./shell.css";

afterEach(() => {
  document.body.replaceChildren();
});

test("tab-close stays hovered across the gap and can be clicked", async () => {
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

  expect(getComputedStyle(close).display).toBe("none");

  await userEvent.hover(tab);
  expect(getComputedStyle(close).display).toBe("flex");

  // Midpoint of the 3px gap between .tab's right edge and .tab-close's 14px box must hit .tab-close,
  // while inside .tab itself still hits .tab (not .tab-close).
  const tabRect = tab.getBoundingClientRect();
  const midY = tabRect.top + tabRect.height / 2;
  expect(document.elementFromPoint(tabRect.right - 1, midY)).toBe(name);
  expect(document.elementFromPoint(tabRect.right + 1.5, midY)).toBe(close);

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
