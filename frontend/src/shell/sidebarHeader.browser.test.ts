import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import "../theme/tokens.css";
import "./shell.css";

// The sidebar header's Git tab, as Workbench renders it: the label with its count inside.
test("the Git count sits on the label's baseline, not a pixel above it", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  createRoot(host).render(
    createElement(
      "div",
      { className: "sidebar-title" },
      createElement(
        "div",
        { className: "sidebar-tabs" },
        createElement("button", { className: "sidebar-tab files active" }, "Files"),
        createElement(
          "button",
          { className: "sidebar-tab git" },
          createElement(
            "span",
            { className: "sidebar-tab-label" },
            "Git",
            createElement("span", { className: "sidebar-tab-badge" }, "15"),
          ),
        ),
      ),
    ),
  );

  const btn = await new Promise<HTMLElement>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(host.querySelector<HTMLElement>(".sidebar-tab.git")!)));
  });
  const box = (node: Node) => {
    const r = document.createRange();
    r.selectNodeContents(node);
    return r.getBoundingClientRect();
  };
  const label = box(btn.querySelector(".sidebar-tab-label")!);
  const badge = box(btn.querySelector(".sidebar-tab-badge")!);

  expect(Math.abs(badge.bottom - label.bottom)).toBeLessThan(0.5);
  host.remove();
});
