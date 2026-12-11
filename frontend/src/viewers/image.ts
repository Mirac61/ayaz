// Image viewer: fit or 100 %, zoom with + - 0 1, the wheel or the buttons, pan with h j k l or a drag, and a double
// click for 100 %. GIFs animate and SVGs stay inert, both through <img>. Edit mode shows a canvas with the steps of
// imageEdit.ts and saves a PNG copy next to the file.
import { registerViewer, type ViewContext, type ViewHandle } from "../core/viewers";
import { clampCrop, dims, draw, MIN_CROP, NEUTRAL, rect, type Op, type Rect, type Tone } from "./imageEdit";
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
  const cropEl = document.createElement("div");
  cropEl.className = "image-crop";
  cropEl.hidden = true;
  frame.append(img, cv, cropEl);

  let fit = true,
    scale = 1,
    x = 0,
    y = 0,
    failed = false,
    note = "", // the last save or its error, in the status line
    editing = false,
    ops: Op[] = [],
    tone: Tone = { ...NEUTRAL }, // brightness, contrast and saturation, set by the sliders
    crop: Rect | null = null; // the selection that a crop would take
  let drag: { sx: number; sy: number; ox: number; oy: number; ax: number; ay: number } | null = null;

  const src = () => ({ w: img.naturalWidth, h: img.naturalHeight }); // 0: not loaded, or an SVG without a size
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
  // A zoom button: a glyph alone, the number beside it says what it does.
  const zoomBtn = (title: string, glyph: string, fn: () => void) => {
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
      box.focus();
    });
    return b;
  };
  // A tool: its glyph and its word in one button, the word under the glyph, so the two never look apart.
  const tool = (title: string, glyph: string, word: string, fn: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "image-tool";
    b.title = title;
    b.setAttribute("aria-label", title);
    const g = document.createElement("span");
    g.className = "image-glyph";
    g.textContent = glyph;
    const t = document.createElement("span");
    t.className = "image-word";
    t.textContent = word;
    b.append(g, t);
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      fn();
      box.focus();
    });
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
    placeCrop();
    pct.textContent = `${Math.round(scale * 100)}%`;
    bar.hidden = failed;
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
    const s = src();
    if (!editing || !s.w) {
      return;
    }
    const c = draw(img, s, ops, tone);
    cv.width = c.width;
    cv.height = c.height;
    cv.getContext("2d")!.drawImage(c, 0, 0);
    crop = null;
    applyBtn.disabled = true;
    layout();
  };
  const setEdit = (on: boolean) => {
    if (on && !src().w) {
      return;
    }
    editing = on;
    ops = [];
    past = [];
    resetTone();
    adjust.hidden = true;
    adjustBtn.classList.remove("on");
    img.hidden = on;
    cv.hidden = !on;
    bar.classList.toggle("editing", on);
    editWord.textContent = on ? "done" : "edit";
    editBtn.querySelector<HTMLElement>(".image-glyph")!.textContent = on ? "\uf00c" : "\uf044"; // a check while editing
    for (const a of ["title", "aria-label"]) {
      editBtn.setAttribute(a, on ? "Leave edit mode" : "Rotate, flip and crop");
    }
    if (on) {
      tools.scrollLeft = 0; // the first tools show again
      render();
    } else {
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
    const s = src();
    if (!ctx.saveNew || !s.w) {
      return;
    }
    saveBtn.disabled = true;
    try {
      const c = draw(img, s, ops, tone);
      const base64 = c.toDataURL("image/png").split(",")[1];
      note = `saved ${await ctx.saveNew(`${stem()}-edited.png`, base64)}`;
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
  const editBtn = tool("Rotate, flip and crop", "\uf044", "edit", () => setEdit(!editing));
  editBtn.classList.add("image-edit");
  const editWord = editBtn.querySelector<HTMLElement>(".image-word")!;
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
  const applyBtn = tool("Crop to the selection", "\uf125", "crop", applyCrop);
  applyBtn.disabled = true;
  // Every change is one step back: the steps and the tone together, so undo takes the last change of either kind.
  let past: { ops: Op[]; tone: Tone }[] = [];
  const snapshot = () => {
    past.push({ ops: [...ops], tone: { ...tone } });
    if (past.length > 50) {
      past.shift();
    }
  };
  const edit = (op: Op) => () => {
    snapshot();
    ops.push(op);
    render();
  };
  // A slider drag fires many input events; one frame is enough to show them.
  let pending = 0;
  const soon = () => {
    if (pending) {
      return;
    }
    pending = requestAnimationFrame(() => {
      pending = 0;
      render();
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
  };
  const resetTone = () => {
    tone = { ...NEUTRAL };
    syncTone();
  };
  const undo = () => {
    const p = past.pop();
    if (!p) {
      return;
    }
    ops = p.ops;
    tone = p.tone;
    syncTone();
    render();
  };
  const adjustBtn = tool("Brightness, contrast and colour", "\uf1de", "adjust", () => {
    adjust.hidden = !adjust.hidden;
    adjustBtn.classList.toggle("on", !adjust.hidden);
    placePanel();
  });
  const grayBtn = tool("Black and white", "\uf042", "gray", () => {
    snapshot();
    tone.s = 0;
    syncTone();
    render();
  });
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
    tool("Rotate left", "\uf2ea", "−90°", edit({ k: "rot", d: -1 })),
    tool("Rotate right", "\uf2e9", "+90°", edit({ k: "rot", d: 1 })),
    sep(),
    tool("Flip horizontally", "\uf07e", "flip h", edit({ k: "flip", h: true })),
    tool("Flip vertically", "\uf07d", "flip v", edit({ k: "flip", h: false })),
    sep(),
    applyBtn,
    sep(),
    adjustBtn,
    grayBtn,
    sep(),
    tool("Half the size", "\uf066", "half", edit({ k: "scale", f: 0.5 })),
    tool("Twice the size", "\uf065", "double", edit({ k: "scale", f: 2 })),
    sep(),
    tool("Undo the last step", "\uf0e2", "undo", undo),
    tool("Back to the original", "\uf12d", "reset", () => {
      snapshot();
      ops = [];
      resetTone();
      render();
    }),
  );
  const saveBtn = tool("Save a PNG copy next to the file", "\uf0c7", "save", () => void save());
  saveBtn.classList.add("image-save");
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
      syncTools();
    },
    { passive: true },
  ); // the panel and the fades follow the tools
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
  box.append(bar, frame, adjust);
  el.append(box);
  frame.addEventListener(
    "wheel",
    (e) => {
      if (failed || !src().w) {
        return;
      }
      e.preventDefault();
      const r = frame.getBoundingClientRect();
      zoomAt(scale * Math.exp(-e.deltaY * WHEEL), e.clientX - r.left, e.clientY - r.top); // a pinch arrives here too
    },
    { passive: false },
  );
  frame.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || failed || !src().w) {
      return;
    }
    box.focus();
    try {
      box.setPointerCapture(e.pointerId);
    } catch {
      /* a synthetic pointer: no capture to take */
    }
    const p = point(e);
    drag = { sx: e.clientX, sy: e.clientY, ox: x, oy: y, ax: p.x, ay: p.y };
  });
  frame.addEventListener("pointermove", (e) => {
    if (!drag) {
      return;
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
  frame.addEventListener("pointerup", () => {
    if (!drag) {
      return;
    }
    drag = null;
    if (editing && crop && (crop.w < MIN_CROP || crop.h < MIN_CROP)) {
      crop = null; // a click, not a crop
      applyBtn.disabled = true;
      placeCrop();
    }
  });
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
        ops.push({ k: "rot", d: -1 });
        render();
      }
    },
    "]": () => {
      if (editing) {
        ops.push({ k: "rot", d: 1 });
        render();
      }
    },
    u: () => {
      if (editing) {
        undo();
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
    syncTools();
  });
  ro.observe(frame);

  const loadSource = () => {
    note = "";
    ops = [];
    crop = null;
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
