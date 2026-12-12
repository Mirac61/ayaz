import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import "../theme/tokens.css";
import "./shell.css";
import { Blocks } from "./AgentPanel";
import { backend } from "../core/backend";

// Links leave through the system browser, which a browser test does not have.
vi.mock("../core/backend", () => ({
  backend: { openURL: vi.fn(async () => {}) },
}));

// The panel sets the body text; the answer's Markdown has to stand above it, not drown in it.
test("an answer's Markdown reads as structure: heading above the text, indented list, ruled quote and rule", async () => {
  const host = document.body.appendChild(document.createElement("aside"));
  host.className = "agent-panel";
  const body = host.appendChild(document.createElement("div"));
  body.className = "agent-text";
  const root = createRoot(body);
  root.render(
    createElement(Blocks, {
      text: "# Result\n\n- one\n  - two\n        - deep\n\n1. first\n\n> careful\n\n---\n\nThe **end** is near",
    }),
  );

  try {
    await vi.waitFor(() => expect(body.querySelector(".agent-heading")).not.toBeNull());
    const size = (el: Element) => parseFloat(getComputedStyle(el).fontSize);
    const heading = body.querySelector<HTMLElement>(".agent-heading")!;
    const paras = body.querySelectorAll<HTMLElement>("p");
    const para = paras[paras.length - 1];
    expect(heading.tagName).toBe("H2");
    expect(size(heading)).toBeGreaterThan(size(para));
    expect(getComputedStyle(heading).fontWeight).toBe("600");
    // the first heading has no room above it: an answer starts at its first line
    expect(getComputedStyle(heading).marginTop).toBe("0px");

    const list = body.querySelector<HTMLElement>("ul.agent-list-block")!;
    const points = list.querySelectorAll<HTMLElement>("li");
    expect(points.length).toBe(3);
    expect(getComputedStyle(list).paddingLeft).toBe("18px");
    // each level is a list inside the parent's item, not a margin on a sibling
    expect(points[0].querySelector("ul > li")).toBe(points[1]);
    expect(points[1].querySelector("ul > li")).toBe(points[2]);
    expect(getComputedStyle(points[1].parentElement!).paddingLeft).toBe("18px");

    const quote = body.querySelector<HTMLElement>("blockquote.agent-quote")!;
    expect(getComputedStyle(quote).borderLeftWidth).toBe("2px");

    const rule = body.querySelector<HTMLElement>("hr.agent-rule")!;
    expect(getComputedStyle(rule).borderTopWidth).toBe("1px");

    const bold = body.querySelector<HTMLElement>("strong")!;
    expect(getComputedStyle(bold).fontWeight).toBe("600");
  } finally {
    root.unmount();
    host.remove();
  }
});

// Agents often separate points with a blank line; that loosens the list, it must not split it.
test("a blank line between list items keeps one list: ordered items keep counting, bullets keep their rhythm", async () => {
  const host = document.body.appendChild(document.createElement("aside"));
  host.className = "agent-panel";
  const body = host.appendChild(document.createElement("div"));
  body.className = "agent-text";
  const root = createRoot(body);
  root.render(createElement(Blocks, { text: "1. Install\n\n2. Run\n\n- a\n\n- b" }));

  try {
    await vi.waitFor(() => expect(body.querySelector("ol")).not.toBeNull());
    const lists = body.querySelectorAll("ol.agent-list-block");
    expect(lists.length).toBe(1);
    const items = lists[0].querySelectorAll<HTMLElement>("li");
    // one ordered list with both items numbers them 1. and 2.; two lists would restart at 1.
    expect([...items].map((li) => li.textContent)).toEqual(["Install", "Run"]);
    // the list rhythm, not the 8px gap a second list block would add
    expect(getComputedStyle(items[1]).marginTop).toBe("2px");
    const bullets = body.querySelectorAll("ul.agent-list-block");
    expect(bullets.length).toBe(1);
    expect(bullets[0].querySelectorAll("li").length).toBe(2);
  } finally {
    root.unmount();
    host.remove();
  }
});

test("nested items are lists inside their item, and an ordered list keeps its start", async () => {
  const host = document.body.appendChild(document.createElement("aside"));
  host.className = "agent-panel";
  const body = host.appendChild(document.createElement("div"));
  body.className = "agent-text";
  const root = createRoot(body);
  root.render(createElement(Blocks, { text: "3. Resume\n4. Finish\n\nDone.\n\n1. Parent\n   - child\n2. Next" }));

  try {
    await vi.waitFor(() => expect(body.querySelector("ol")).not.toBeNull());
    const [first, second] = [...body.querySelectorAll<HTMLOListElement>("ol.agent-list-block")];
    // a list that starts at 3 says so, and its items follow
    expect(first.getAttribute("start")).toBe("3");
    expect([...first.children].map((li) => li.textContent)).toEqual(["Resume", "Finish"]);

    // Parent and Next are the list's own items: Next is 2., although the bullet sits between them
    const tops = [...second.children].map((li) => li.firstChild?.textContent);
    expect(tops).toEqual(["Parent", "Next"]);
    const nested = second.querySelector<HTMLElement>("li > ul")!;
    expect(nested.textContent).toBe("child");
    // the child sits inside its parent's item, one indent step in, and does not close the list
    expect(getComputedStyle(nested).paddingLeft).toBe("18px");
  } finally {
    root.unmount();
    host.remove();
  }
});

test("italic and links render; a link click opens the system browser instead of navigating", async () => {
  const host = document.body.appendChild(document.createElement("aside"));
  host.className = "agent-panel";
  const body = host.appendChild(document.createElement("div"));
  body.className = "agent-text";
  const root = createRoot(body);
  root.render(createElement(Blocks, { text: "*soft* and [docs](https://example.com) and [x](javascript:alert(1))" }));

  try {
    await vi.waitFor(() => expect(body.querySelector("a")).not.toBeNull());
    expect(body.querySelector("em")!.textContent).toBe("soft");
    const links = body.querySelectorAll("a");
    expect(links.length).toBe(1);
    expect(links[0].getAttribute("href")).toBe("https://example.com");
    expect(getComputedStyle(links[0]).color).not.toBe(getComputedStyle(body).color);
    expect(body.textContent).toContain("[x](javascript:alert(1))");

    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    links[0].dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(backend.openURL).toHaveBeenCalledWith("https://example.com");
  } finally {
    root.unmount();
    host.remove();
  }
});

// The table of an answer reads as a table: header over cells, aligned columns, and it fits the narrow panel.
test("an answer's table draws its header and cells, right-aligned where the dashes say", async () => {
  const host = document.body.appendChild(document.createElement("aside"));
  host.className = "agent-panel";
  const body = host.appendChild(document.createElement("div"));
  body.className = "agent-text";
  const root = createRoot(body);
  root.render(createElement(Blocks, { text: "| File | Count |\n| --- | ---: |\n| a.md | **3** |\n| b.md | 1 |" }));

  try {
    await vi.waitFor(() => expect(body.querySelector("table.agent-table")).not.toBeNull());
    const table = body.querySelector<HTMLElement>("table.agent-table")!;
    const heads = table.querySelectorAll("th");
    const cells = table.querySelectorAll("tbody td");
    expect([...heads].map((h) => h.textContent)).toEqual(["File", "Count"]);
    expect(cells.length).toBe(4);
    expect(cells[1].querySelector("strong")!.textContent).toBe("3");
    // the dashes set the column's alignment; the panel's own left is the default
    expect(getComputedStyle(heads[1]).textAlign).toBe("right");
    expect(getComputedStyle(heads[0]).textAlign).toBe("left");
    expect(getComputedStyle(cells[0]).textAlign).toBe("left");
    // borders like the reading view's, and no pipes left in the text
    expect(getComputedStyle(cells[0]).borderBottomWidth).toBe("1px");
    expect(body.textContent).not.toContain("| File |");
    // wide tables scroll inside the panel instead of stretching it
    expect(getComputedStyle(table).overflowX).toBe("auto");
    expect(getComputedStyle(table).display).toBe("block");
    // break-word, not "anywhere": a column keeps its words whole and the table scrolls instead of squeezing
    expect(getComputedStyle(cells[0]).overflowWrap).toBe("break-word");
  } finally {
    root.unmount();
    host.remove();
  }
});
