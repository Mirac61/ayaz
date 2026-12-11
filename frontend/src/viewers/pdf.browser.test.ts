import { afterEach, expect, test, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import { mountPdf } from "./pdf";
import { viewerFor, type ViewContext, type ViewHandle } from "../core/viewers";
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
