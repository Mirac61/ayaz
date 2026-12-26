// Jupyter notebooks, read-only: Markdown, code and the saved outputs. Nothing is run.
// shortcut: code cells are not highlighted and cells can't be edited; add both together with a kernel.
import DOMPurify from "dompurify";
import MarkdownIt from "markdown-it";
import { registerViewer, type ViewContext, type ViewHandle } from "../core/viewers";
import "./notebook.css";

const md = new MarkdownIt({ html: true, linkify: true });
// The file is somebody else's: no scripts or handlers (DOMPurify), and nothing that restyles or posts from the app.
const clean = (html: string) =>
  DOMPurify.sanitize(html, { FORBID_TAGS: ["style", "form", "input", "button"], FORBID_ATTR: ["style"] });

const text = (v: unknown) => (Array.isArray(v) ? v.join("") : typeof v === "string" ? v : "");
// eslint-disable-next-line no-control-regex
const plain = (v: unknown) => text(v).replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, content = "") {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = content;
  return node;
}

function image(src: string) {
  const img = el("img", "nb-image");
  img.src = src;
  img.alt = "cell output";
  return img;
}

// The richest form of an output that can be shown.
function output(o: Record<string, any>): HTMLElement | null {
  if (o.output_type === "stream") {
    return el("pre", `nb-output${o.name === "stderr" ? " nb-error" : ""}`, plain(o.text));
  }
  if (o.output_type === "error") {
    return el("pre", "nb-output nb-error", plain((o.traceback ?? []).join("\n")) || `${o.ename}: ${o.evalue}`);
  }
  const data: Record<string, unknown> = o.data ?? {};
  for (const type of ["image/png", "image/jpeg"]) {
    if (data[type]) {
      return image(`data:${type};base64,${text(data[type]).replace(/\s/g, "")}`);
    }
  }
  if (data["image/svg+xml"]) {
    // as an image: an SVG in <img> runs no script
    return image(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(text(data["image/svg+xml"]))}`);
  }
  if (data["text/html"]) {
    const box = el("div", "nb-output");
    box.innerHTML = clean(text(data["text/html"]));
    return box;
  }
  return data["text/plain"] ? el("pre", "nb-output", plain(data["text/plain"])) : null;
}

// The notebook as DOM; null when the text is not one.
export function renderNotebook(source: string): HTMLElement | null {
  let cells: unknown;
  try {
    cells = JSON.parse(source)?.cells;
  } catch {
    return null;
  }
  if (!Array.isArray(cells)) {
    return null;
  }
  const page = el("div", "nb-page");
  for (const c of cells as Record<string, any>[]) {
    if (c?.cell_type === "markdown") {
      const box = el("div", "nb-markdown");
      box.innerHTML = clean(md.render(text(c.source)));
      page.append(box);
    } else if (c) {
      const cell = el("div", "nb-cell");
      cell.append(el("div", "nb-count", c.cell_type === "code" ? `[${c.execution_count ?? " "}]` : ""));
      cell.append(el("pre", "nb-source", text(c.source)));
      for (const o of Array.isArray(c.outputs) ? c.outputs : []) {
        const shown = o && output(o);
        if (shown) {
          cell.append(shown);
        }
      }
      page.append(cell);
    }
  }
  return page;
}

export function mountNotebook(host: HTMLElement, ctx: ViewContext): ViewHandle {
  const box = el("div", "notebook-viewer");
  box.tabIndex = 0;
  host.append(box);
  let cells = "";
  let seq = 0;
  const draw = async () => {
    const n = ++seq;
    const source =
      ctx.getContent?.() ??
      (await fetch(ctx.url).then(
        (r) => (r.ok ? r.text() : null),
        () => null,
      ));
    if (n !== seq) {
      return;
    }
    const page = source === null ? null : renderNotebook(source);
    box.replaceChildren(page ?? el("pre", "nb-source", source ?? "Can't read this file"));
    cells = page ? `${page.childElementCount} cells` : "not a notebook";
    ctx.onStatus();
  };
  // a link must not navigate the app away
  box.addEventListener("click", (e) => {
    const a = (e.target as Element).closest("a[href]");
    if (a) {
      e.preventDefault();
      const href = a.getAttribute("href")!;
      if (/^https?:\/\//i.test(href)) {
        ctx.openURL?.(href);
      }
    }
  });
  box.addEventListener("keydown", (e) => {
    if ((e.key === "j" || e.key === "k") && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      box.scrollBy({ top: e.key === "j" ? 60 : -60 });
    }
  });
  void draw();
  return {
    focus: () => box.focus(),
    status: () => cells,
    reload: () => void draw(),
    dispose: () => {
      seq++;
      box.remove();
    },
  };
}

registerViewer({ id: "notebook", exts: ["ipynb"], mount: mountNotebook });
