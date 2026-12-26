import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import type { Binding } from "../../core/keymap";
import "../../theme/tokens.css";
import { loadSettings } from "../../core/settings";
import { Hints } from "../parts";
import "../shell.css";

const b = (keys: string, command: string): Binding => ({ keys, command, context: "normal" });

const mount = async (whichKey: string) => {
  loadSettings(JSON.stringify({ whichKey }));
  document.documentElement.style.setProperty("--sidebar-w", "0px");
  const host = document.body.appendChild(document.createElement("div"));
  createRoot(host).render(
    createElement(Hints, {
      keys: ["<Space>"],
      next: [
        b("<Space>1", "harpoon.goto1"),
        b("<Space>2", "harpoon.goto2"),
        b("<Space>3", "harpoon.goto3"),
        b("<Space>4", "harpoon.goto4"),
        b("<Space>e", "tree.focus"),
      ],
      title: (id: string) => id,
    }),
  );
  const box = await vi.waitFor(() => {
    const el = host.querySelector<HTMLElement>(".hints");
    expect(el).not.toBeNull();
    return el!;
  });
  // The box slides in from 4px above; measure where it comes to rest.
  await Promise.all(box.getAnimations().map((a) => a.finished));
  return { host, box };
};

test("the hints show the four Harpoon slots as one row, with the key unboxed", async () => {
  const { host, box } = await mount("line");
  const rows = [...box.querySelectorAll("li")].map((li) => li.textContent);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toContain("1-4");
  expect(rows[0]).toContain("Harpoon: jump to slot");
  expect(getComputedStyle(box.querySelector("kbd")!).borderTopWidth).toBe("0px");
  host.remove();
});

test("whichKey picks the layout: a line on the bottom edge, a bar above the status line, a column at the side", async () => {
  for (const layout of ["line", "bar", "column"]) {
    const { host, box } = await mount(layout);
    expect(box.classList.contains(layout)).toBe(true);
    const r = box.getBoundingClientRect();
    if (layout === "line") {
      expect(Math.abs(r.bottom - window.innerHeight)).toBeLessThan(2);
      expect(Math.abs(r.width - window.innerWidth)).toBeLessThan(2);
    } else if (layout === "bar") {
      expect(r.bottom).toBeLessThan(window.innerHeight);
      expect(r.width).toBeGreaterThan(window.innerWidth / 2);
    } else {
      expect(Math.abs(r.right - window.innerWidth)).toBeLessThan(2);
      expect(r.width).toBeGreaterThan(200);
      expect(r.width).toBeLessThan(300);
    }
    host.remove();
  }
});
