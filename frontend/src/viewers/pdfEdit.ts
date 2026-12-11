// Saving an edited PDF page. The page is drawn as a picture (rotate, pen, highlighter) and written back with
// pdf-lib as one new page with that image; every other page stays untouched. Pure helpers, testable without a viewer.
export interface PageSize {
  w: number;
  h: number;
}

// The zoom factor one wheel event asks for. A mouse notch (±100) is about one 10 % step; a trackpad pinch sends many
// small deltas and must not race to the end, so the factor follows the delta and stays within one step per event.
export const WHEEL = 0.002;
export function wheelZoom(deltaY: number, max = 1.1): number {
  return Math.min(max, Math.max(1 / max, Math.exp(-deltaY * WHEEL)));
}

// Points to pixels for the edit canvas: sharp at 2×, but never past the normal viewer's canvas budget
// (its maxCanvasPixels), so an A0 page cannot ask for a 128 MB canvas.
export function editScale(w: number, h: number, want = 2, cap = 5242880): number {
  return Math.min(want, Math.sqrt(cap / (w * h)));
}

// Replaces page `index` (0-based) with the picture. The page keeps the size it had; an odd number of quarter turns
// already swapped the picture, so width and height swap with it. pdf-lib loads on the first save, never with a PDF.
export async function replacePage(
  bytes: ArrayBuffer | Uint8Array,
  index: number,
  png: Uint8Array,
  size: PageSize,
): Promise<Uint8Array> {
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const image = await pdf.embedPng(png);
  const page = pdf.insertPage(index + 1, [size.w, size.h]);
  page.drawImage(image, { x: 0, y: 0, width: size.w, height: size.h });
  pdf.removePage(index);
  return pdf.save();
}

export function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

// In chunks: String.fromCharCode(...bytes) over a whole PDF overflows the argument limit.
export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}
