// Image viewer: fit or 100 %, zoom with + - 0 1, the wheel or the buttons, pan with h j k l or a drag, and a double
// click for 100 %. GIFs animate and SVGs stay inert, both through <img>. Edit mode shows a canvas with the steps of
// imageEdit.ts and saves a PNG copy next to the file.
import { registerViewer, type ViewContext, type ViewHandle } from "../core/viewers";
import {
  base64Of,
  clampCrop,
  dims,
  draw,
  drawOps,
  INK_WIDTH,
  MIN_CROP,
  NEUTRAL,
  rect,
  strokeInk,
  withTone,
  type Ink,
  type Op,
  type Rect,
  type Tone,
} from "./imageEdit";
import "./image.css";

const STEP = 1.25;
const PAN = 0.1; // share of the pane per h/j/k/l
const MIN = 0.02,
  MAX = 32;
const WHEEL = 0.002; // scale per wheel pixel, around the pointer

export function mountImage(el: HTMLElement, ctx: ViewContext): ViewHandle {
  // The box holds the tool row and the frame the picture is drawn in, like the browser and HTML preview viewers.
  const box = document.createElement("div");
  box.className = "image-viewer";
  box.tabIndex = 0;
  box.dataset.editing = "false";
  const frame = document.createElement("div");
  frame.className = "image-frame";
  frame.setAttribute("role", "img");
  const img = document.createElement("img");
  img.draggable = false;
  img.alt = decodeURIComponent(ctx.url.slice(ctx.url.lastIndexOf("/") + 1));
  frame.setAttribute("aria-label", img.alt);
  const cv = document.createElement("canvas");
  cv.className = "image-canvas";
  cv.hidden = true;
  // The stroke being drawn, over the committed picture; the next frame moves it onto the canvas.
  const inkLayer = document.createElement("canvas");
  inkLayer.className = "image-ink";
  const cropEl = document.createElement("div");
  cropEl.className = "image-crop";
  cropEl.hidden = true;
  frame.append(img, cv, inkLayer, cropEl);

  const kept = ctx.state as { fit?: boolean; scale?: number; x?: number; y?: number } | undefined;
  let fit = kept ? kept.fit !== false : true,
    scale = kept?.scale ?? 1,
    x = kept?.x ?? 0,
    y = kept?.y ?? 0,
    failed = false,
    note = "", // the last save or its error, in the status line
    editing = false,
    ops: Op[] = [],
    tone: Tone = { ...NEUTRAL }, // brightness, contrast and saturation, set by the sliders
    crop: Rect | null = null; // the selection that a crop would take
  let drag: { sx: number; sy: number; ox: number; oy: number; ax: number; ay: number } | null = null;
  let colorS = 1; // the saturation the black-and-white toggle returns to
  let grayBtn: HTMLButtonElement | undefined; // made with the tools below; syncTone runs only after that
  let ink: "pen" | "marker" | null = null; // the drawing tool that is on
  let inkColor = "#f07178";
  let inkSize = 1; // thin, medium or thick, the same choice for both tools
  let stroke: Ink | null = null; // the stroke under the pointer, not yet a step
  let steps: HTMLCanvasElement | null = null; // the ops drawn once; a tone drag filters this base

  const src = () => ({ w: img.naturalWidth, h: img.naturalHeight }); // 0: not loaded, or an SVG without a size
  // The canvas budget the PDF page editor uses too: a phone photo must not hold several full-size canvases at once.
  const EDIT_PX = 5242880;
  let base: HTMLCanvasElement | null = null; // the scaled copy when the picture is larger than the budget
  const editBase = (): { src: HTMLCanvasElement | HTMLImageElement; size: { w: number; h: number } } => {
    const s = src();
    if (!s.w || !s.h || s.w * s.h <= EDIT_PX) {
      return { src: img, size: s };
    }
    if (!base) {
      const f = Math.sqrt(EDIT_PX / (s.w * s.h));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(s.w * f));
      c.height = Math.max(1, Math.round(s.h * f));
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      base = c;
    }
    return { src: base, size: { w: base.width, h: base.height } };
  };
  // The file's name without its extension, for the copy an edit saves; an address without one is "image".
  const stem = () => {
    const name = ctx.url.startsWith("data:")
      ? ""
      : decodeURIComponent(ctx.url.slice(ctx.url.lastIndexOf("/") + 1)).replace(/[?#].*$/, "");
    return name.replace(/\.[^.]+$/, "") || "image";
  };
  const size = () => {
    if (editing) {
      return { w: cv.width || 1, h: cv.height || 1 };
    }
    const s = src();
    return s.w && s.h ? s : { w: 300, h: 150 }; // like a browser for an SVG without a size
  };
  const fitScale = () => {
    const { w, h } = size();
    return Math.min(1, frame.clientWidth / w, frame.clientHeight / h) || 1;
  };

  const bar = document.createElement("div");
  bar.className = "image-bar";
  const tools = document.createElement("div");
  tools.className = "image-tools";
  // An icon button like the rest of the chrome; its glyph comes from the icon font or a CSS mask.
  const iconBtn = (title: string, fn: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ui-icon";
    b.title = title;
    b.setAttribute("aria-label", title);
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      fn();
      box.focus();
    });
    return b;
  };
  // A zoom button: a glyph alone, the number beside it says what it does.
  const zoomBtn = (title: string, glyph: string, fn: () => void) => {
    const b = iconBtn(title, fn);
    b.dataset.glyph = glyph;
    return b;
  };
  // A tool is an icon button like the rest of the chrome: a glyph alone, its word in the title and the label.
  const tool = (title: string, glyph: string, fn: () => void) => {
    const b = zoomBtn(title, glyph, fn);
    b.classList.add("image-tool");
    return b;
  };
  // A tool drawn as an inline line icon: some shapes are too alike as a glyph at this size (the rotations), and the
  // back and forward arrows of undo and redo read clearer as plain arrows than as two small circles.
  const svgTool = (title: string, paths: string[], fn: () => void) => {
    const b = iconBtn(title, fn);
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
  // A drawing tool: an SVG mask instead of a glyph, so it needs no codepoint the symbol font may lack.
  const drawBtn = (title: string, kind: "pen" | "marker", iconClass: string) => {
    const b = iconBtn(title, () => setInk(ink === kind ? null : kind));
    b.classList.add("image-tool", iconClass);
    return b;
  };
  // A hairline between two groups of tools.
  const sep = () => {
    const s = document.createElement("span");
    s.className = "image-sep";
    return s;
  };

  // Keeps the picture centered when smaller than the pane, else clamps the pan so no empty space shows.
  const layout = () => {
    if (fit) {
      scale = fitScale();
    }
    const { w, h } = size();
    const sw = w * scale,
      sh = h * scale,
      bw = frame.clientWidth,
      bh = frame.clientHeight;
    x = sw <= bw ? (bw - sw) / 2 : Math.min(0, Math.max(bw - sw, x));
    y = sh <= bh ? (bh - sh) / 2 : Math.min(0, Math.max(bh - sh, y));
    const t = `translate(${x}px, ${y}px) scale(${scale})`;
    img.style.transform = t;
    cv.style.transform = t;
    cv.style.width = `${cv.width}px`;
    cv.style.height = `${cv.height}px`;
    inkLayer.style.transform = t;
    inkLayer.style.width = `${inkLayer.width}px`;
    inkLayer.style.height = `${inkLayer.height}px`;
    placeCrop();
    pct.textContent = `${Math.round(scale * 100)}%`;
    bar.hidden = failed;
    // Leaving edit drops the zoom back to fit, so an edited picture's scale is not the one a tab switch restores.
    if (!editing) {
      ctx.remember?.({ fit, scale, x, y });
    }
    ctx.onStatus();
  };
  const placeCrop = () => {
    cropEl.hidden = !crop;
    if (!crop) {
      return;
    }
    cropEl.style.left = `${x + crop.x * scale}px`;
    cropEl.style.top = `${y + crop.y * scale}px`;
    cropEl.style.width = `${crop.w * scale}px`;
    cropEl.style.height = `${crop.h * scale}px`;
  };
  // Zooms around a point of the pane, the pointer for the wheel.
  const zoomAt = (next: number, cx: number, cy: number) => {
    next = Math.min(MAX, Math.max(MIN, next));
    x = cx - ((cx - x) * next) / scale;
    y = cy - ((cy - y) * next) / scale;
    scale = next;
    fit = false;
    layout();
  };
  const zoom = (s: number) => zoomAt(s, frame.clientWidth / 2, frame.clientHeight / 2);

  // The pointer's place in the picture's own pixels.
  const point = (e: PointerEvent) => {
    const r = frame.getBoundingClientRect();
    return { x: (e.clientX - r.left - x) / scale, y: (e.clientY - r.top - y) / scale };
  };

  const render = () => {
    const { src: baseSrc, size } = editBase();
    if (!editing || !size.w) {
      return;
    }
    steps = drawOps(baseSrc, size, ops);
    crop = null;
    applyBtn.disabled = true;
    paint();
  };
  // A tone-only redraw: the steps' canvas is reused, so a slider drag filters the base instead of
  // drawing every step again per frame, and a marked crop stays.
  const paint = () => {
    if (!steps) {
      return;
    }
    const c = withTone(steps, tone);
    cv.width = c.width;
    cv.height = c.height;
    cv.getContext("2d")!.drawImage(c, 0, 0);
    // The tone copy lives for one frame; a slider drag makes one per frame.
    const w = c.width,
      h = c.height;
    c.width = c.height = 0;
    inkLayer.width = w;
    inkLayer.height = h;
    paintInk(); // committed strokes are on the canvas now; only the one under the pointer stays here
    layout();
  };
  // Draws only the stroke in progress. The committed ones are already part of the picture.
  function paintInk() {
    const g = inkLayer.getContext("2d")!;
    g.clearRect(0, 0, inkLayer.width, inkLayer.height);
    if (stroke) {
      strokeInk(g, stroke);
    }
  }
  const setEdit = (on: boolean) => {
    if (on && !src().w) {
      return;
    }
    editing = on;
    ops = [];
    past = [];
    future = [];
    resetTone();
    adjust.hidden = true;
    adjustBtn.classList.remove("on");
    img.hidden = on;
    cv.hidden = !on;
    saveBtn.hidden = !on;
    bar.classList.toggle("editing", on);
    box.dataset.editing = on ? "true" : "false";
    editBtn.dataset.glyph = on ? "\uf00d" : "\uf044"; // a close while editing: leaving drops the steps
    for (const a of ["title", "aria-label"]) {
      editBtn.setAttribute(a, on ? "Leave edit mode" : "Rotate, flip and crop");
    }
    if (on) {
      tools.scrollLeft = 0; // the first tools show again
      render(); // the zoom and pan the view had stay: the canvas holds the same picture at first
    } else {
      setInk(null);
      stroke = null;
      steps = null;
      paintInk();
      fit = true;
      layout();
    }
    syncTools();
  };
  const applyCrop = () => {
    if (!crop) {
      return;
    }
    snapshot();
    ops.push({ k: "crop", ...clampCrop(crop, dims(src(), ops)) });
    render();
  };
  const save = async () => {
    const { src: baseSrc, size } = editBase();
    if (!ctx.saveNew || !editing || !size.w) {
      return; // outside edit mode there is nothing to save; a copy of the original would only clutter the folder
    }
    saveBtn.disabled = true;
    try {
      const c = draw(baseSrc, size, ops, tone);
      let blob: Blob | null;
      try {
        // Encoded off the main thread, unlike toDataURL; the canvas goes as soon as it is encoded.
        blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
      } finally {
        c.width = c.height = 0;
      }
      // An over-large canvas gives no blob; saving that would write an empty file and still say "saved".
      if (!blob?.size) {
        throw new Error("the picture is too large for the canvas");
      }
      note = `saved ${await ctx.saveNew(`${stem()}-edited.png`, await base64Of(blob))}`;
    } catch (e) {
      note = `can't save: ${e instanceof Error ? e.message : e}`;
    }
    saveBtn.disabled = false;
    layout();
  };

  const outBtn = zoomBtn("Zoom out", "\uf010", () => zoom(scale / STEP));
  const pct = document.createElement("button");
  pct.type = "button";
  pct.className = "ui-icon image-scale";
  pct.title = "Actual size";
  pct.setAttribute("aria-label", "Actual size");
  pct.textContent = "100%";
  pct.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    zoom(1);
    box.focus();
  });
  const inBtn = zoomBtn("Zoom in", "\uf00e", () => zoom(scale * STEP));
  const fitBtn = zoomBtn("Fit the picture", "\uf0b2", () => {
    fit = true;
    layout();
  });
  const editBtn = tool("Rotate, flip and crop", "\uf044", () => setEdit(!editing));
  editBtn.classList.add("image-edit");
  // The tone panel opens under its own tool, inside the pane.
  function placePanel() {
    if (adjust.hidden) {
      return;
    }
    const r = box.getBoundingClientRect();
    const b = adjustBtn.getBoundingClientRect();
    const w = adjust.offsetWidth;
    const left = Math.max(8, Math.min(r.width - w - 8, b.left - r.left + b.width / 2 - w / 2));
    adjust.style.left = `${Math.round(left)}px`;
  }
  // A narrow window cuts the tool strip; a fade marks each side that still has more tools.
  function syncTools() {
    const left = tools.scrollLeft;
    tools.classList.toggle("back", left > 1);
    tools.classList.toggle("more", tools.scrollWidth - tools.clientWidth - left > 1);
  }
  const applyBtn = tool("Crop to the selection", "\uf125", applyCrop);
  applyBtn.disabled = true;
  // Every change is one step back: the steps and the tone together, so undo takes the last change of either kind.
  let past: { ops: Op[]; tone: Tone }[] = [];
  let future: { ops: Op[]; tone: Tone }[] = []; // what undo took back, for redo
  const now = () => ({ ops: [...ops], tone: { ...tone } });
  const snapshot = () => {
    past.push(now());
    future = []; // a fresh change drops the steps that undo had taken back
    if (past.length > 50) {
      past.shift();
    }
  };
  const edit = (op: Op) => () => {
    // "Twice the size" twice on a large photo would pass the canvas limit; the browser then draws nothing at all.
    if (op.k === "scale") {
      const s = size();
      if (s.w * op.f * (s.h * op.f) > EDIT_PX) {
        note = "can't enlarge: the picture would pass 5.2 megapixels";
        layout();
        return;
      }
    }
    snapshot();
    ops.push(op);
    render();
  };
  // A slider drag fires many input events; one frame is enough to show them, on the cached steps.
  let pending = 0;
  const soon = () => {
    if (pending) {
      return;
    }
    pending = requestAnimationFrame(() => {
      pending = 0;
      paint();
    });
  };

  // The tone panel: three sliders, opened from the adjust tool.
  const adjust = document.createElement("div");
  adjust.className = "image-adjust";
  adjust.hidden = true;
  const slider = (name: string, key: keyof Tone, min: number, max: number) => {
    const row = document.createElement("div");
    row.className = "image-adjust-row";
    const l = document.createElement("label");
    l.textContent = name;
    l.htmlFor = `image-adjust-${key}`;
    const input = document.createElement("input");
    input.type = "range";
    input.id = `image-adjust-${key}`;
    input.min = String(min);
    input.max = String(max);
    input.value = "100";
    const out = document.createElement("output");
    out.textContent = "100%";
    let touched = false; // one snapshot per drag, not one per pixel
    input.addEventListener("input", () => {
      if (!touched) {
        snapshot();
        touched = true;
      }
      tone[key] = Number(input.value) / 100;
      out.textContent = `${input.value}%`;
      soon();
    });
    input.addEventListener("change", () => {
      touched = false;
    });
    input.addEventListener("blur", () => {
      touched = false;
    });
    row.append(l, input, out);
    adjust.append(row);
    return { input, out };
  };
  const sliders = [slider("Brightness", "b", 50, 150), slider("Contrast", "c", 50, 150), slider("Saturation", "s", 0, 200)];
  // The sliders show the tone; they never own it.
  const syncTone = () => {
    const values = [tone.b, tone.c, tone.s];
    sliders.forEach((s, i) => {
      const v = Math.round(values[i] * 100);
      s.input.value = String(v);
      s.out.textContent = `${v}%`;
    });
    grayBtn?.classList.toggle("on", tone.s === 0); // the toggle shows when the picture is grey
  };
  const resetTone = () => {
    colorS = 1;
    tone = { ...NEUTRAL };
    syncTone();
  };
  const undo = () => {
    const p = past.pop();
    if (!p) {
      return;
    }
    future.push(now());
    ops = p.ops;
    tone = p.tone;
    syncTone();
    render();
  };
  // Redo puts back the step undo took, and keeps the way back for another undo.
  const redo = () => {
    const f = future.pop();
    if (!f) {
      return;
    }
    past.push(now());
    ops = f.ops;
    tone = f.tone;
    syncTone();
    render();
  };
  const adjustBtn = tool("Brightness, contrast and colour", "\uf1de", () => {
    adjust.hidden = !adjust.hidden;
    adjustBtn.classList.toggle("on", !adjust.hidden);
    placePanel();
  });
  grayBtn = tool("Black and white", "\uf042", () => {
    snapshot();
    if (tone.s === 0) {
      tone.s = colorS; // the colour the picture had before it went grey
    } else {
      colorS = tone.s;
      tone.s = 0;
    }
    syncTone();
    paint(); // only the tone changed; the steps' canvas stays
  });
  const penBtn = drawBtn("Pen", "pen", "image-pen");
  const markerBtn = drawBtn("Highlighter", "marker", "image-marker");
  // The drawing tools, the colour they paint in and the colour row that shows while one is on.
  function setInk(kind: "pen" | "marker" | null) {
    ink = kind;
    penBtn.classList.toggle("on", kind === "pen");
    markerBtn.classList.toggle("on", kind === "marker");
    frame.style.cursor = kind ? "crosshair" : "";
    swatches.hidden = kind === null;
    placeInkPanel();
    if (kind === null) {
      stroke = null;
      paintInk();
    }
  }
  const swatches = document.createElement("div");
  swatches.className = "image-ink-panel";
  swatches.hidden = true;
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
      box.focus();
    });
    colorBtns.push(swatch);
    swatches.append(swatch);
  }
  // Thin, medium and thick, shown as dots of that size so the choice needs no reading.
  swatches.append(sep());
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
      box.focus();
    });
    sizeBtns.push(b);
    swatches.append(b);
  });
  // The colours sit under the tool that is on, like the tone panel under adjust.
  function placeInkPanel() {
    if (swatches.hidden) {
      return;
    }
    const anchor = ink === "pen" ? penBtn : markerBtn;
    const r = box.getBoundingClientRect(),
      b = anchor.getBoundingClientRect();
    const w = swatches.offsetWidth;
    swatches.style.left = `${Math.round(Math.max(8, Math.min(r.width - w - 8, b.left - r.left + b.width / 2 - w / 2)))}px`;
  }
  // The panel keeps its keys: a slider takes the arrows, and Escape closes it.
  adjust.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      adjust.hidden = true;
      adjustBtn.classList.remove("on");
      box.focus();
    }
  });

  tools.append(
    sep(),
    svgTool("Rotate left", ["M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", "M3 3v5h5"], edit({ k: "rot", d: -1 })),
    svgTool("Rotate right", ["M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8", "M21 3v5h-5"], edit({ k: "rot", d: 1 })),
    sep(),
    tool("Flip horizontally", "\uf07e", edit({ k: "flip", h: true })),
    tool("Flip vertically", "\uf07d", edit({ k: "flip", h: false })),
    sep(),
    applyBtn,
    sep(),
    adjustBtn,
    grayBtn,
    sep(),
    penBtn,
    markerBtn,
    sep(),
    tool("Half the size", "\uf066", edit({ k: "scale", f: 0.5 })),
    tool("Twice the size", "\uf065", edit({ k: "scale", f: 2 })),
    sep(),
    svgTool("Undo the last step", ["M19 12H5", "m12 19-7-7 7-7"], undo),
    svgTool("Redo the step undo took back", ["M5 12h14", "m12 5 7 7-7 7"], redo),
    tool("Back to the original", "\uf12d", () => {
      snapshot();
      ops = [];
      resetTone();
      render();
    }),
  );
  const saveBtn = tool("Save a PNG copy next to the file", "\uf0c7", () => void save());
  saveBtn.classList.add("image-save");
  saveBtn.hidden = true; // the copy is of an edit, so the tool waits for edit mode like the PDF bar's
  const zoomGroup = document.createElement("div");
  zoomGroup.className = "image-zoom";
  zoomGroup.append(outBtn, pct, inBtn, fitBtn);
  // Edit at the left, then the tools while editing, then the zoom and save at the right. In a narrow window only the
  // tools scroll, so edit, zoom and save stay in view.
  const row = document.createElement("div");
  row.className = "image-row";
  row.append(editBtn, tools, zoomGroup);
  if (ctx.saveNew) {
    row.append(saveBtn);
  }
  bar.append(row);
  tools.addEventListener(
    "scroll",
    () => {
      placePanel();
      placeInkPanel();
      syncTools();
    },
    { passive: true },
  ); // the panels and the fades follow the tools
  // A mouse wheel over the cut strip scrolls it sideways, so every tool stays reachable.
  tools.addEventListener(
    "wheel",
    (e) => {
      if (tools.scrollWidth <= tools.clientWidth) {
        return;
      }
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!d) {
        return;
      }
      e.preventDefault();
      tools.scrollLeft += d;
    },
    { passive: false },
  );
  box.append(bar, frame, adjust, swatches);
  el.append(box);
  frame.addEventListener(
    "wheel",
    (e) => {
      if (failed || !src().w) {
        return;
      }
      e.preventDefault();
      const r = frame.getBoundingClientRect();
      // One event is one step at most: a trackpad fling reports deltas in the thousands and would jump to 1400 %.
      const step = Math.min(STEP, Math.max(1 / STEP, Math.exp(-e.deltaY * WHEEL)));
      zoomAt(scale * step, e.clientX - r.left, e.clientY - r.top); // a pinch arrives here too
    },
    { passive: false },
  );
  frame.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || failed || !src().w) {
      return;
    }
    box.focus();
    try {
      frame.setPointerCapture(e.pointerId); // on the frame, so its move and up still arrive outside it
    } catch {
      /* a synthetic pointer: no capture to take */
    }
    if (ink) {
      snapshot(); // the whole stroke is one step
      stroke = {
        pts: [point(e)],
        color: inkColor,
        width: INK_WIDTH[ink][inkSize], // in picture pixels, so the saved copy matches what is drawn
        alpha: ink === "pen" ? 1 : 0.35,
      };
      paintInk();
      return;
    }
    const p = point(e);
    drag = { sx: e.clientX, sy: e.clientY, ox: x, oy: y, ax: p.x, ay: p.y };
  });
  // Ends a drag wherever the pointer was released: a move without a pressed button must never keep panning or
  // growing a crop, or the image starts cropping itself the moment the pointer crosses it again.
  const endDrag = () => {
    if (stroke) {
      const s = stroke;
      stroke = null;
      ops.push({ k: "ink", ink: s });
      render();
      return;
    }
    if (!drag) {
      return;
    }
    drag = null;
    if (editing && crop && (crop.w < MIN_CROP || crop.h < MIN_CROP)) {
      crop = null; // a click, not a crop
      applyBtn.disabled = true;
      placeCrop();
    }
  };
  frame.addEventListener("pointermove", (e) => {
    if (stroke) {
      if (!e.buttons) {
        return endDrag();
      }
      stroke.pts.push(point(e));
      paintInk();
      return;
    }
    if (!drag) {
      return;
    }
    if (!e.buttons) {
      return endDrag(); // the up was lost outside frame or window
    }
    if (editing) {
      // In edit mode a drag marks the part to keep; the wheel and the keys still move and zoom.
      crop = clampCrop(rect(drag.ax, drag.ay, point(e).x, point(e).y), size());
      applyBtn.disabled = crop.w < MIN_CROP || crop.h < MIN_CROP;
      placeCrop();
      return;
    }
    x = drag.ox + (e.clientX - drag.sx);
    y = drag.oy + (e.clientY - drag.sy);
    layout();
  });
  frame.addEventListener("pointerup", endDrag);
  frame.addEventListener("pointercancel", endDrag);
  window.addEventListener("pointerup", endDrag);
  window.addEventListener("pointercancel", endDrag);
  frame.addEventListener("dblclick", () => {
    if (editing) {
      return;
    }
    if (fit) {
      zoom(1);
    } else {
      fit = true;
      layout();
    }
  });

  const keys: Record<string, () => void> = {
    "+": () => zoom(scale * STEP),
    "=": () => zoom(scale * STEP),
    "-": () => zoom(scale / STEP),
    "0": () => {
      fit = true;
      layout();
    },
    "1": () => zoom(1),
    h: () => {
      x += frame.clientWidth * PAN;
      layout();
    },
    l: () => {
      x -= frame.clientWidth * PAN;
      layout();
    },
    k: () => {
      y += frame.clientHeight * PAN;
      layout();
    },
    j: () => {
      y -= frame.clientHeight * PAN;
      layout();
    },
    e: () => setEdit(!editing),
    "[": () => {
      if (editing) {
        edit({ k: "rot", d: -1 })(); // through the snapshot, so u takes the turn back like the tool's
      }
    },
    "]": () => {
      if (editing) {
        edit({ k: "rot", d: 1 })();
      }
    },
    u: () => {
      if (editing) {
        undo();
      }
    },
    r: () => {
      if (editing) {
        redo();
      }
    },
    Enter: () => editing && applyCrop(),
    Escape: () => {
      if (!adjust.hidden) {
        adjust.hidden = true;
        adjustBtn.classList.remove("on");
      } else if (crop) {
        crop = null;
        applyBtn.disabled = true;
        layout();
      } else if (editing) {
        setEdit(false);
      }
    },
  };
  box.addEventListener("keydown", (e) => {
    if (e.target !== box) {
      return; // a focused tool keeps its own keys
    }
    const f = !e.ctrlKey && !e.metaKey && !e.altKey && keys[e.key];
    if (!f) {
      return;
    }
    e.preventDefault();
    f();
  });
  img.addEventListener("load", () => {
    failed = false;
    layout();
  });
  img.addEventListener("error", () => {
    failed = true;
    bar.hidden = true;
    ctx.onStatus();
  });
  const ro = new ResizeObserver(() => {
    layout();
    placePanel();
    placeInkPanel();
    syncTools();
  });
  ro.observe(frame);

  const loadSource = () => {
    note = "";
    ops = [];
    past = [];
    future = [];
    crop = null;
    steps = null;
    base = null;
    if (editing) {
      setEdit(false);
    }
    const live = ctx.getContent?.();
    if (live && (ctx.url.endsWith(".svg") || ctx.url.includes(".svg"))) {
      img.src = `data:image/svg+xml;utf8,${encodeURIComponent(live)}`;
    } else {
      img.src = `${ctx.url}${ctx.url.includes("?") ? "&" : "?"}t=${Date.now()}`;
    }
  };

  const initialLive = ctx.getContent?.();
  if (initialLive && (ctx.url.endsWith(".svg") || ctx.url.includes(".svg"))) {
    img.src = `data:image/svg+xml;utf8,${encodeURIComponent(initialLive)}`;
  } else {
    img.src = ctx.url;
  }

  return {
    focus: () => box.focus(),
    dispose: () => {
      ro.disconnect();
      window.removeEventListener("pointerup", endDrag);
      window.removeEventListener("pointercancel", endDrag);
      box.remove();
    },
    status: () => {
      if (failed) {
        return "can't show this image";
      }
      if (!src().w && !editing) {
        return "";
      }
      const { w, h } = size();
      const parts = [`${Math.round(scale * 100)}%${fit ? " fit" : ""}  ${w}×${h}`];
      if (editing) {
        parts.push("edit");
      }
      if (note) {
        parts.push(note);
      }
      return parts.join("  ");
    },
    reload: loadSource,
  };
}

registerViewer({ id: "image", exts: ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif"], mount: mountImage });
