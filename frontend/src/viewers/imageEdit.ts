// Edits of the image viewer as a list of steps: rotate by 90°, flip across or down, crop and a resize. The steps are
// kept whole, so undo is popping one, and they are drawn onto a canvas only when the picture changes or is saved.
// Brightness, contrast and saturation are not steps: they are a tone the caller sets with sliders and passes to draw.
// A freehand stroke for the pen and the highlighter, in the pixels of the picture at the moment it is drawn.
export interface Ink {
  pts: { x: number; y: number }[];
  color: string;
  width: number;
  alpha: number;
}

export type Op =
  | { k: "rot"; d: 1 | -1 | 2 } // clockwise, counter-clockwise or half a turn
  | { k: "flip"; h: boolean } // across (left and right) or down (top and bottom)
  | { k: "crop"; x: number; y: number; w: number; h: number } // in the pixels of the picture before it
  | { k: "scale"; f: number } // a resize, e.g. 0.5 for half
  | { k: "ink"; ink: Ink }; // a pen or highlighter stroke

export interface Size {
  w: number;
  h: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Tone {
  b: number; // brightness, 1 leaves it alone
  c: number; // contrast, 1 leaves it alone
  s: number; // saturation, 1 leaves it alone, 0 is black and white
}

export const NEUTRAL: Tone = { b: 1, c: 1, s: 1 };

// Stroke thickness in picture pixels: thin, medium and thick, for the pen and for the highlighter.
export const INK_WIDTH = { pen: [2, 4, 8], marker: [10, 18, 28] } as const;

export const MIN_CROP = 4; // pixels; a smaller drag is a click

// The rect between two drag points, in whole pixels, in any direction.
export function rect(ax: number, ay: number, bx: number, by: number): Rect {
  const x = Math.round(Math.min(ax, bx)),
    y = Math.round(Math.min(ay, by));
  return { x, y, w: Math.round(Math.max(ax, bx)) - x, h: Math.round(Math.max(ay, by)) - y };
}

// The rect inside a size, with at least one pixel each way.
export function clampCrop(r: Rect, size: Size): Rect {
  const x = Math.max(0, Math.min(size.w - 1, Math.round(r.x))),
    y = Math.max(0, Math.min(size.h - 1, Math.round(r.y)));
  return {
    x,
    y,
    w: Math.max(1, Math.min(Math.round(r.w), size.w - x)),
    h: Math.max(1, Math.min(Math.round(r.h), size.h - y)),
  };
}

// The picture's size after the steps.
export function dims(size: Size, ops: Op[]): Size {
  let w = size.w,
    h = size.h;
  for (const op of ops) {
    if (op.k === "rot") {
      if (op.d !== 2) {
        [w, h] = [h, w];
      }
    } else if (op.k === "crop") {
      const r = clampCrop(op, { w, h });
      w = r.w;
      h = r.h;
    } else if (op.k === "scale") {
      w = Math.max(1, Math.round(w * op.f));
      h = Math.max(1, Math.round(h * op.f));
    }
  }
  return { w, h };
}

// Brightness, contrast and saturation in one pass over the pixels: a canvas context's filter is missing in some
// WebViews, and this way every viewer that draws a canvas gets the same result.
function tonePass(ctx: CanvasRenderingContext2D, w: number, h: number, tone: Tone) {
  const img = ctx.getImageData(0, 0, w, h),
    d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = (d[i] * tone.b - 128) * tone.c + 128,
      g = (d[i + 1] * tone.b - 128) * tone.c + 128,
      bl = (d[i + 2] * tone.b - 128) * tone.c + 128;
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * bl; // the luminance keeps grey scale free of a colour cast
    d[i] = clamp8(l + (r - l) * tone.s);
    d[i + 1] = clamp8(l + (g - l) * tone.s);
    d[i + 2] = clamp8(l + (bl - l) * tone.s);
  }
  ctx.putImageData(img, 0, 0);
}

const clamp8 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

// Draws one stroke onto a canvas, in the canvas' own pixels. A single point becomes a dot.
export function strokeInk(ctx: CanvasRenderingContext2D, ink: Ink): void {
  if (!ink.pts.length) {
    return;
  }
  ctx.save();
  ctx.globalAlpha = ink.alpha;
  ctx.strokeStyle = ink.color;
  ctx.fillStyle = ink.color;
  ctx.lineWidth = ink.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const [first, ...rest] = ink.pts;
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  if (rest.length) {
    for (const p of rest) {
      ctx.lineTo(p.x, p.y);
    }
  } else {
    ctx.lineTo(first.x + 0.01, first.y); // a click leaves a dot
  }
  ctx.stroke();
  ctx.restore();
}

// The steps drawn onto copies of src, without the tone: the base a slider drag filters again and again.
export function drawOps(src: HTMLCanvasElement | HTMLImageElement, size: Size, ops: Op[]): HTMLCanvasElement {
  let cur = document.createElement("canvas");
  cur.width = size.w;
  cur.height = size.h;
  cur.getContext("2d")!.drawImage(src, 0, 0);
  for (const op of ops) {
    if (op.k === "ink") {
      strokeInk(cur.getContext("2d")!, op.ink); // the stroke joins the picture, so later steps carry it along
      continue;
    }
    const next = document.createElement("canvas");
    const ctx = next.getContext("2d")!;
    if (op.k === "rot") {
      next.width = op.d === 2 ? cur.width : cur.height;
      next.height = op.d === 2 ? cur.height : cur.width;
      if (op.d === 1) {
        ctx.translate(next.width, 0);
        ctx.rotate(Math.PI / 2);
      } else if (op.d === -1) {
        ctx.translate(0, next.height);
        ctx.rotate(-Math.PI / 2);
      } else {
        ctx.translate(next.width, next.height);
        ctx.rotate(Math.PI);
      }
      ctx.drawImage(cur, 0, 0);
    } else if (op.k === "crop") {
      const r = clampCrop(op, { w: cur.width, h: cur.height });
      next.width = r.w;
      next.height = r.h;
      ctx.drawImage(cur, -r.x, -r.y);
    } else if (op.k === "scale") {
      next.width = Math.max(1, Math.round(cur.width * op.f));
      next.height = Math.max(1, Math.round(cur.height * op.f));
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(cur, 0, 0, next.width, next.height);
    } else {
      next.width = cur.width;
      next.height = cur.height;
      if (op.h) {
        ctx.translate(next.width, 0);
        ctx.scale(-1, 1);
      } else {
        ctx.translate(0, next.height);
        ctx.scale(1, -1);
      }
      ctx.drawImage(cur, 0, 0);
    }
    // The canvas of the step before is of no use now; its pixel memory goes at once, not when the GC finds it.
    cur.width = cur.height = 0;
    cur = next;
  }
  return cur;
}

// The tone on a copy of the base, so the base stays as it was for the next slider step.
export function withTone(base: HTMLCanvasElement, tone: Tone): HTMLCanvasElement {
  const cur = document.createElement("canvas");
  cur.width = base.width;
  cur.height = base.height;
  const ctx = cur.getContext("2d")!;
  ctx.drawImage(base, 0, 0);
  if (tone.b !== 1 || tone.c !== 1 || tone.s !== 1) {
    tonePass(ctx, cur.width, cur.height, tone);
  }
  return cur;
}

// A blob as base64 text, the way the backend takes a picture to save.
export function base64Of(blob: Blob): Promise<string> {
  return new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1] ?? "");
    r.onerror = () => fail(r.error ?? new Error("could not read the picture"));
    r.readAsDataURL(blob);
  });
}

// The steps drawn onto copies of src, then the tone; the last canvas holds the result.
export function draw(src: HTMLCanvasElement | HTMLImageElement, size: Size, ops: Op[], tone: Tone = NEUTRAL): HTMLCanvasElement {
  return withTone(drawOps(src, size, ops), tone);
}
