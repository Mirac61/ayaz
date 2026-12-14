// PDF viewer on pdf.js' PDFViewer (ADR-0004), loaded on the first PDF. Keys like a pager:
// j/k scroll, <C-d>/<C-u> half a page, gg/G, J/K next/previous page, + - zoom, 0 page width, 1 100 %, / n N search.
// The buttons in the top right and <C->wheel do the zooming too.
// The measures "pdf:first-page" (K6) and "pdf:find" (K7) go to the performance timeline.
import { registerViewer, type ViewContext, type ViewHandle } from "../core/viewers";
import { draw, INK_WIDTH, NEUTRAL, strokeInk, type Ink, type Op } from "./imageEdit";
import { editScale, fromBase64, replacePage, toBase64, wheelZoom } from "./pdfEdit";
import "./pdf.css";
import "./image.css";

const LINE = 40; // px per j/k
const ZOOM = 1.1; // the step of the keys and buttons; the wheel follows its own delta (wheelZoom)

// pdf_viewer.mjs reads globalThis.pdfjsLib, which pdfjs-dist sets when it loads, so the core must load first.
const load = async () => {
  const pdfjs = await import("pdfjs-dist");
  return Promise.all([
    pdfjs,
    import("pdfjs-dist/web/pdf_viewer.mjs"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    import("./pdfRender"),
    import("pdfjs-dist/web/pdf_viewer.css"),
  ]);
};

// The place to return to: what the viewer kept for this file, or null for a fresh open. A missing or broken page
// means "start at the beginning", never page 0 or NaN.
export function pdfPlace(state: unknown): { page: number; scale: string } | null {
  const s = state as { page?: unknown; scale?: unknown } | null | undefined;
  if (!s || typeof s.page !== "number" || !Number.isFinite(s.page) || s.page < 1) {
    return null;
  }
  return {
    page: Math.floor(s.page),
    scale: typeof s.scale === "string" && s.scale ? s.scale : "page-width",
  };
}

export function mountPdf(el: HTMLElement, ctx: ViewContext): ViewHandle {
  const t0 = performance.now();
  const box = document.createElement("div");
  box.className = "pdf-viewer";
  box.tabIndex = 0;
  box.setAttribute("role", "document");
  const pages = document.createElement("div");
  pages.className = "pdfViewer";
  box.append(pages);
  const find = document.createElement("input");
  find.className = "pdf-find";
  find.setAttribute("aria-label", "Search in PDF");
  find.hidden = true;
  const bar = document.createElement("div");
  bar.className = "pdf-bar image-bar"; // the image viewer's 36 px row, so the editor tools fit in without a second style
  const editFrame = document.createElement("div");
  editFrame.className = "pdf-edit";
  editFrame.tabIndex = 0;
  editFrame.hidden = true;
  const editCanvas = document.createElement("canvas");
  editCanvas.className = "pdf-edit-canvas";
  editFrame.append(editCanvas);
  // One icon button, drawn and sized like every other icon button in the chrome (ui/ui.css).
  const mk = (glyph: string, title: string, fn: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ui-icon";
    b.dataset.glyph = glyph;
    b.title = title;
    b.setAttribute("aria-label", title);
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      fn();
      (editing ? editFrame : box).focus();
    });
    return b;
  };
  // A tool is the same icon button, marked as part of the row; a hairline groups them like in the image editor.
  const tool = (glyph: string, title: string, fn: () => void) => {
    const b = mk(glyph, title, fn);
    b.classList.add("image-tool");
    return b;
  };
  const svgTool = (title: string, paths: string[], fn: () => void) => {
    const b = mk("", title, fn);
    delete b.dataset.glyph;
    b.classList.add("image-tool");
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    for (const d of paths) {
      const p = document.createElementNS(ns, "path");
      p.setAttribute("d", d);
      svg.append(p);
    }
    b.append(svg);
    return b;
  };
  const sep = () => {
    const s = document.createElement("span");
    s.className = "image-sep";
    return s;
  };
  const tools = document.createElement("div");
  tools.className = "image-tools";
  const zoomGroup = document.createElement("div");
  zoomGroup.className = "image-zoom";
  const row = document.createElement("div");
  row.className = "image-row";
  bar.append(row);
  el.append(box, find, bar, editFrame);

  let viewer: import("pdfjs-dist/web/pdf_viewer.mjs").PDFViewer | null = null;
  let bus: import("pdfjs-dist/web/pdf_viewer.mjs").EventBus | null = null;
  let task: import("pdfjs-dist").PDFDocumentLoadingTask | null = null; // the newest load
  let shown: import("pdfjs-dist").PDFDocumentLoadingTask | null = null; // the document on screen
  // One pdf.js worker for every load of this viewer, so a reload does not start another thread; dispose ends it.
  let pdfWorker: import("pdfjs-dist").PDFWorker | null = null;
  let open: ((url: string) => Promise<void>) | undefined; // set once pdf.js has loaded
  let renderer: import("./pdfRender").Renderer | null = null;
  let keep = pdfPlace(ctx.state); // page and zoom to restore after a reload or a tab switch
  let disposed = false,
    error = "",
    matches = "",
    query = "",
    findStart = 0,
    lastG = 0;
  const fail = (e: unknown) => {
    error = `can't show this PDF: ${e instanceof Error ? e.message : e}`;
    ctx.onStatus();
  };

  // Editing the current page: the picture pdf.js rendered, the steps on it and the stroke under the pointer.
  // editBytes is the document at entry, so a reload cannot move the edit onto another version of the file.
  let editing = false,
    editPage = 1,
    editBytes: Uint8Array | null = null,
    editName = "", // the copy's name, from the URL at entry; a moved source must not rename it
    editSeq = 0, // invalidates an entry or a save whose page or session is gone
    pageScale = 2, // points to pixels of this edit; editScale caps it by the page's area
    note = "", // the last save or its error, in the status line
    base: HTMLCanvasElement | null = null, // the page as pdf.js rendered it
    flat: HTMLCanvasElement | null = null, // base plus the committed steps
    baseSize = { w: 0, h: 0 }, // in picture pixels
    pageSize = { w: 0, h: 0 }; // in PDF points
  let ops: Op[] = [],
    past: Op[][] = [],
    future: Op[][] = [];
  let ink: "pen" | "marker" | null = null,
    inkColor = "#f07178",
    inkSize = 1,
    stroke: Ink | null = null;
  const stem = () =>
    decodeURIComponent(ctx.url.slice(ctx.url.lastIndexOf("/") + 1))
      .replace(/[?#].*$/, "")
      .replace(/\.[^.]+$/, "") || "pdf";

  // The page plus the stroke being drawn; the committed steps are already in flat, so a move costs one draw.
  const paintEdit = () => {
    if (!flat) {
      return;
    }
    editCanvas.width = flat.width;
    editCanvas.height = flat.height;
    const g = editCanvas.getContext("2d")!;
    g.drawImage(flat, 0, 0);
    if (stroke) {
      strokeInk(g, stroke);
    }
  };
  function renderEdit() {
    if (!base) {
      return;
    }
    flat = draw(base, baseSize, ops, NEUTRAL);
    paintEdit();
  }
  const snapshot = () => {
    past.push(ops.slice());
    future = []; // a fresh step drops the steps that undo had taken back
    if (past.length > 50) {
      past.shift();
    }
  };
  const undo = () => {
    const p = past.pop();
    if (!p) {
      return;
    }
    future.push(ops);
    ops = p;
    renderEdit();
  };
  const redo = () => {
    const f = future.pop();
    if (!f) {
      return;
    }
    past.push(ops);
    ops = f;
    renderEdit();
  };
  const turn = (d: 1 | -1) => {
    snapshot();
    ops.push({ k: "rot", d });
    renderEdit();
  };
  const reset = () => {
    snapshot();
    ops = [];
    renderEdit();
  };

  // Pen and highlighter, the same colours and sizes as in the image editor; the icons are masks there too.
  const penBtn = mk("", "Pen", () => setInk(ink === "pen" ? null : "pen"));
  delete penBtn.dataset.glyph;
  penBtn.classList.add("image-tool", "image-pen");
  const markerBtn = mk("", "Highlighter", () => setInk(ink === "marker" ? null : "marker"));
  delete markerBtn.dataset.glyph;
  markerBtn.classList.add("image-tool", "image-marker");
  const panel = document.createElement("div");
  panel.className = "image-ink-panel";
  panel.hidden = true;
  const colorBtns: HTMLButtonElement[] = [];
  for (const c of ["#f07178", "#e0af68", "#9ece6a", "#7aa2f7", "#e6e6e6"]) {
    const swatch = document.createElement("button");
    swatch.type = "button";
    swatch.className = "image-swatch";
    swatch.style.background = c;
    swatch.title = c;
    swatch.setAttribute("aria-label", `Ink ${c}`);
    swatch.classList.toggle("on", c === inkColor);
    swatch.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      inkColor = c;
      for (const x of colorBtns) {
        x.classList.toggle("on", x === swatch);
      }
      editFrame.focus();
    });
    colorBtns.push(swatch);
    panel.append(swatch);
  }
  panel.append(sep());
  const sizeBtns: HTMLButtonElement[] = [];
  [4, 8, 12].forEach((dot, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "image-ink-size";
    b.title = ["Thin line", "Medium line", "Thick line"][i];
    b.setAttribute("aria-label", b.title);
    const d = document.createElement("span");
    d.className = "image-ink-dot";
    d.style.width = `${dot}px`;
    d.style.height = `${dot}px`;
    b.append(d);
    b.classList.toggle("on", i === inkSize);
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      inkSize = i;
      sizeBtns.forEach((x, j) => x.classList.toggle("on", j === i));
      editFrame.focus();
    });
    sizeBtns.push(b);
    panel.append(b);
  });
  function setInk(kind: "pen" | "marker" | null) {
    ink = kind;
    penBtn.classList.toggle("on", kind === "pen");
    markerBtn.classList.toggle("on", kind === "marker");
    panel.hidden = kind === null;
    editFrame.classList.toggle("inking", kind !== null);
    placeInkPanel();
    if (kind === null) {
      stroke = null;
      paintEdit();
    }
  }
  // The colours sit under the tool that is on, like in the image editor.
  function placeInkPanel() {
    if (panel.hidden) {
      return;
    }
    const anchor = ink === "pen" ? penBtn : markerBtn;
    const r = bar.getBoundingClientRect(),
      b = anchor.getBoundingClientRect();
    const w = panel.offsetWidth;
    panel.style.left = `${Math.round(Math.max(8, Math.min(r.width - w - 8, b.left - r.left + b.width / 2 - w / 2)))}px`;
  }

  const editBtn = tool("\uf044", "Edit this page", () => void setEdit(!editing));
  editBtn.classList.add("image-edit");
  const saveBtn = tool("\uf0c7", "Save a PDF copy next to the file", () => void savePdf());
  // The copy's edited page is a picture: saying so here is the only place before the text and links are gone.
  saveBtn.title = "Save a PDF copy next to the file; this page becomes a picture and loses its text and links";
  saveBtn.classList.add("image-save");
  saveBtn.style.display = "none";
  tools.append(
    sep(),
    svgTool("Rotate the page left", ["M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", "M3 3v5h5"], () => turn(-1)),
    svgTool("Rotate the page right", ["M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8", "M21 3v5h-5"], () => turn(1)),
    sep(),
    penBtn,
    markerBtn,
    sep(),
    svgTool("Undo the last step", ["M19 12H5", "m12 19-7-7 7-7"], undo),
    svgTool("Redo the step undo took back", ["M5 12h14", "m12 5 7 7-7 7"], redo),
    tool("\uf12d", "Back to the original", reset),
  );
  bar.append(panel);
  zoomGroup.append(
    mk("\uf010", "Zoom out", () => zoom(1 / ZOOM)),
    mk("\uf00e", "Zoom in", () => zoom(ZOOM)),
    mk("\uf0b2", "Fit the page", () => fitPage("page-fit")),
    mk("\uf07e", "Fit the width", () => fitPage("page-width")),
  );
  row.append(editBtn, tools, zoomGroup, saveBtn);

  // The page under the pen becomes a canvas in the pane; the viewer waits underneath until it is done.
  async function setEdit(on: boolean) {
    const seq = ++editSeq;
    if (on === editing) {
      return;
    }
    if (!on) {
      editing = false;
      editBytes = null;
      editName = "";
      setInk(null);
      stroke = null;
      base = flat = null;
      ops = [];
      past = [];
      future = [];
      note = "";
      editFrame.hidden = true;
      box.hidden = false;
      bar.classList.remove("editing");
      editBtn.dataset.glyph = "\uf044";
      editBtn.title = editBtn.getAttribute("aria-label") ?? "Edit this page";
      editBtn.setAttribute("aria-label", "Edit this page");
      zoomGroup.style.display = "";
      saveBtn.style.display = "none";
      saveBtn.style.marginLeft = "";
      box.focus();
      ctx.onStatus();
      return;
    }
    if (disposed || !viewer || !shown) {
      return;
    }
    const load = shown;
    const pageNumber = viewer.currentPageNumber;
    try {
      const doc = await load.promise;
      const page = await doc.getPage(pageNumber);
      const one = page.getViewport({ scale: 1 });
      pageScale = editScale(one.width, one.height);
      const vp = page.getViewport({ scale: pageScale });
      const c = document.createElement("canvas");
      // Floor, so the capped area stays under the budget even with a fractional scale.
      c.width = Math.max(1, Math.floor(vp.width));
      c.height = Math.max(1, Math.floor(vp.height));
      // The bytes come from the document on screen, not from a later fetch: a reload must not move the edit.
      const [bytes] = await Promise.all([
        doc.getData(),
        page.render({ canvas: c, canvasContext: c.getContext("2d")!, viewport: vp }).promise,
      ]);
      // The viewer may have moved on while this page rendered; entering now would put another page under the pen.
      if (disposed || seq !== editSeq || shown !== load || viewer.currentPageNumber !== pageNumber) {
        return;
      }
      base = c;
      baseSize = { w: c.width, h: c.height };
      pageSize = { w: vp.width / pageScale, h: vp.height / pageScale };
      editPage = pageNumber;
      editBytes = bytes;
      editName = stem();
    } catch (e) {
      if (seq === editSeq && !disposed) {
        fail(e);
      }
      return;
    }
    editing = true;
    ops = [];
    past = [];
    future = [];
    note = "";
    box.hidden = true;
    find.hidden = true;
    editFrame.hidden = false;
    bar.classList.add("editing");
    editBtn.dataset.glyph = "\uf00d";
    editBtn.title = "Leave edit mode";
    editBtn.setAttribute("aria-label", "Leave edit mode");
    zoomGroup.style.display = "none";
    saveBtn.style.display = "";
    saveBtn.style.marginLeft = "auto"; // the zoom is gone while editing; save takes its end of the row
    renderEdit();
    editFrame.focus();
    ctx.onStatus();
  }

  // The edited page is saved as a copy: pdf-lib replaces just that page with the picture, every other page stays.
  async function savePdf() {
    if (!ctx.saveNew || !base || !editing || !editBytes) {
      return;
    }
    const seq = editSeq;
    // Everything below is taken before the first await: leaving and re-entering must not move this save.
    const page = editPage;
    const source = editBytes;
    const name = editName;
    saveBtn.disabled = true;
    try {
      const c = draw(base, baseSize, ops, NEUTRAL);
      const png = fromBase64(c.toDataURL("image/png").split(",")[1]);
      const turns = ops.filter((op) => op.k === "rot" && op.d !== 2).length % 2;
      const size = turns ? { w: pageSize.h, h: pageSize.w } : pageSize;
      const out = await replacePage(source, page - 1, png, size);
      const saved = await ctx.saveNew(`${name}-edited.pdf`, toBase64(out));
      if (seq === editSeq) {
        note = `saved ${saved}`;
      }
    } catch (e) {
      if (seq === editSeq) {
        note = `can't save: ${e instanceof Error ? e.message : e}`;
      }
    }
    saveBtn.disabled = false;
    ctx.onStatus();
  }

  const editPoint = (e: PointerEvent) => {
    const r = editCanvas.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) * editCanvas.width) / r.width,
      y: ((e.clientY - r.top) * editCanvas.height) / r.height,
    };
  };
  editCanvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !ink || !editing) {
      return;
    }
    editFrame.focus();
    try {
      editCanvas.setPointerCapture(e.pointerId);
    } catch {
      /* a synthetic pointer: no capture to take */
    }
    snapshot(); // the whole stroke is one step
    stroke = {
      pts: [editPoint(e)],
      color: inkColor,
      width: INK_WIDTH[ink][inkSize] * pageScale,
      alpha: ink === "pen" ? 1 : 0.35,
    };
    paintEdit();
  });
  const commitStroke = () => {
    if (!stroke) {
      return;
    }
    ops.push({ k: "ink", ink: stroke });
    stroke = null;
    renderEdit();
  };
  editCanvas.addEventListener("pointermove", (e) => {
    if (!stroke) {
      return;
    }
    if (!e.buttons) {
      commitStroke(); // the up was lost outside the canvas: end the stroke instead of growing it forever
      return;
    }
    stroke.pts.push(editPoint(e));
    paintEdit();
  });
  editCanvas.addEventListener("pointerup", commitStroke);
  editCanvas.addEventListener("pointercancel", () => {
    stroke = null;
    paintEdit();
  });
  editFrame.addEventListener("keydown", (e) => {
    const f: Record<string, () => void> = {
      u: undo,
      r: redo,
      "[": () => turn(-1),
      "]": () => turn(1),
    };
    if (e.key === "Escape") {
      void setEdit(false);
    } else if (!f[e.key]) {
      return;
    } else {
      f[e.key]();
    }
    e.preventDefault();
  });
  tools.addEventListener(
    "scroll",
    () => {
      placeInkPanel();
      tools.classList.toggle("back", tools.scrollLeft > 1);
      tools.classList.toggle("more", tools.scrollWidth - tools.clientWidth - tools.scrollLeft > 1);
    },
    { passive: true },
  );

  const search = (again: boolean, previous = false) => {
    if (!query || !bus) {
      return;
    }
    if (!again) {
      findStart = performance.now();
    }
    bus.dispatch("find", {
      source: null,
      type: again ? "again" : "",
      query,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious: previous,
      matchDiacritics: false,
    });
  };

  load()
    .then(async ([pdfjs, web, worker, { createRenderer, renderTask }]) => {
      if (disposed) {
        return;
      }
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      pdfWorker = new pdfjs.PDFWorker();
      const r = (renderer = createRenderer());
      // Page canvases are drawn by the render worker (S8), so scrolling keeps the main thread free.
      bus = new web.EventBus();
      const links = new web.PDFLinkService({ eventBus: bus, externalLinkTarget: web.LinkTarget.BLANK });
      const finder = new web.PDFFindController({ eventBus: bus, linkService: links });
      // maxCanvasPixels: pdf.js' mobile cap. The 10 pages it keeps render at low resolution, only the visible part sharp on top;
      // at full Retina resolution each page canvas took ~30 MB and K8 went to +477 MB.
      viewer = new web.PDFViewer({
        container: box as HTMLDivElement,
        viewer: pages,
        eventBus: bus,
        linkService: links,
        findController: finder,
        maxCanvasPixels: 5242880,
      });
      links.setViewer(viewer);
      // Like Chrome and Preview: while scrolling, pages show their low-resolution canvas and the sharp detail canvas follows
      // 100 ms after the scroll stops. Redrawing it every other frame missed frames at 120 Hz (perf-log).
      let scrolling = 0;
      box.addEventListener("scroll", () => {
        clearTimeout(scrolling);
        scrolling = window.setTimeout(() => ((scrolling = 0), !disposed && viewer?.update()), 100);
      });
      const queue = viewer.renderingQueue!,
        pick = queue.getHighestPriority.bind(queue);
      queue.getHighestPriority = (visible, views, down, extra, ignoreDetail) =>
        pick(visible, views, down, extra, ignoreDetail || scrolling !== 0);
      bus.on("pagesinit", () => {
        viewer!.currentScaleValue = keep?.scale ?? "page-width";
        if (keep) {
          viewer!.currentPageNumber = Math.min(keep.page, viewer!.pagesCount);
        }
      });
      bus.on("pagerendered", (e: { pageNumber: number }) => {
        if (e.pageNumber === 1 && !performance.getEntriesByName("pdf:first-page").length) {
          performance.measure("pdf:first-page", { start: t0 });
        }
      });
      bus.on("updatefindmatchescount", (e: { matchesCount: { current: number; total: number } }) => {
        matches = e.matchesCount.total ? `${e.matchesCount.current}/${e.matchesCount.total} matches` : "";
        ctx.onStatus();
      });
      bus.on("updatefindcontrolstate", (e: { state: number; matchesCount: { total: number } }) => {
        if (e.state === web.FindState.NOT_FOUND) {
          matches = `no match for "${query}"`;
        }
        if (e.state !== web.FindState.PENDING && findStart) {
          performance.measure("pdf:find", { start: findStart });
          findStart = 0;
        }
        ctx.onStatus();
      });
      for (const ev of ["pagechanging", "scalechanging"]) {
        bus.on(ev, () => {
          // The page and zoom a tab switch returns to; a destroyed viewer reports nothing.
          if (viewer?.pagesCount) {
            ctx.remember?.({ page: viewer.currentPageNumber, scale: viewer.currentScaleValue });
          }
          ctx.onStatus();
        });
      }
      // No scripting manager, so JavaScript inside a PDF never runs. A newer load wins over one still running.
      open = async (url) => {
        const t = (task = pdfjs.getDocument({ url, enableXfa: false, worker: pdfWorker! }));
        const doc = await t.promise;
        if (disposed || t !== task) {
          return void t.destroy();
        }
        // The worker opens the file only now, so renders of the old document that are still queued get cancelled, not drawn with the new one.
        r.open(url).catch(() => {});
        const getPage = doc.getPage.bind(doc);
        doc.getPage = async (n) => {
          const page = await getPage(n); // pdf.js caches the proxy, so this sets the same render again
          page.render = (p) => renderTask(r, n, p);
          return page;
        };
        viewer!.setDocument(doc);
        links.setDocument(doc);
        void shown?.destroy();
        shown = t;
        error = "";
      };
      await open(ctx.url);
    })
    .catch(fail);

  // Links leave through the system browser, never inside the app.
  box.addEventListener(
    "click",
    (e) => {
      const a = (e.target as Element).closest("a");
      const href = a?.getAttribute("href");
      if (!a || !href || href.startsWith("#")) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      ctx.openURL?.(a.href);
    },
    true,
  );

  const scroll = (dy: number) => box.scrollBy({ top: dy });
  const zoom = (f: number) => {
    if (viewer) {
      viewer.currentScale = Math.min(10, Math.max(0.1, viewer.currentScale * f));
    }
  };
  const fitPage = (value: string) => {
    if (viewer) {
      viewer.currentScaleValue = value;
    }
  };
  // Ctrl or Command with the wheel zooms, around its middle (a trackpad pinch arrives this way too);
  // a plain wheel keeps scrolling the pages.
  box.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey && !e.metaKey) {
        return;
      }
      e.preventDefault();
      zoom(wheelZoom(e.deltaY, ZOOM)); // smooth on a trackpad pinch, one step per mouse notch
    },
    { passive: false },
  );
  const keys: Record<string, () => void> = {
    j: () => scroll(LINE),
    k: () => scroll(-LINE),
    J: () => viewer?.nextPage(),
    K: () => viewer?.previousPage(),
    G: () => viewer && (viewer.currentPageNumber = viewer.pagesCount),
    "+": () => zoom(ZOOM),
    "=": () => zoom(ZOOM),
    "-": () => zoom(1 / ZOOM),
    "0": () => fitPage("page-width"),
    "1": () => fitPage("1"),
    "/": () => {
      find.hidden = false;
      find.value = query;
      find.select();
      find.focus();
    },
    n: () => search(true),
    N: () => search(true, true),
  };
  box.addEventListener("keydown", (e) => {
    let f: (() => void) | undefined;
    if (e.ctrlKey && !e.metaKey && !e.altKey) {
      f = {
        d: () => scroll(box.clientHeight / 2),
        u: () => scroll(-box.clientHeight / 2),
        "=": () => zoom(ZOOM),
        "+": () => zoom(ZOOM),
        "-": () => zoom(1 / ZOOM),
      }[e.key];
    } else if (!e.metaKey && !e.altKey) {
      if (e.key === "g") {
        // gg: two within a second
        const now = Date.now(),
          second = now - lastG < 1000;
        lastG = second ? 0 : now;
        f = second ? () => box.scrollTo({ top: 0 }) : () => {};
      } else {
        f = keys[e.key];
      }
    }
    if (!f) {
      return;
    }
    e.preventDefault();
    f();
  });
  find.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      query = find.value;
      search(false);
    } else if (e.key !== "Escape") {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    find.hidden = true;
    box.focus();
  });

  return {
    focus: () => (editing ? editFrame : box).focus(),
    dispose: () => {
      disposed = true;
      // A worker handed to getDocument is not ended with its documents: it goes once both are destroyed.
      const worker = pdfWorker;
      pdfWorker = null;
      const ended = Promise.allSettled([task?.destroy(), shown?.destroy()]);
      void ended.then(() => worker?.destroy());
      renderer?.dispose();
      viewer?.cleanup();
      box.remove();
      find.remove();
      bar.remove();
      editFrame.remove();
    },
    status: () =>
      error ||
      (editing
        ? `page ${editPage}/${viewer?.pagesCount ?? 1}  editing${note ? `  ${note}` : ""}`
        : viewer?.pagesCount
          ? `page ${viewer.currentPageNumber}/${viewer.pagesCount}  ${Math.round(viewer.currentScale * 100)}%${matches ? "  " + matches : ""}`
          : "loading"),
    // A file caught halfway through being written fails to load and keeps the old one; its next change loads it again.
    reload: () => {
      if (viewer?.pagesCount) {
        keep = { page: viewer.currentPageNumber, scale: viewer.currentScaleValue };
      }
      matches = "";
      open?.(`${ctx.url}?t=${Date.now()}`).catch(fail); // ?t=: past the HTTP cache, like the image viewer
    },
  };
}

registerViewer({ id: "pdf", exts: ["pdf"], mount: mountPdf });
