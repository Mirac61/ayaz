import { userEvent } from "vitest/browser";
import { afterEach, describe, expect, test, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { createState, editorExtensions, INDENT_ACTIVE_COLOR, INDENT_COLOR } from "../editor";
import { toggleReading } from "../mdlive";
import { applyTheme, BUILTIN_THEMES, DEFAULT_THEME } from "../../theme/themes";
import "../../theme/tokens.css";
import "../../ui/ui.css";
import "../../shell/shell.css";

const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) {
    cleanup.pop()!();
  }
  document.documentElement.removeAttribute("data-glass");
  applyTheme(BUILTIN_THEMES[DEFAULT_THEME]);
});

describe("Theme × Glass indent marker matrix", () => {
  const cases = Object.keys(BUILTIN_THEMES).flatMap((name) => [
    { name, glass: false },
    { name, glass: true },
  ]);

  test.each(cases)("$name (glass=$glass) resolves non-hardcoded indent variables and color-scheme", ({ name, glass }) => {
    if (glass) {
      document.documentElement.setAttribute("data-glass", "");
    } else {
      document.documentElement.removeAttribute("data-glass");
    }
    const theme = BUILTIN_THEMES[name];
    applyTheme(theme, glass);

    const el = document.createElement("div");
    el.style.cssText = "height:180px;width:280px";
    document.body.append(el);
    const view = new EditorView({
      parent: el,
      state: EditorState.create({
        doc: "function demo() {\n  if (ok) {\n    return 1;\n  }\n}\n",
        extensions: editorExtensions(),
      }),
    });
    cleanup.push(() => {
      view.destroy();
      el.remove();
    });

    const line = view.dom.querySelector<HTMLElement>(".cm-indent-markers")!;
    expect(line).not.toBeNull();
    const inactiveVar = getComputedStyle(line).getPropertyValue("--indent-marker-bg-color").trim();
    const activeVar = getComputedStyle(line).getPropertyValue("--indent-marker-active-bg-color").trim();
    expect(inactiveVar).not.toBe("#2c2c2e");
    expect(activeVar).not.toBe("#6e6e73");
    expect(INDENT_COLOR).toContain("var(--fg-4");
    expect(INDENT_ACTIVE_COLOR).toContain("var(--fg-3");

    // Resolve actual computed colors via probe elements so browser color-mix() output is verified.
    const probeInactive = document.createElement("div");
    const probeActive = document.createElement("div");
    probeInactive.style.color = inactiveVar;
    probeActive.style.color = activeVar;
    line.append(probeInactive, probeActive);
    const cInactive = getComputedStyle(probeInactive).color;
    const cActive = getComputedStyle(probeActive).color;
    expect(cInactive).not.toBe("rgb(44, 44, 46)");
    expect(cActive).not.toBe("rgb(110, 110, 115)");
    expect(cInactive).not.toBe(cActive);
  });
});

describe("Cursor-line edge focus × reading-mode matrix", () => {
  test.each([
    { mode: "focused code", file: "main.ts", doc: "const x = 1;\nconst y = 2;\n", focus: true, reading: false, expectEdge: true },
    {
      mode: "unfocused code",
      file: "main.ts",
      doc: "const x = 1;\nconst y = 2;\n",
      focus: false,
      reading: false,
      expectEdge: false,
    },
    {
      mode: "focused Markdown reading view",
      file: "README.md",
      doc: "# Title\n\nParagraph text.\n",
      focus: true,
      reading: true,
      expectEdge: false,
    },
  ])("$mode -> activeLine inset edge=$expectEdge", async ({ file, doc, focus, reading, expectEdge }) => {
    const sink = document.createElement("button");
    const el = document.createElement("div");
    el.style.cssText = "height:200px;width:320px";
    document.body.append(sink, el);
    const view = new EditorView({ parent: el, state: await createState(file, doc) });
    cleanup.push(() => {
      view.destroy();
      el.remove();
      sink.remove();
    });

    if (focus) {
      await userEvent.click(view.contentDOM);
    } else {
      await userEvent.click(sink);
    }
    if (reading) {
      toggleReading(view);
    }

    const activeLine = view.dom.querySelector<HTMLElement>(".cm-activeLine")!;
    expect(activeLine).not.toBeNull();
    const style = getComputedStyle(activeLine);
    if (expectEdge) {
      expect(style.boxShadow).not.toBe("none");
    } else {
      expect(style.boxShadow).toBe("none");
      expect(style.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    }
  });
});

describe("E10 scrollbar, spacing, and hover matrix", () => {
  test("editor and tree scrollbars stay transparent at rest and appear on hover", async () => {
    const pane = document.createElement("div");
    pane.className = "pane";
    pane.style.cssText = "position:relative;width:300px;height:160px";
    const tree = document.createElement("div");
    tree.className = "tree";
    tree.style.cssText = "width:220px;height:120px";
    document.body.append(pane, tree);

    const view = new EditorView({
      parent: pane,
      state: EditorState.create({ doc: "a\n".repeat(40), extensions: editorExtensions() }),
    });
    cleanup.push(() => {
      view.destroy();
      pane.remove();
      tree.remove();
    });

    const scroller = pane.querySelector<HTMLElement>(".cm-scroller")!;
    expect(getComputedStyle(scroller).getPropertyValue("--scrollbar-thumb").trim()).toBe("transparent");
    expect(getComputedStyle(tree).getPropertyValue("--scrollbar-thumb").trim()).toBe("transparent");

    await userEvent.hover(view.dom);
    expect(getComputedStyle(scroller).getPropertyValue("--scrollbar-thumb").trim()).not.toBe("transparent");

    await userEvent.hover(tree);
    expect(getComputedStyle(tree).getPropertyValue("--scrollbar-thumb").trim()).not.toBe("transparent");

    // Non-enumerated scrollable surfaces (.picker-list, <pre>) must also inherit slim scrollbars.
    const other = document.body.appendChild(Object.assign(document.createElement("div"), { className: "pdf-viewer" }));
    const pre = document.body.appendChild(document.createElement("pre"));
    cleanup.push(() => {
      other.remove();
      pre.remove();
    });
    const expectedWidth = CSS.supports("scrollbar-color: auto") ? "thin" : "auto";
    expect(getComputedStyle(other).scrollbarWidth).toBe(expectedWidth);
    expect(getComputedStyle(pre).scrollbarWidth).toBe(expectedWidth);
  });

  test("tree-row inset spacing, action+git badge gap, and empty-pane recent file hover", async () => {
    const wrap = document.createElement("div");
    wrap.style.cssText = "position:relative;width:240px;height:120px";
    const row = document.createElement("div");
    row.className = "tree-row cursor";
    const actionBtn = document.createElement("button");
    actionBtn.className = "tree-action-btn";
    const badge = document.createElement("span");
    badge.className = "tree-git-badge git-mod";
    badge.textContent = "M";
    row.append(actionBtn, badge);

    const recentBtn = document.createElement("button");
    recentBtn.className = "pane-empty-file";
    recentBtn.textContent = "src/main.go";
    wrap.append(row);
    document.body.append(wrap, recentBtn);
    cleanup.push(() => {
      wrap.remove();
      recentBtn.remove();
    });

    const rowStyle = getComputedStyle(row);
    expect(rowStyle.left).toBe("4px");
    expect(rowStyle.right).toBe("6px");
    expect(getComputedStyle(badge).marginLeft).toBe("2px");

    const restColor = getComputedStyle(recentBtn).color;
    await userEvent.hover(recentBtn);
    await vi.waitFor(() => expect(getComputedStyle(recentBtn).color).not.toBe(restColor));
  });
});
