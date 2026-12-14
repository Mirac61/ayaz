import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import "../../theme/tokens.css";
import "../shell.css";
import { Blocks } from "../AgentPanel";
import { AgentLive, AgentPanel } from "../AgentPanel";
import { backend } from "../../core/backend";

// Links leave through the system browser, which a browser test does not have.
const native = vi.hoisted(() => ({ drop: null as null | ((paths: string[]) => void) }));
vi.mock("../../core/backend", () => ({
  backend: {
    openURL: vi.fn(async () => {}),
    // a dropped file lands under the config folder; the path comes back absolute
    attachment: vi.fn(async (name: string) => `/cfg/attachments/20261212-181500-${name}`),
    // an image comes back the way the Go side reads it
    readBase64: vi.fn(async () => "iVBORw0KGgo="),
    // the native drop event: the test calls the handler Go would trigger for this panel's workspace
    onAgentDropped: vi.fn((_ws: string, fn: (paths: string[]) => void) => {
      native.drop = fn;
      return () => {};
    }),
  },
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

// A pasted image is caught before it lands in the field: the field is text, the agent gets the picture.
test("an image paste becomes a thumbnail chip with a drop button; a text paste falls through", async () => {
  const host = document.body.appendChild(document.createElement("aside"));
  host.className = "agent-panel";
  const body = host.appendChild(document.createElement("div"));
  body.className = "agent-text";
  const root = createRoot(body);
  let sent: readonly { mimeType: string; data: string }[] = [];
  root.render(
    createElement(AgentPanel, {
      entries: [],
      status: "idle",
      agent: "Claude",
      ws: "/ws",
      options: [],
      onSet: () => {},
      onOption: () => {},
      looking: "",
      input: { current: null },
      onAsk: (_t: string, imgs: readonly { mimeType: string; data: string }[]) => {
        sent = imgs;
      },
      canImage: true,
      onStop: () => {},
      onNew: () => {},
      onSelect: () => {},
      onHistory: () => {},
      onClose: () => {},
      onBack: () => {},
      find: async () => [],
      commands: [],
      selected: "",
      onClearSelection: () => {},
      changed: [],
      heading: "",
      mode: "ask",
      modes: ["ask"],
      onMode: () => {},
      onKeep: () => {},
      onUndo: () => {},
      shellChanged: [],
      onShellOpen: () => {},
      onShellKeep: () => {},
      onShellUndo: () => {},
    }),
  );

  try {
    const field = await vi.waitFor(() => {
      const el = host.querySelector<HTMLTextAreaElement>(".agent-box textarea");
      expect(el).not.toBeNull();
      return el!;
    });
    const blob = new Blob(["png"], { type: "image/png" });
    const paste = (items: { kind: string; type: string; getAsFile(): File | null }[]) => {
      const e = new Event("paste", { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
      e.clipboardData = { items };
      field.dispatchEvent(e);
      return e;
    };
    const text = paste([{ kind: "string", type: "text/plain", getAsFile: () => null }]);
    expect(text.defaultPrevented).toBe(false);
    expect(host.querySelector(".agent-image-chip")).toBeNull();

    const image = paste([{ kind: "file", type: "image/png", getAsFile: () => new File([blob], "a.png", { type: "image/png" }) }]);
    expect(image.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(host.querySelector(".agent-image-chip img")).not.toBeNull());
    const chip = host.querySelector<HTMLImageElement>(".agent-image-chip img")!;
    expect(chip.src.startsWith("data:image/png;base64,")).toBe(true);
    // the drop button takes it away again
    host.querySelector<HTMLButtonElement>(".agent-image-chip button")!.click();
    await vi.waitFor(() => expect(host.querySelector(".agent-image-chip")).toBeNull());
    expect(sent).toEqual([]);
  } finally {
    root.unmount();
    host.remove();
  }
});

// A PDF dropped on the question field becomes a chip; it goes to the agent as a link, not as text.
test("a dropped PDF becomes a file chip, and removing it leaves nothing behind", async () => {
  const host = document.body.appendChild(document.createElement("aside"));
  host.className = "agent-panel";
  const body = host.appendChild(document.createElement("div"));
  body.className = "agent-text";
  const root = createRoot(body);
  root.render(
    createElement(AgentPanel, {
      entries: [],
      status: "idle",
      agent: "Claude",
      ws: "/ws",
      options: [],
      onSet: () => {},
      onOption: () => {},
      looking: "",
      input: { current: null },
      onAsk: () => {},
      canImage: true,
      onStop: () => {},
      onNew: () => {},
      onSelect: () => {},
      onHistory: () => {},
      onClose: () => {},
      onBack: () => {},
      find: async () => [],
      commands: [],
      selected: "",
      onClearSelection: () => {},
      changed: [],
      heading: "",
      mode: "ask",
      modes: ["ask"],
      onMode: () => {},
      onKeep: () => {},
      onUndo: () => {},
      shellChanged: [],
      onShellOpen: () => {},
      onShellKeep: () => {},
      onShellUndo: () => {},
    }),
  );

  try {
    const box = await vi.waitFor(() => {
      const el = host.querySelector<HTMLElement>(".agent-panel");
      expect(el).not.toBeNull();
      return el!;
    });
    const pdf = new File([new Uint8Array([37, 80, 68, 70])], "board.pdf", { type: "application/pdf" });
    const drop = new Event("drop", { bubbles: true, cancelable: true }) as Event & { dataTransfer: unknown };
    drop.dataTransfer = { files: [pdf], types: ["Files"] };
    box.dispatchEvent(drop);

    await vi.waitFor(() => expect(host.querySelector(".agent-file-chip")).not.toBeNull());
    expect(drop.defaultPrevented).toBe(true);
    expect(host.querySelector(".agent-file-chip")!.textContent).toContain("board.pdf");
    // The file itself goes to the backend, not a base64 copy of it.
    expect(backend.attachment).toHaveBeenCalledWith("board.pdf", pdf);
    // An attachment alone is a question: the visible Send button must be armed, like Enter is.
    expect(host.querySelector<HTMLButtonElement>(".agent-send")!.disabled).toBe(false);

    host.querySelector<HTMLButtonElement>(".agent-file-chip button")!.click();
    await vi.waitFor(() => expect(host.querySelector(".agent-file-chip")).toBeNull());
    expect(host.querySelector<HTMLButtonElement>(".agent-send")!.disabled).toBe(true);
  } finally {
    root.unmount();
    host.remove();
  }
});

// While a file hovers the panel, the question field says "drop it here": the accent ring breathes.
test("a drag over the panel rings the question field in the accent colour", async () => {
  const host = document.body.appendChild(document.createElement("aside"));
  host.className = "agent-panel";
  const body = host.appendChild(document.createElement("div"));
  body.className = "agent-text";
  const root = createRoot(body);
  root.render(
    createElement(AgentPanel, {
      entries: [],
      status: "idle",
      agent: "Claude",
      ws: "/ws",
      options: [],
      onSet: () => {},
      onOption: () => {},
      looking: "",
      input: { current: null },
      onAsk: () => {},
      canImage: true,
      onStop: () => {},
      onNew: () => {},
      onSelect: () => {},
      onHistory: () => {},
      onClose: () => {},
      onBack: () => {},
      find: async () => [],
      commands: [],
      selected: "",
      onClearSelection: () => {},
      changed: [],
      heading: "",
      mode: "ask",
      modes: ["ask"],
      onMode: () => {},
      onKeep: () => {},
      onUndo: () => {},
      shellChanged: [],
      onShellOpen: () => {},
      onShellKeep: () => {},
      onShellUndo: () => {},
    }),
  );

  try {
    const panel = await vi.waitFor(() => {
      const el = host.querySelector<HTMLElement>(".agent-panel");
      expect(el).not.toBeNull();
      return el!;
    });
    const composer = panel.querySelector<HTMLElement>(".agent-composer")!;
    expect(getComputedStyle(composer).animationName).toBe("none");

    // Wails puts this class on the drop target for a native Finder drag
    panel.classList.add("file-drop-target-active");
    const style = getComputedStyle(composer);
    expect(style.animationName).toBe("agent-drop");
    expect(style.animationIterationCount).toBe("infinite");
    expect(style.animationDuration).toBe("1.3s");
    // the ring is the theme's accent, not a hard-coded colour
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
    expect(accent).not.toBe("");
    // only the bottom band answers: the field itself keeps still and nothing frames the whole panel
    expect(getComputedStyle(panel.querySelector<HTMLElement>(".agent-box")!).animationName).toBe("none");
    expect(getComputedStyle(panel, "::after").content === "none" || getComputedStyle(panel, "::after").content === "").toBe(true);

    panel.classList.remove("file-drop-target-active");
    expect(getComputedStyle(composer).animationName).toBe("none");
  } finally {
    root.unmount();
    host.remove();
  }
});

// A Finder drop of an image comes through Go: it must land as an image (thumbnail, opens large), not as a bare chip.
test("an image dropped through the native event becomes a thumbnail, a PDF a chip", async () => {
  const host = document.body.appendChild(document.createElement("aside"));
  host.className = "agent-panel";
  const body = host.appendChild(document.createElement("div"));
  body.className = "agent-text";
  const root = createRoot(body);
  // a handler of an earlier test's panel is still here: this test wants its own
  native.drop = null;
  root.render(
    createElement(AgentPanel, {
      entries: [],
      status: "idle",
      agent: "Claude",
      ws: "/ws",
      options: [],
      onSet: () => {},
      onOption: () => {},
      looking: "",
      input: { current: null },
      onAsk: () => {},
      canImage: true,
      onStop: () => {},
      onNew: () => {},
      onSelect: () => {},
      onHistory: () => {},
      onClose: () => {},
      onBack: () => {},
      find: async () => [],
      commands: [],
      selected: "",
      onClearSelection: () => {},
      changed: [],
      heading: "",
      mode: "ask",
      modes: ["ask"],
      onMode: () => {},
      onKeep: () => {},
      onUndo: () => {},
      shellChanged: [],
      onShellOpen: () => {},
      onShellKeep: () => {},
      onShellUndo: () => {},
    }),
  );

  try {
    await vi.waitFor(() => expect(native.drop).not.toBeNull());
    // Go reads the workspace off the drop target: a drop only lands in the panel of that window
    const panel = host.querySelector<HTMLElement>(".agent-panel")!;
    expect(panel.getAttribute("data-drop-agent")).toBe("/ws");
    expect(backend.onAgentDropped).toHaveBeenCalledWith("/ws", expect.any(Function));
    native.drop!(["/Users/me/Bildschirmfoto 2026-12-12.png", "/Users/me/board_setup.pdf"]);

    await vi.waitFor(() => expect(host.querySelector(".agent-image-chip img")).not.toBeNull());
    const thumb = host.querySelector<HTMLImageElement>(".agent-image-chip img")!;
    expect(thumb.src.startsWith("data:image/png;base64,")).toBe(true);
    // the non-image stays a link chip with its path
    const chip = host.querySelector<HTMLElement>(".agent-file-chip")!;
    expect(chip.textContent).toContain("board_setup.pdf");
    expect(chip.getAttribute("title")).toBe("file:///Users/me/board_setup.pdf");
  } finally {
    root.unmount();
    host.remove();
    native.drop = null;
  }
});

test("the agent panel spans the terminal panel and status line", () => {
  const host = document.body.appendChild(document.createElement("div"));
  host.style.cssText = "position:fixed;top:0;left:0;width:1000px;height:700px";
  const workbench = host.appendChild(document.createElement("div"));
  workbench.className = "workbench with-agent";
  workbench.style.cssText = "--sidebar-w:200px;--agent-w:300px;--bar:40px;--row:28px";
  workbench.innerHTML = `
    <header class="titlebar"></header>
    <aside class="sidebar"></aside>
    <div class="stage"><div class="panes"></div></div>
    <aside class="agent-panel"></aside>
    <div class="panel" style="width:220px;height:220px"></div>
    <footer class="statusline"></footer>
  `;

  const box = workbench.getBoundingClientRect();
  const stage = workbench.querySelector<HTMLElement>(".stage")!.getBoundingClientRect();
  const agent = workbench.querySelector<HTMLElement>(".agent-panel")!.getBoundingClientRect();
  const terminal = workbench.querySelector<HTMLElement>(".panel")!.getBoundingClientRect();
  expect(agent.top).toBe(stage.top);
  expect(agent.bottom).toBe(box.bottom);
  expect(agent.height).toBeGreaterThan(terminal.height);

  workbench.className = "workbench with-agent sidebar-right";
  const sidebar = workbench.querySelector<HTMLElement>(".sidebar")!.getBoundingClientRect();
  const rightAgent = workbench.querySelector<HTMLElement>(".agent-panel")!.getBoundingClientRect();
  expect(rightAgent.right).toBe(sidebar.left);
  expect(rightAgent.left).toBeGreaterThan(stage.left);

  workbench.querySelector<HTMLElement>(".sidebar")!.hidden = true;
  workbench.className = "workbench nosidebar with-agent";
  const noSidebarStage = workbench.querySelector<HTMLElement>(".stage")!.getBoundingClientRect();
  const noSidebarAgent = workbench.querySelector<HTMLElement>(".agent-panel")!.getBoundingClientRect();
  expect(noSidebarAgent.left).toBe(noSidebarStage.right);

  workbench.className = "workbench dock-right nosidebar with-agent";
  const dockedAgent = workbench.querySelector<HTMLElement>(".agent-panel")!.getBoundingClientRect();
  const rightTerminal = workbench.querySelector<HTMLElement>(".panel")!.getBoundingClientRect();
  expect(dockedAgent.right).toBe(rightTerminal.left);
  expect(dockedAgent.top).toBe(noSidebarStage.top);

  workbench.querySelector<HTMLElement>(".sidebar")!.hidden = false;
  workbench.className = "workbench dock-top with-agent";
  const topDockStage = workbench.querySelector<HTMLElement>(".stage")!.getBoundingClientRect();
  const topDockAgent = workbench.querySelector<HTMLElement>(".agent-panel")!.getBoundingClientRect();
  expect(topDockAgent.top).toBe(topDockStage.top);

  workbench.className = "workbench max with-agent";
  expect(getComputedStyle(workbench.querySelector<HTMLElement>(".agent-panel")!).display).toBe("none");

  host.remove();
});

test("AgentLive draws again for each change of the agent and stops listening when it goes", async () => {
  const listeners = new Set<() => void>();
  const agent = {
    text: "one",
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(createElement(AgentLive, { agent, children: () => createElement("p", null, agent.text) }));
  await vi.waitFor(() => expect(host.textContent).toBe("one"));
  expect(listeners.size).toBe(1);

  agent.text = "one two";
  listeners.forEach((fn) => fn());
  await vi.waitFor(() => expect(host.textContent).toBe("one two"));

  root.unmount();
  expect(listeners.size).toBe(0);
  host.remove();
});
