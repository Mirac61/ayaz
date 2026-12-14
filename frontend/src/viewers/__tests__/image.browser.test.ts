import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { mountImage } from "../image";
import { viewerFor, type ViewContext } from "../../core/viewers";
import { defaultKeymap, keyName, keysFor, Sequencer, viewerOwnsKey, withLeader } from "../../core/keymap";
import { base64Of, draw, drawOps, withTone, type Op } from "../imageEdit";
// The tool row takes its 36 px from the viewer and its buttons from ui.css, as in the app.
import "../../theme/tokens.css";
import "../../ui/ui.css";

const svg = (w: number, h: number) =>
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="red"/></svg>`,
  );

let el: HTMLElement;
afterEach(() => el?.remove());

function mount(url: string, extra: Partial<ViewContext> = {}) {
  el = document.createElement("div");
  // 336 = the bar's 36 px and a 400×300 picture area, so "fit" is 50 % of 800×600.
  el.style.cssText = "position:relative;width:400px;height:336px";
  document.body.append(el);
  const h = mountImage(el, { url, onStatus: () => {}, ...extra });
  h.focus();
  return h;
}

// The frame holds the picture; the tool bar sits above it.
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
const pointer = (type: string, dx: number, dy: number, buttons = type === "pointerup" ? 0 : 1) =>
  box().dispatchEvent(
    new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons, pointerId: 1, ...at(dx, dy) }),
  );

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

test("one wheel event zooms one step at most, whatever the device sends", async () => {
  const h = mount(svg(800, 600));
  await vi.waitFor(() => expect(h.status()).toBe("50% fit  800×600"));

  wheel(-5000); // a trackpad fling reports huge deltas
  expect(h.status()).toBe("63%  800×600");
  wheel(5000);
  expect(h.status()).toBe("50%  800×600");
});

test("edit mode keeps the zoom and pan the view had", async () => {
  const h = mount(svg(800, 600));
  await vi.waitFor(() => expect(h.status()).toBe("50% fit  800×600"));
  await userEvent.keyboard("+");
  expect(h.status()).toBe("63%  800×600");
  await userEvent.keyboard("l"); // pan while zoomed in
  const panned = el.querySelector("img")!.style.transform;

  btn("Rotate, flip and crop").click();
  expect(h.status()).toBe("63%  800×600  edit"); // scrolled in, still scrolled in
  expect(el.querySelector("canvas")!.style.transform).toBe(panned);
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

// Four quadrants: red and green on top, blue and yellow below. Any turn or flip has its own answer.
const quad = () =>
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80">` +
      `<rect width="40" height="40" fill="#ff0000"/>` +
      `<rect x="40" width="40" height="40" fill="#00ff00"/>` +
      `<rect y="40" width="40" height="40" fill="#0000ff"/>` +
      `<rect x="40" y="40" width="40" height="40" fill="#ffff00"/>` +
      `</svg>`,
  );
const RED = "255,0,0",
  GREEN = "0,255,0",
  BLUE = "0,0,255",
  YELLOW = "255,255,0";

test("every edit tool changes the picture the way its icon says", async () => {
  const h = mount(quad());
  await vi.waitFor(() => expect(h.status()).toBe("100% fit  80×80"));
  btn("Rotate, flip and crop").click();

  const canvas = () => el.querySelector<HTMLCanvasElement>(".image-canvas")!;
  const color = (x: number, y: number) => [...canvas().getContext("2d")!.getImageData(x, y, 1, 1).data].slice(0, 3).join(",");
  // The four quadrants, in reading order: top left, top right, bottom left, bottom right.
  const corners = () => [color(10, 10), color(70, 10), color(10, 70), color(70, 70)];

  expect(corners()).toEqual([RED, GREEN, BLUE, YELLOW]);

  btn("Flip horizontally").click();
  expect(corners()).toEqual([GREEN, RED, YELLOW, BLUE]);
  btn("Undo the last step").click();

  btn("Flip vertically").click();
  expect(corners()).toEqual([BLUE, YELLOW, RED, GREEN]);
  btn("Undo the last step").click();

  btn("Rotate right").click();
  expect(corners()).toEqual([BLUE, RED, YELLOW, GREEN]);
  btn("Undo the last step").click();

  btn("Rotate left").click();
  expect(corners()).toEqual([GREEN, YELLOW, RED, BLUE]);
  btn("Undo the last step").click();

  btn("Half the size").click();
  expect(h.status()).toContain("40×40");
  expect(color(5, 5)).toBe(RED);
  expect(color(35, 5)).toBe(GREEN);
  btn("Undo the last step").click();

  btn("Twice the size").click();
  expect(h.status()).toContain("160×160");
  expect(color(20, 20)).toBe(RED);
  expect(color(140, 20)).toBe(GREEN);
  btn("Undo the last step").click();

  btn("Back to the original").click();
  expect(corners()).toEqual([RED, GREEN, BLUE, YELLOW]);
});

test("redo puts back the step undo took, and a fresh step drops it", async () => {
  const h = mount(svg(80, 80));
  await vi.waitFor(() => expect(h.status()).toBe("100% fit  80×80"));
  btn("Rotate, flip and crop").click();

  btn("Half the size").click();
  expect(h.status()).toContain("40×40");
  btn("Undo the last step").click();
  expect(h.status()).toContain("80×80");

  btn("Redo the step undo took back").click();
  expect(h.status()).toContain("40×40"); // the resize is back, pixels and all

  // The key does the same, and the button never falls back to a lookalike glyph.
  btn("Undo the last step").click();
  const box = el.querySelector<HTMLElement>(".image-viewer")!;
  box.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true }));
  expect(h.status()).toContain("40×40");

  // A new step after undo throws the redo path away: no surprise jump back to an older state.
  btn("Undo the last step").click();
  btn("Rotate right").click();
  btn("Redo the step undo took back").click();
  expect(h.status()).toContain("80×80"); // the turn stayed; a discarded resize would show 40×40
});

test("a large picture edits within the canvas budget and refuses to grow past it", async () => {
  const h = mount(svg(3000, 3000));
  await vi.waitFor(() => expect(h.status()).toContain("3000×3000"));
  btn("Rotate, flip and crop").click();

  // The editor draws on a copy inside the same 5.2 Mpx budget as the PDF page editor, not on five full-size canvases.
  await vi.waitFor(() => expect(h.status()).toContain("2290×2290"));
  btn("Twice the size").click();
  await vi.waitFor(() => expect(h.status()).toContain("can't enlarge"));
  expect(h.status()).toContain("2290×2290"); // refused, not a blank canvas
});

test("the bracket keys turn through undo, like the rotate tools", async () => {
  const h = mount(svg(800, 600));
  await vi.waitFor(() => expect(h.status()).toBe("50% fit  800×600"));
  btn("Rotate, flip and crop").click();
  const box = el.querySelector<HTMLElement>(".image-viewer")!;
  const key = (k: string) => box.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));

  key("]");
  expect(h.status()).toBe("38% fit  600×800  edit");
  key("u");
  expect(h.status()).toBe("50% fit  800×600  edit");
  key("r");
  expect(h.status()).toBe("38% fit  600×800  edit");
  key("[");
  expect(h.status()).toBe("50% fit  800×600  edit");

  // A fresh turn after undo drops the redo path: r must not bring the older state back.
  key("]");
  key("u");
  key("]");
  key("r");
  expect(h.status()).toBe("38% fit  600×800  edit");
});

// The Workbench's global capture handler, with the real default keymap: [ and ] are sequence prefixes ([d, ]q, …)
// and would be swallowed before the viewer sees them, unless viewerOwnsKey lets them through.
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

test("[ and ] reach the viewer past the global sequence handler", async () => {
  const g = globalKeys();
  try {
    const h = mount(svg(800, 600));
    await vi.waitFor(() => expect(h.status()).toBe("50% fit  800×600"));
    btn("Rotate, flip and crop").click();
    await userEvent.keyboard("]");
    expect(h.status()).toBe("38% fit  600×800  edit");
    await userEvent.keyboard("u");
    expect(h.status()).toBe("50% fit  800×600  edit");
    await userEvent.keyboard("r");
    expect(h.status()).toBe("38% fit  600×800  edit");
    await userEvent.keyboard("[["); // "[[" types a literal [
    expect(h.status()).toBe("50% fit  800×600  edit");
    expect(g.fired).toEqual([]); // no sequence command ran on the way

    // Other viewer keys still pass the handler, and the leader sequence still fires through it.
    await userEvent.keyboard("+");
    expect(h.status()).toBe("63%  800×600  edit");
    await userEvent.keyboard(" ff");
    expect(g.fired).toEqual(["find.files"]);
  } finally {
    g.off();
  }
});

test("the rotate tools show two different arrows, not the same glyph twice", async () => {
  const h = mount(svg(80, 80));
  await vi.waitFor(() => expect(h.status()).toBe("100% fit  80×80"));
  btn("Rotate, flip and crop").click();

  const left = btn("Rotate left").querySelector("svg")!;
  const right = btn("Rotate right").querySelector("svg")!;
  expect(left.innerHTML).not.toBe(right.innerHTML); // a mirrored arrow each
  expect(btn("Rotate left").dataset.glyph).toBeUndefined(); // the symbol font had both looking alike
});

test("undo and redo wear a back and a forward arrow of their own", async () => {
  const h = mount(svg(80, 80));
  await vi.waitFor(() => expect(h.status()).toBe("100% fit  80×80"));
  btn("Rotate, flip and crop").click();

  const back = btn("Undo the last step").querySelector("svg")!;
  const forward = btn("Redo the step undo took back").querySelector("svg")!;
  expect(back.innerHTML).not.toBe(forward.innerHTML); // left arrow against right arrow
  expect(btn("Undo the last step").dataset.glyph).toBeUndefined();
  expect(btn("Redo the step undo took back").dataset.glyph).toBeUndefined();
});

test("leaving edit mode shows a close instead of an OK check, without a filled box", async () => {
  const h = mount(svg(80, 80));
  await vi.waitFor(() => expect(h.status()).toBe("100% fit  80×80"));
  btn("Rotate, flip and crop").click();

  const leave = btn("Leave edit mode");
  expect(leave.dataset.glyph).toBe("\uf00d"); // a close: the steps are dropped, nothing is confirmed
  expect(getComputedStyle(leave).backgroundColor).toBe("rgba(0, 0, 0, 0)");
});

test("the pen draws a stroke that undo takes back", async () => {
  const h = mount(svg(80, 80));
  await vi.waitFor(() => expect(h.status()).toBe("100% fit  80×80"));
  btn("Rotate, flip and crop").click();
  btn("Pen").click();
  expect(btn("Pen").classList.contains("on")).toBe(true);
  // The 80×80 picture sits at (160, 110) in the 400×300 frame: a frame point maps one to one to a pixel.
  const canvas = () => el.querySelector<HTMLCanvasElement>(".image-canvas")!;
  const px = (x: number, y: number) => [...canvas().getContext("2d")!.getImageData(x, y, 1, 1).data].slice(0, 3);

  pointer("pointerdown", 170, 150); // picture (10, 40)
  pointer("pointermove", 230, 150); // to (70, 40)
  pointer("pointerup", 230, 150);

  expect(px(40, 40)).toEqual([240, 113, 120]); // #f07178, the pen's colour
  btn("Undo the last step").click();
  expect(px(40, 40)).toEqual([255, 0, 0]);
});

test("the pen draws as thick as the size button says", async () => {
  const h = mount(svg(80, 80));
  await vi.waitFor(() => expect(h.status()).toBe("100% fit  80×80"));
  btn("Rotate, flip and crop").click();
  btn("Pen").click();
  const g = () => el.querySelector<HTMLCanvasElement>(".image-canvas")!.getContext("2d")!;
  // How many picture rows the stroke covers, read down its middle.
  const covered = () => {
    let n = 0;
    for (let y = 0; y < 80; y++) {
      if ([...g().getImageData(40, y, 1, 1).data].slice(0, 3).join() !== "255,0,0") {
        n++;
      }
    }
    return n;
  };
  const line = () => {
    pointer("pointerdown", 170, 150); // picture (10, 40)
    pointer("pointermove", 230, 150); // to (70, 40)
    pointer("pointerup", 230, 150);
  };

  btn("Thin line").click();
  expect(btn("Thin line").classList.contains("on")).toBe(true);
  line();
  const thin = covered();
  btn("Undo the last step").click();

  btn("Thick line").click();
  line();
  const thick = covered();

  expect(thin).toBeGreaterThan(0);
  expect(thick).toBeGreaterThan(thin + 2); // visibly wider, not just a nudged value
});

test("the highlighter lays a wide, translucent stroke in the chosen colour", async () => {
  const h = mount(svg(80, 80));
  await vi.waitFor(() => expect(h.status()).toBe("100% fit  80×80"));
  btn("Rotate, flip and crop").click();
  btn("Highlighter").click();
  const swatches = el.querySelector<HTMLElement>(".image-ink-panel")!;
  expect(swatches.hidden).toBe(false);
  expect(getComputedStyle(swatches).display).toBe("flex");
  el.querySelector<HTMLButtonElement>('.image-swatch[aria-label="Ink #7aa2f7"]')!.click();

  const canvas = () => el.querySelector<HTMLCanvasElement>(".image-canvas")!;
  const px = (x: number, y: number) => [...canvas().getContext("2d")!.getImageData(x, y, 1, 1).data].slice(0, 3);
  pointer("pointerdown", 170, 150);
  pointer("pointermove", 230, 150);
  pointer("pointerup", 230, 150);

  // #7aa2f7 at 35 % over red: a blend, not the solid colour, and still there six pixels below the centre.
  const onLine = px(40, 40);
  expect(onLine).not.toEqual([122, 162, 247]);
  expect(onLine).not.toEqual([255, 0, 0]);
  expect(px(40, 46)).not.toEqual([255, 0, 0]);
});

test("black and white toggles back to the colour the picture had", async () => {
  const h = mount(svg(80, 80));
  await vi.waitFor(() => expect(h.status()).toBe("100% fit  80×80"));
  btn("Rotate, flip and crop").click();
  const px = () => {
    const c = el.querySelector<HTMLCanvasElement>(".image-canvas")!;
    return [...c.getContext("2d")!.getImageData(2, 2, 1, 1).data].slice(0, 3);
  };

  btn("Black and white").click();
  const gray = px();
  expect(gray[0]).toBe(gray[1]);
  expect(gray[1]).toBe(gray[2]);
  expect(btn("Black and white").classList.contains("on")).toBe(true);

  btn("Black and white").click();
  expect(px()).toEqual([255, 0, 0]);
  expect(btn("Black and white").classList.contains("on")).toBe(false);

  // A colour set with the slider comes back too, not a fixed 100 %.
  btn("Brightness, contrast and colour").click();
  const sat = el.querySelector<HTMLInputElement>("#image-adjust-s")!;
  sat.value = "50";
  sat.dispatchEvent(new Event("input", { bubbles: true }));
  btn("Black and white").click();
  btn("Black and white").click();
  expect(sat.value).toBe("50");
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

test("drawOps plus withTone is the same picture as draw, and the base stays untouched", () => {
  const src = document.createElement("canvas");
  src.width = 40;
  src.height = 30;
  const g = src.getContext("2d")!;
  g.fillStyle = "#ff0000";
  g.fillRect(0, 0, 20, 30);
  g.fillStyle = "#00ff00";
  g.fillRect(20, 0, 20, 30);
  const ops: Op[] = [
    { k: "rot", d: 1 },
    { k: "flip", h: true },
    { k: "crop", x: 2, y: 3, w: 20, h: 20 },
  ];
  const tone = { b: 1.2, c: 0.9, s: 0.6 };
  const size = { w: 40, h: 30 };
  const whole = draw(src, size, ops, tone);
  const base = drawOps(src, size, ops);
  const before = [...base.getContext("2d")!.getImageData(0, 0, base.width, base.height).data];
  const split = withTone(base, tone);
  expect(split.width).toBe(whole.width);
  expect(split.height).toBe(whole.height);
  expect([...split.getContext("2d")!.getImageData(0, 0, split.width, split.height).data]).toEqual([
    ...whole.getContext("2d")!.getImageData(0, 0, whole.width, whole.height).data,
  ]);
  // The tone went onto a copy: the base is reusable for the next slider step.
  expect([...base.getContext("2d")!.getImageData(0, 0, base.width, base.height).data]).toEqual(before);
});

test("a tone drag filters the cached steps instead of drawing them again", async () => {
  const h = mount(svg(80, 80));
  await vi.waitFor(() => expect(h.status()).toBe("100% fit  80×80"));
  btn("Rotate, flip and crop").click();
  btn("Rotate right").click();
  btn("Rotate right").click(); // two steps: a full draw would build three canvases per frame
  btn("Brightness, contrast and colour").click();
  const sat = el.querySelector<HTMLInputElement>("#image-adjust-s")!;
  const px = () => [...el.querySelector<HTMLCanvasElement>(".image-canvas")!.getContext("2d")!.getImageData(2, 2, 1, 1).data];
  const spy = vi.spyOn(document, "createElement");
  sat.value = "0";
  sat.dispatchEvent(new Event("input", { bubbles: true }));
  await vi.waitFor(() => expect(px()[0]).toBe(px()[1])); // grey: the tone frame ran
  const made = spy.mock.calls.filter((c) => c[0] === "canvas").length;
  spy.mockRestore();
  expect(made).toBe(1); // only the tone copy; the steps' canvas was reused
});

test("the tone sliders keep a marked crop", async () => {
  const h = mount(svg(800, 600));
  await vi.waitFor(() => expect(h.status()).toBe("50% fit  800×600"));
  btn("Rotate, flip and crop").click();
  pointer("pointerdown", 100, 100);
  pointer("pointermove", 200, 200);
  pointer("pointerup", 200, 200);
  expect(el.querySelector<HTMLElement>(".image-crop")!.hidden).toBe(false);
  expect(btn("Crop to the selection").disabled).toBe(false);

  btn("Brightness, contrast and colour").click();
  const sat = el.querySelector<HTMLInputElement>("#image-adjust-s")!;
  const px = () => [...el.querySelector<HTMLCanvasElement>(".image-canvas")!.getContext("2d")!.getImageData(2, 2, 1, 1).data];
  sat.value = "0";
  sat.dispatchEvent(new Event("input", { bubbles: true }));
  await vi.waitFor(() => expect(px()[0]).toBe(px()[1]));
  expect(el.querySelector<HTMLElement>(".image-crop")!.hidden).toBe(false);
  expect(btn("Crop to the selection").disabled).toBe(false);
  btn("Crop to the selection").click();
  expect(h.status()).toBe("100% fit  200×200  edit");
});

test("a lost pointerup starts no pan and no crop on the next move", async () => {
  const h = mount(svg(1600, 1200));
  await vi.waitFor(() => expect(h.status()).toBe("25% fit  1600×1200"));
  btn("Actual size").click();
  const before = el.querySelector("img")!.style.transform;

  // The button is released where the viewer never hears the up: the next move must not pan.
  pointer("pointerdown", 200, 150);
  pointer("pointermove", 150, 130, 0);
  expect(el.querySelector("img")!.style.transform).toBe(before);

  // In edit mode the same lost up must not pull a crop out of nowhere.
  btn("Rotate, flip and crop").click();
  pointer("pointerdown", 200, 150);
  pointer("pointermove", 120, 110, 0);
  expect(el.querySelector<HTMLElement>(".image-crop")!.hidden).toBe(true);
  expect(btn("Crop to the selection").disabled).toBe(true);
});

test("the viewer hands its zoom and pan to the next mount", async () => {
  let kept: unknown;
  const h = mount(svg(800, 600), { remember: (s) => (kept = s) });
  await vi.waitFor(() => expect(h.status()).toBe("50% fit  800×600"));

  await userEvent.keyboard("+");
  expect(kept).toMatchObject({ fit: false, scale: 0.625 });
});

test("a kept zoom comes back with the image", async () => {
  const h = mount(svg(800, 600), { state: { fit: false, scale: 2, x: 0, y: 0 } });
  await vi.waitFor(() => expect(h.status()).toBe("200%  800×600"));
});

test("the bar keeps edit at the left and the zoom with save at the right", async () => {
  const h = mount(svg(800, 600), { saveNew: async () => "x.png" });
  await vi.waitFor(() => expect(h.status()).toBe("50% fit  800×600"));
  const editBtn = btn("Rotate, flip and crop");
  editBtn.click(); // save shows only in edit mode
  const bar = el.querySelector<HTMLElement>(".image-bar")!.getBoundingClientRect();
  const edit = editBtn.getBoundingClientRect();
  const zoom = btn("Zoom out").getBoundingClientRect();
  const save = btn("Save a PNG copy next to the file").getBoundingClientRect();
  // The bar is its own row: edit starts at its left, zoom and save close it at the right.
  expect(box().getBoundingClientRect().top).toBeGreaterThanOrEqual(bar.bottom - 1);
  expect(edit.left - bar.left).toBeLessThan(16);
  expect(bar.right - save.right).toBeLessThan(16);
  expect(edit.right).toBeLessThan(zoom.left);
  expect(zoom.right).toBeLessThan(save.left);
});

test("a narrow pane scrolls the tools and keeps save in view", async () => {
  el = document.createElement("div");
  el.style.cssText = "position:relative;width:260px;height:336px";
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

test("save waits for edit mode: no copy of the untouched picture", async () => {
  const saved: string[] = [];
  const h = mount(svg(80, 80), {
    saveNew: async (name) => {
      saved.push(name);
      return name;
    },
  });
  await vi.waitFor(() => expect(h.status()).toBe("100% fit  80×80"));
  const save = btn("Save a PNG copy next to the file");
  expect(save.hidden).toBe(true);
  save.click(); // even a forced click writes nothing
  expect(saved).toEqual([]);

  btn("Rotate, flip and crop").click();
  expect(save.hidden).toBe(false);
  save.click();
  await vi.waitFor(() => expect(saved).toEqual(["image-edited.png"]));

  btn("Leave edit mode").click();
  expect(save.hidden).toBe(true); // leaving drops the steps; saving again would write the original
  save.click();
  expect(saved).toEqual(["image-edited.png"]);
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

test("drawOps gives back the canvases of the steps before the result", () => {
  const src = document.createElement("canvas");
  src.width = 40;
  src.height = 20;
  const made: HTMLCanvasElement[] = [];
  const create = document.createElement.bind(document);
  const spy = vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
    const e = create(tag);
    if (tag === "canvas") {
      made.push(e as HTMLCanvasElement);
    }
    return e;
  }) as typeof document.createElement);
  const out = drawOps(src, { w: 40, h: 20 }, [
    { k: "rot", d: 1 },
    { k: "flip", h: true },
    { k: "scale", f: 0.5 },
  ]);
  spy.mockRestore();
  expect(made.length).toBe(4);
  expect(out).toBe(made[3]);
  expect([out.width, out.height]).toEqual([10, 20]);
  // the first three were the base and two intermediate steps: nothing is left in them
  expect(made.slice(0, 3).map((c) => c.width * c.height)).toEqual([0, 0, 0]);
});

test("base64Of is the blob's bytes in base64", async () => {
  const bytes = new Uint8Array([137, 80, 78, 71, 0, 255, 1]);
  expect(await base64Of(new Blob([bytes]))).toBe(btoa(String.fromCharCode(...bytes)));
  expect(await base64Of(new Blob([]))).toBe("");
});

test("a save the canvas cannot encode says so and writes nothing", async () => {
  const saved: string[] = [];
  const h = mount(svg(80, 80), {
    saveNew: async (name) => {
      saved.push(name);
      return name;
    },
  });
  await vi.waitFor(() => expect(h.status()).toBe("100% fit  80×80"));
  btn("Rotate, flip and crop").click();
  const spy = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => cb(null));
  btn("Save a PNG copy next to the file").click();
  await vi.waitFor(() => expect(h.status()).toContain("can't save: the picture is too large for the canvas"));
  spy.mockRestore();
  expect(saved).toEqual([]);
  expect(btn("Save a PNG copy next to the file").disabled).toBe(false);
});
