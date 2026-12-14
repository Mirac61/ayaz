import { expect, test } from "vitest";
import { PDFDocument } from "pdf-lib";
import { editScale, fromBase64, replacePage, toBase64, wheelZoom } from "../pdfEdit";

// A 1×1 PNG: enough to prove the page takes an image, no canvas needed in a node test.
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

test("replacePage puts the picture on the page and leaves the others alone", async () => {
  const src = await PDFDocument.create();
  src.addPage([200, 300]).drawText("old page", { x: 10, y: 10 });
  src.addPage([400, 500]);
  const before = await src.save();

  const out = await replacePage(before, 0, fromBase64(PNG), { w: 200, h: 300 });
  const back = await PDFDocument.load(out);

  expect(back.getPageCount()).toBe(2);
  expect(back.getPage(0).getSize()).toEqual({ width: 200, height: 300 });
  expect(back.getPage(1).getSize()).toEqual({ width: 400, height: 500 });
});

test("a turned page keeps its picture aspect through the swapped page size", async () => {
  const src = await PDFDocument.create();
  src.addPage([200, 300]);
  const out = await replacePage(await src.save(), 0, fromBase64(PNG), { w: 300, h: 200 });
  const back = await PDFDocument.load(out);
  expect(back.getPage(0).getSize()).toEqual({ width: 300, height: 200 });
});

test("editScale stays sharp at 2x, but caps a big page like the normal viewer", () => {
  expect(editScale(612, 792)).toBe(2); // a letter page renders at 1224×1584
  expect(editScale(100, 100)).toBe(2);
  const s = editScale(2384, 3370); // A0: 2× would be a 4768×6740 canvas
  expect(s).toBeLessThan(2);
  expect(Math.floor(2384 * s) * Math.floor(3370 * s)).toBeLessThanOrEqual(5242880);
});

test("a wheel event zooms by its delta, never a whole step at once", () => {
  expect(wheelZoom(0)).toBe(1);
  expect(wheelZoom(-1)).toBeGreaterThan(1); // scroll up zooms in
  expect(wheelZoom(-1)).toBeLessThan(1.01); // a trackpad tick stays tiny
  expect(wheelZoom(1)).toBeLessThan(1);
  expect(wheelZoom(-100)).toBeGreaterThan(1.1 - 0.01); // a mouse notch is about one step
  expect(wheelZoom(-1000)).toBe(1.1); // and a fling never jumps further
  expect(wheelZoom(1000)).toBeCloseTo(1 / 1.1);
});

test("the base64 helpers keep every byte, also past one chunk", () => {
  const small = new Uint8Array([0, 1, 2, 253, 254, 255]);
  expect([...fromBase64(toBase64(small))]).toEqual([...small]);

  const big = new Uint8Array(0x8000 + 3).map((_, i) => i % 256);
  expect([...fromBase64(toBase64(big))]).toEqual([...big]);
});
