import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { mountPdf } from "./pdf";
import { fromBase64 } from "./pdfEdit";
import { viewerFor, type ViewContext, type ViewHandle } from "../core/viewers";
import { defaultKeymap, keyName, keysFor, Sequencer, viewerOwnsKey, withLeader } from "../core/keymap";
// The bar takes its 36 px from the viewer and its buttons from ui.css, as in the app.
import "../theme/tokens.css";
import "../ui/ui.css";

let el: HTMLElement;
let handle: ViewHandle | undefined;
let urls: string[] = [];
afterEach(() => {
  handle?.dispose();
  handle = undefined;
  el?.remove();
  urls.forEach((u) => URL.revokeObjectURL(u));
  urls = [];
});

// A real PDF of blank pages (optionally a line of text on top), as a blob URL pdf.js can load.
async function pdfUrl(pages: [number, number][], text = false): Promise<string> {
  const doc = await PDFDocument.create();
  for (const [w, h] of pages) {
    const p = doc.addPage([w, h]);
    if (text) {
      p.drawText("Page one", { x: 50, y: h - 52, size: 12 });
    }
  }
  const bytes = await doc.save();
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes).buffer as ArrayBuffer], { type: "application/pdf" }));
  urls.push(url);
  return url;
}

function mount(url: string, extra: Partial<ViewContext> = {}, w = 500, h = 400) {
  el = document.createElement("div");
  el.style.cssText = `position:relative;width:${w}px;height:${h}px`;
  document.body.append(el);
  handle = mountPdf(el, { url, onStatus: () => {}, ...extra });
  return handle;
}

const btn = (title: string) => el.querySelector<HTMLButtonElement>(`button[aria-label="${title}"]`)!;
const editCanvas = () => el.querySelector<HTMLCanvasElement>(".pdf-edit-canvas")!;
const px = (x: number, y: number) => [...editCanvas().getContext("2d")!.getImageData(x, y, 1, 1).data].slice(0, 3);
// A client point at a fraction of the canvas' displayed rect, for the synthetic pointer events.
const at = (fx: number, fy: number) => {
  const r = editCanvas().getBoundingClientRect();
  return { clientX: r.left + fx * r.width, clientY: r.top + fy * r.height };
};
const pointer = (type: string, fx: number, fy: number, buttons = type === "pointerup" ? 0 : 1) =>
  editCanvas().dispatchEvent(
    new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons, pointerId: 1, ...at(fx, fy) }),
  );
// A horizontal stroke across the lower half of the displayed page, away from the text on top.
const stroke = (fy: number) => {
  pointer("pointerdown", 0.25, fy);
  pointer("pointermove", 0.5, fy);
  pointer("pointerup", 0.5, fy);
};
const enterEdit = async (h: ViewHandle) => {
  btn("Edit this page").click();
  await vi.waitFor(() => expect(h.status()).toContain("editing"), { timeout: 10000 });
};
const INK = [240, 113, 120]; // #f07178, the pen's default colour
const WHITE = [255, 255, 255];

// The Workbench's global capture handler with the real default keymap: [ and ] are sequence prefixes ([d, ]q, …)
// and would be swallowed before the edit frame sees them, unless viewerOwnsKey lets them through.
function globalKeys() {
  const fired: string[] = [];
  const normal = keysFor(withLeader(defaultKeymap(false)), "other");
  const seq = new Sequencer((b) => fired.push(b.command));
  const onKey = (e: KeyboardEvent) => {
    const k = keyName(e);
    const t = e.target as Element | null;
    if (!k) {
      return;
    }
    if (viewerOwnsKey(t, k)) {
      seq.reset();
      return;
    }
    if (seq.feed(k, normal)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  window.addEventListener("keydown", onKey, true);
  return { fired, off: () => window.removeEventListener("keydown", onKey, true) };
}

test("viewerFor: PDFs only", () => {
  expect(viewerFor("a.pdf")?.id).toBe("pdf");
  expect(viewerFor("a.go")).toBeUndefined();
});

test("a narrow pane drops the zoom control, like the image bar", async () => {
  const h = mount(await pdfUrl([[612, 792]]), {}, 300, 400);
  await vi.waitFor(() => expect(h.status()).toContain("page 1/1"), { timeout: 10000 });
  const zoom = el.querySelector<HTMLElement>(".image-zoom")!;
  expect(getComputedStyle(zoom).display).toBe("none"); // the bar's container query sees the pane
  el.style.width = "500px";
  await vi.waitFor(() => expect(getComputedStyle(zoom).display).toBe("flex"));
});

test("the pen lands where the pointer is, also when max-height scales the page down", async () => {
  const h = mount(
    await pdfUrl(
      [
        [612, 792],
        [400, 500],
      ],
      true,
    ),
  );
  await vi.waitFor(() => expect(h.status()).toContain("page 1/2"), { timeout: 10000 });
  await enterEdit(h);
  const cv = editCanvas();
  expect([cv.width, cv.height]).toEqual([1224, 1584]); // the page at 2× its points
  const r = cv.getBoundingClientRect();
  expect(r.height).toBeLessThan(cv.height / 2); // the pane's max-height really scales the display down
  const all = cv.getContext("2d")!.getImageData(0, 0, cv.width, cv.height).data;
  let dark = 0;
  for (let i = 0; i < all.length; i += 4) {
    if (all[i] < 100) {
      dark++;
    }
  }
  expect(dark).toBeGreaterThan(100); // pdf.js drew the page's text

  btn("Pen").click();
  stroke(0.97); // a fraction of the displayed rect, not of the canvas' pixels
  expect(px(306, 1536)).toEqual(INK); // (0.25·1224, 0.97·1584): the click's page pixel
  expect(px(612, 1536)).toEqual(INK); // and the move's end, mapped the same way
});

test("u and r take a stroke back and return it, like the undo tool", async () => {
  const h = mount(await pdfUrl([[612, 792]]));
  await vi.waitFor(() => expect(h.status()).toContain("page 1/1"), { timeout: 10000 });
  await enterEdit(h);
  btn("Pen").click();
  stroke(0.97);
  expect(px(400, 1536)).toEqual(INK);
  const frame = el.querySelector<HTMLElement>(".pdf-edit")!;
  frame.dispatchEvent(new KeyboardEvent("keydown", { key: "u", bubbles: true }));
  expect(px(400, 1536)).toEqual(WHITE);
  frame.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true }));
  expect(px(400, 1536)).toEqual(INK);
  btn("Undo the last step").click();
  expect(px(400, 1536)).toEqual(WHITE);
});

test("the highlighter lays a wide, translucent stroke", async () => {
  const h = mount(await pdfUrl([[612, 792]]));
  await vi.waitFor(() => expect(h.status()).toContain("page 1/1"), { timeout: 10000 });
  await enterEdit(h);
  btn("Highlighter").click();
  stroke(0.9); // y ≈ 1426 in page pixels
  const onLine = px(400, 1426);
  expect(onLine).not.toEqual(WHITE);
  expect(onLine).not.toEqual(INK); // 35 % over white: a blend, not the solid colour
  expect(px(400, 1441)).not.toEqual(WHITE); // still covered 15 px below the centre
});

test("[ and ] turn the page past the global handler, through undo; Escape leaves", async () => {
  const g = globalKeys();
  try {
    const h = mount(
      await pdfUrl([
        [612, 792],
        [400, 500],
      ]),
    );
    await vi.waitFor(() => expect(h.status()).toContain("page 1/2"), { timeout: 10000 });
    await enterEdit(h);
    const dims = () => [editCanvas().width, editCanvas().height];
    expect(dims()).toEqual([1224, 1584]);
    btn("Rotate the page right").click();
    expect(dims()).toEqual([1584, 1224]);
    btn("Undo the last step").click();
    expect(dims()).toEqual([1224, 1584]);

    await userEvent.keyboard("]");
    expect(dims()).toEqual([1584, 1224]);
    await userEvent.keyboard("u");
    expect(dims()).toEqual([1224, 1584]);
    await userEvent.keyboard("r");
    expect(dims()).toEqual([1584, 1224]);
    await userEvent.keyboard("[["); // "[[" types a literal [
    expect(dims()).toEqual([1224, 1584]);
    expect(g.fired).toEqual([]); // no sequence command ran on the way

    await userEvent.keyboard("{Escape}");
    expect(h.status()).not.toContain("editing");
    expect(el.querySelector<HTMLElement>(".pdf-edit")!.hidden).toBe(true);
  } finally {
    g.off();
  }
});

test("savePdf writes a copy: the edited page as a picture, the other untouched", async () => {
  const saved: { name: string; base64: string }[] = [];
  const h = mount(
    await pdfUrl(
      [
        [612, 792],
        [400, 500],
      ],
      true,
    ),
    {
      saveNew: async (name, base64) => {
        saved.push({ name, base64 });
        return `/ws/${name}`;
      },
    },
  );
  await vi.waitFor(() => expect(h.status()).toContain("page 1/2"), { timeout: 10000 });
  btn("Save a PDF copy next to the file").click(); // outside edit mode there is nothing to save
  expect(saved).toEqual([]);

  await enterEdit(h);
  btn("Rotate the page right").click();
  btn("Pen").click();
  stroke(0.97);
  btn("Save a PDF copy next to the file").click();
  await vi.waitFor(() => expect(saved.length).toBe(1), { timeout: 10000 });
  expect(saved[0].name.endsWith("-edited.pdf")).toBe(true);

  const back = await PDFDocument.load(fromBase64(saved[0].base64));
  expect(back.getPageCount()).toBe(2);
  expect(back.getPage(0).getSize()).toEqual({ width: 792, height: 612 }); // one quarter turn swaps the page
  expect(back.getPage(1).getSize()).toEqual({ width: 400, height: 500 }); // copied untouched
  expect(back.getPage(0).node.Resources()?.lookup(PDFName.of("XObject"))).toBeInstanceOf(PDFDict); // the picture
  expect(h.status()).toContain("saved");
});

test("a big page edits within the normal viewer's canvas budget", async () => {
  const h = mount(await pdfUrl([[2384, 3370]])); // A0: 2× would be a 4768×6740 canvas
  await vi.waitFor(() => expect(h.status()).toContain("page 1/1"), { timeout: 10000 });
  await enterEdit(h);
  const cv = editCanvas();
  expect(cv.width * cv.height).toBeLessThanOrEqual(5242880);
  expect(cv.width).toBeGreaterThan(1500); // capped, not thumbnailed
});
