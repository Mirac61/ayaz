import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { mountImage } from "./image";
import { viewerFor, type ViewContext } from "../core/viewers";
// The tool row takes its 44 px from the viewer and its buttons from ui.css, as in the app.
import "../theme/tokens.css";
import "../ui/ui.css";

const svg = (w: number, h: number) =>
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="red"/></svg>`,
  );

let el: HTMLElement;
afterEach(() => el?.remove());

function mount(url: string, extra: Partial<ViewContext> = {}) {
  el = document.createElement("div");
  // 344 = the tools' 44 px row and a 400×300 picture area, so "fit" is 50 % of 800×600.
  el.style.cssText = "position:relative;width:400px;height:344px";
  document.body.append(el);
  const h = mountImage(el, { url, onStatus: () => {}, ...extra });
  h.focus();
  return h;
}

// The frame holds the picture; the tool row sits above it.
const box = () => el.querySelector<HTMLElement>(".image-frame")!;
// The tools sit in their own row above the `.image-viewer` that holds the picture.
const btn = (title: string) => el.querySelector<HTMLButtonElement>(`button[aria-label="${title}"]`)!;
// A pane coordinate as a client one, for the synthetic events below.
const at = (dx: number, dy: number) => {
  const r = box().getBoundingClientRect();
  return { clientX: r.left + dx, clientY: r.top + dy };
};
const wheel = (deltaY: number, dx = 200, dy = 150) =>
  box().dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true, ...at(dx, dy) }));
const pointer = (type: string, dx: number, dy: number) =>
  box().dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, ...at(dx, dy) }));

test("viewerFor: images only", () => {
  for (const p of ["a.png", "b/c.JPG", "d.jpeg", "e.gif", "f.webp", "g.svg"]) {
    expect(viewerFor(p)?.id).toBe("image");
  }
  expect(viewerFor("a.go")).toBeUndefined();
});

test("fit, zoom, 100 %, pan, dispose", async () => {
  const h = mount(svg(800, 600));
  await vi.waitFor(() => expect(h.status()).toBe("50% fit  800×600"));
  await userEvent.keyboard("+");
  expect(h.status()).toBe("63%  800×600");
  await userEvent.keyboard("1");
  expect(h.status()).toBe("100%  800×600");
  const img = el.querySelector("img")!;
  const before = img.style.transform;
  await userEvent.keyboard("l");
  expect(img.style.transform).not.toBe(before);
  await userEvent.keyboard("0");
  expect(h.status()).toBe("50% fit  800×600");
  h.dispose();
  expect(el.children.length).toBe(0);
});

test("small images stay at 100 % and centered", async () => {
  const h = mount(svg(100, 50));
  await vi.waitFor(() => expect(h.status()).toBe("100% fit  100×50"));
  expect(el.querySelector("img")!.style.transform).toBe("translate(150px, 125px) scale(1)");
  await userEvent.keyboard("hjkl"); // nothing to pan
  expect(el.querySelector("img")!.style.transform).toBe("translate(150px, 125px) scale(1)");
});

test("the wheel zooms at the pointer, a double click goes to 100 % and back", async () => {
  const h = mount(svg(800, 600));
  await vi.waitFor(() => expect(h.status()).toBe("50% fit  800×600"));
  wheel(-100);
  expect(h.status()).toBe("61%  800×600");
  wheel(100);
  expect(h.status()).toBe("50%  800×600");
  await userEvent.keyboard("0"); // back to fit
  box().dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  expect(h.status()).toBe("100%  800×600");
  box().dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  expect(h.status()).toBe("50% fit  800×600");
});

test("the buttons zoom, fit and go to 100 %", async () => {
  const h = mount(svg(800, 600));
  await vi.waitFor(() => expect(h.status()).toBe("50% fit  800×600"));
  expect(btn("Actual size").textContent).toBe("50%"); // the label shows the zoom
  btn("Zoom in").click();
  expect(h.status()).toBe("63%  800×600");
  expect(btn("Actual size").textContent).toBe("63%");
  btn("Actual size").click();
  expect(h.status()).toBe("100%  800×600");
  btn("Fit the picture").click();
  expect(h.status()).toBe("50% fit  800×600");
});

test("a drag pans a zoomed picture", async () => {
  const h = mount(svg(1600, 1200));
  await vi.waitFor(() => expect(h.status()).toBe("25% fit  1600×1200"));
  btn("Actual size").click();
  const img = el.querySelector("img")!;
  const at0 = /translate\((-?\d+)px, (-?\d+)px\)/.exec(img.style.transform)!;
  pointer("pointerdown", 200, 150);
  pointer("pointermove", 150, 130);
  pointer("pointerup", 150, 130);
  const at1 = /translate\((-?\d+)px, (-?\d+)px\)/.exec(img.style.transform)!;
  expect(+at1[1] - +at0[1]).toBe(-50); // the pointer moved 50 px left
  expect(+at1[2] - +at0[2]).toBe(-20); // and 20 px up
});

test("edit: rotate, flip, undo and back", async () => {
  const h = mount(svg(800, 600), { saveNew: async () => "saved.png" });
  await vi.waitFor(() => expect(h.status()).toBe("50% fit  800×600"));
  btn("Rotate, flip and crop").click();
  expect(h.status()).toBe("50% fit  800×600  edit");
  expect(el.querySelector("img")!.hidden).toBe(true);
  expect(el.querySelector(".image-canvas")!.hasAttribute("hidden")).toBe(false);

  btn("Rotate right").click();
  expect(h.status()).toBe("38% fit  600×800  edit");
  btn("Rotate left").click();
  expect(h.status()).toBe("50% fit  800×600  edit");
  btn("Flip vertically").click();
  expect(h.status()).toBe("50% fit  800×600  edit");
  btn("Undo the last step").click();
  expect(h.status()).toBe("50% fit  800×600  edit");
  btn("Leave edit mode").click();
  expect(h.status()).toBe("50% fit  800×600");
  expect(el.querySelector("img")!.hidden).toBe(false);
});

test("the edit row turns, filters, resizes and undoes", async () => {
  const h = mount(svg(800, 600), { saveNew: async () => "x.png" });
  await vi.waitFor(() => expect(h.status()).toBe("50% fit  800×600"));
  btn("Rotate, flip and crop").click();
  const px = () => {
    const c = el.querySelector<HTMLCanvasElement>(".image-canvas")!;
    return [...c.getContext("2d")!.getImageData(2, 2, 1, 1).data];
  };

  btn("Rotate right").click();
  btn("Rotate right").click();
  expect(h.status()).toBe("50% fit  800×600  edit"); // two quarter turns keep the size
  expect(px().slice(0, 3)).toEqual([255, 0, 0]);

  btn("Black and white").click();
  const gray = px();
  expect(gray[0]).toBe(gray[1]);
  expect(gray[1]).toBe(gray[2]);

  // The tone panel: its brightness slider lifts the grey.
  btn("Brightness, contrast and colour").click();
  const bright = el.querySelector<HTMLInputElement>("#image-adjust-b")!;
  bright.value = "120";
  bright.dispatchEvent(new Event("input", { bubbles: true }));
  await vi.waitFor(() => expect(px()[0]).toBeGreaterThan(gray[0])); // the redraw waits for the next frame

  btn("Half the size").click();
  expect(h.status()).toBe("100% fit  400×300  edit"); // half of 800 × 600 in the 400 × 300 frame

  btn("Undo the last step").click();
  expect(h.status()).toBe("50% fit  800×600  edit");
  btn("Back to the original").click();
  expect(h.status()).toBe("50% fit  800×600  edit");
  expect(px().slice(0, 3)).toEqual([255, 0, 0]);
});

test("the tone panel opens, undo takes the tone back and its keys stay inside", async () => {
  const h = mount(svg(800, 600), { saveNew: async () => "x.png" });
  await vi.waitFor(() => expect(h.status()).toBe("50% fit  800×600"));
  btn("Rotate, flip and crop").click();
  const panel = el.querySelector<HTMLElement>(".image-adjust")!;
  const sat = el.querySelector<HTMLInputElement>("#image-adjust-s")!;
  const px = () => {
    const c = el.querySelector<HTMLCanvasElement>(".image-canvas")!;
    return [...c.getContext("2d")!.getImageData(2, 2, 1, 1).data];
  };
  expect(panel.hidden).toBe(true);
  btn("Brightness, contrast and colour").click();
  expect(panel.hidden).toBe(false);
  // The panel opens under its tool and stays inside the pane.
  const pane = el.getBoundingClientRect();
  const pop = panel.getBoundingClientRect();
  expect(pop.left).toBeGreaterThanOrEqual(pane.left + 7);
  expect(pop.right).toBeLessThanOrEqual(pane.right - 7);

  sat.value = "0";
  sat.dispatchEvent(new Event("input", { bubbles: true }));
  await vi.waitFor(() => expect(px()[0]).toBe(px()[1])); // grey
  btn("Undo the last step").click();
  expect(sat.value).toBe("100");
  expect(px().slice(0, 3)).toEqual([255, 0, 0]);

  // A key in the panel does not reach the viewer, and Escape closes the panel but keeps the mode.
  sat.focus();
  sat.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true }));
  expect(h.status()).toContain("edit");
  sat.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(panel.hidden).toBe(true);
  expect(h.status()).toContain("edit");

  // The u key takes the last change back, like the undo tool.
  sat.value = "0";
  sat.dispatchEvent(new Event("input", { bubbles: true }));
  await vi.waitFor(() => expect(px()[0]).toBe(px()[1]));
  await userEvent.keyboard("u");
  expect(sat.value).toBe("100");
});

test("the bar keeps edit at the left and the zoom at the right", async () => {
  const h = mount(svg(800, 600), { saveNew: async () => "x.png" });
  await vi.waitFor(() => expect(h.status()).toBe("50% fit  800×600"));
  const bar = el.querySelector<HTMLElement>(".image-bar")!.getBoundingClientRect();
  const edit = btn("Rotate, flip and crop").getBoundingClientRect();
  const zoom = btn("Zoom out").getBoundingClientRect();
  const save = btn("Save a PNG copy next to the file").getBoundingClientRect();
  expect(edit.left - bar.left).toBeLessThan(16);
  expect(bar.right - save.right).toBeLessThan(16);
  expect(edit.right).toBeLessThan(zoom.left);
  expect(zoom.right).toBeLessThan(save.left);
});

test("a narrow pane scrolls the tools and keeps save in view", async () => {
  el = document.createElement("div");
  el.style.cssText = "position:relative;width:260px;height:344px";
  document.body.append(el);
  const h = mountImage(el, { url: svg(800, 600), onStatus: () => {}, saveNew: async () => "x.png" });
  h.focus();
  await vi.waitFor(() => expect(h.status()).toContain("fit"));
  btn("Rotate, flip and crop").click();
  const tools = el.querySelector<HTMLElement>(".image-tools")!;
  expect(tools.scrollWidth).toBeGreaterThan(tools.clientWidth);
  expect(tools.classList.contains("more")).toBe(true); // a fade marks the cut edge
  expect(tools.classList.contains("back")).toBe(false);
  // The pane is too narrow for the zoom control; the wheel and the keys still zoom.
  expect(getComputedStyle(el.querySelector<HTMLElement>(".image-zoom")!).display).toBe("none");
  // The first tool sits at the left end of its strip.
  const rot = btn("Rotate left").getBoundingClientRect();
  const strip = tools.getBoundingClientRect();
  expect(rot.left).toBeGreaterThanOrEqual(strip.left - 1);
  expect(rot.left).toBeLessThan(strip.left + 24); // after the leading hairline, still at the start
  // Save stays at the right, outside the strip that scrolls.
  const bar = el.querySelector<HTMLElement>(".image-bar")!.getBoundingClientRect();
  const save = btn("Save a PNG copy next to the file").getBoundingClientRect();
  expect(save.right).toBeLessThanOrEqual(bar.right);
  expect(save.left).toBeGreaterThan(strip.right - 1);
  // A wheel over the strip scrolls it sideways.
  tools.dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(tools.scrollLeft).toBeGreaterThan(0));
  await vi.waitFor(() => expect(tools.classList.contains("back")).toBe(true));
  // Scrolled to the end: reset is in view, the right fade is gone.
  tools.scrollLeft = tools.scrollWidth;
  tools.dispatchEvent(new Event("scroll"));
  expect(tools.classList.contains("more")).toBe(false);
  expect(tools.classList.contains("back")).toBe(true);
  const reset = btn("Back to the original").getBoundingClientRect();
  expect(reset.right).toBeLessThanOrEqual(tools.getBoundingClientRect().right + 1);
  // The tone panel fits the narrow pane too.
  btn("Brightness, contrast and colour").click();
  const pane = el.getBoundingClientRect();
  const panel = el.querySelector<HTMLElement>(".image-adjust")!.getBoundingClientRect();
  expect(panel.left).toBeGreaterThanOrEqual(pane.left + 7);
  expect(panel.right).toBeLessThanOrEqual(pane.right - 7);
  // Even at 212 px the strip keeps room and save stays inside the bar.
  el.style.width = "212px";
  await vi.waitFor(() => expect(el.querySelector<HTMLElement>(".image-adjust")!.getBoundingClientRect().width).toBeLessThan(250));
  expect(tools.clientWidth).toBeGreaterThan(0);
  const tinyBar = el.querySelector<HTMLElement>(".image-bar")!.getBoundingClientRect();
  expect(btn("Save a PNG copy next to the file").getBoundingClientRect().right).toBeLessThanOrEqual(tinyBar.right);
  const tinyPanel = el.querySelector<HTMLElement>(".image-adjust")!.getBoundingClientRect();
  expect(tinyPanel.right).toBeLessThanOrEqual(el.getBoundingClientRect().right - 7);
});

test("a crop keeps the marked part and a save writes a PNG", async () => {
  const saved: { name: string; base64: string }[] = [];
  const h = mount(svg(800, 600), {
    saveNew: async (name, base64) => {
      saved.push({ name, base64 });
      return "pic-edited.png";
    },
  });
  await vi.waitFor(() => expect(h.status()).toBe("50% fit  800×600"));
  await userEvent.keyboard("e");
  expect(h.status()).toBe("50% fit  800×600  edit");
  expect(btn("Crop to the selection").disabled).toBe(true);

  pointer("pointerdown", 100, 100);
  pointer("pointermove", 200, 200);
  pointer("pointerup", 200, 200);
  expect(el.querySelector<HTMLElement>(".image-crop")!.hidden).toBe(false);
  expect(btn("Crop to the selection").disabled).toBe(false);
  // A focused tool keeps Enter; it must not apply the crop.
  btn("Undo the last step").focus();
  await userEvent.keyboard("{Enter}");
  expect(h.status()).toBe("50% fit  800×600  edit");
  expect(el.querySelector<HTMLElement>(".image-crop")!.hidden).toBe(false);
  btn("Crop to the selection").click();
  expect(h.status()).toBe("100% fit  200×200  edit"); // the drag's 100 px at the 50 % fit
  expect(el.querySelector(".image-crop")!.hasAttribute("hidden")).toBe(true);

  btn("Save a PNG copy next to the file").click();
  await vi.waitFor(() => expect(saved.length).toBe(1));
  expect(saved[0].name).toBe("image-edited.png"); // this picture has no file name to take
  expect(atob(saved[0].base64).slice(1, 4)).toBe("PNG");
  expect(h.status()).toContain("saved pic-edited.png");
});

test("live SVG update from getContent and reload", () => {
  el = document.createElement("div");
  el.style.cssText = "position:relative;width:400px;height:300px";
  document.body.append(el);
  let liveSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="blue"/></svg>`;
  const h = mountImage(el, {
    url: "/fs/ws/icon.svg",
    onStatus: () => {},
    getContent: () => liveSvg,
  });
  const img = el.querySelector("img")!;
  expect(img.src).toContain("data:image/svg+xml;utf8,");
  expect(img.src).toContain(encodeURIComponent(liveSvg));

  liveSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="150"><rect width="300" height="150" fill="green"/></svg>`;
  h.reload?.();
  expect(img.src).toContain(encodeURIComponent(liveSvg));
  h.dispose();
});

test("a broken image says so and hides the tools", async () => {
  const h = mount("data:image/png;base64,AAAA");
  await vi.waitFor(() => expect(h.status()).toBe("can't show this image"));
  expect(el.querySelector<HTMLElement>(".image-bar")!.hidden).toBe(true);
});
