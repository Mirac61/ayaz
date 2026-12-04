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

  // Midpoint of the 3px gap between .tab's right edge and .tab-close's 14px box must hit .tab-close.
  const tabRect = tab.getBoundingClientRect();
  const midY = tabRect.top + tabRect.height / 2;
  expect(document.elementFromPoint(tabRect.right + 1.5, midY)).toBe(close);

  await userEvent.click(close);
  expect(onClose).toHaveBeenCalledTimes(1);
});
