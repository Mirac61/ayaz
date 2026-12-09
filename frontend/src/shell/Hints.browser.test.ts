import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import type { Binding } from "../core/keymap";
import "../theme/tokens.css";
import { Hints } from "./parts";
import "./shell.css";

const b = (keys: string, command: string): Binding => ({ keys, command, context: "normal" });

test("the which-key box shows the four Harpoon slots as one row, centred, with the key unboxed", async () => {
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
  const rows = [...box.querySelectorAll("li")].map((li) => li.textContent);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toContain("1-4");
  expect(rows[0]).toContain("Harpoon: jump to slot");
  const key = box.querySelector("kbd")!;
  expect(getComputedStyle(key).borderTopWidth).toBe("0px");
  const r = box.getBoundingClientRect();
  expect(Math.abs(r.left + r.width / 2 - window.innerWidth / 2)).toBeLessThan(2);
  host.remove();
});
