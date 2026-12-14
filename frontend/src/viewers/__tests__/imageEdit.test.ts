import { expect, test } from "vitest";
import { clampCrop, dims, rect } from "../imageEdit";

test("a quarter turn swaps width and height", () => {
  expect(dims({ w: 800, h: 600 }, [])).toEqual({ w: 800, h: 600 });
  expect(dims({ w: 800, h: 600 }, [{ k: "rot", d: 1 }])).toEqual({ w: 600, h: 800 });
  expect(
    dims({ w: 800, h: 600 }, [
      { k: "rot", d: 1 },
      { k: "rot", d: -1 },
    ]),
  ).toEqual({ w: 800, h: 600 });
});

test("a half turn keeps the size", () => {
  expect(dims({ w: 800, h: 600 }, [{ k: "rot", d: 2 }])).toEqual({ w: 800, h: 600 });
});

test("a resize scales both sides, at least one pixel, and a crop after it sees the small size", () => {
  expect(dims({ w: 800, h: 600 }, [{ k: "scale", f: 0.5 }])).toEqual({ w: 400, h: 300 });
  expect(dims({ w: 800, h: 600 }, [{ k: "scale", f: 2 }])).toEqual({ w: 1600, h: 1200 });
  expect(dims({ w: 1, h: 1 }, [{ k: "scale", f: 0.5 }])).toEqual({ w: 1, h: 1 });
  expect(
    dims({ w: 800, h: 600 }, [
      { k: "scale", f: 0.5 },
      { k: "crop", x: 0, y: 0, w: 500, h: 500 },
    ]),
  ).toEqual({ w: 400, h: 300 });
});

test("a flip keeps the size", () => {
  expect(dims({ w: 800, h: 600 }, [{ k: "flip", h: true }])).toEqual({ w: 800, h: 600 });
  expect(dims({ w: 800, h: 600 }, [{ k: "flip", h: false }])).toEqual({ w: 800, h: 600 });
});

test("a crop gives its rect's size, in the pixels of the picture before it", () => {
  expect(dims({ w: 800, h: 600 }, [{ k: "crop", x: 100, y: 100, w: 400, h: 300 }])).toEqual({ w: 400, h: 300 });
  expect(
    dims({ w: 800, h: 600 }, [
      { k: "rot", d: 1 }, // now 600 × 800
      { k: "crop", x: 10, y: 20, w: 100, h: 50 },
    ]),
  ).toEqual({ w: 100, h: 50 });
});

test("clampCrop keeps the rect inside and whole", () => {
  expect(clampCrop({ x: -10, y: -4, w: 1000, h: 800 }, { w: 800, h: 600 })).toEqual({ x: 0, y: 0, w: 800, h: 600 });
  expect(clampCrop({ x: 700, y: 500, w: 400, h: 400 }, { w: 800, h: 600 })).toEqual({ x: 700, y: 500, w: 100, h: 100 });
  expect(clampCrop({ x: 20.4, y: 10.6, w: 0.2, h: 0.2 }, { w: 800, h: 600 })).toEqual({ x: 20, y: 11, w: 1, h: 1 });
});

test("rect takes two drag points in any direction", () => {
  expect(rect(10, 10, 60, 40)).toEqual({ x: 10, y: 10, w: 50, h: 30 });
  expect(rect(60, 40, 10, 10)).toEqual({ x: 10, y: 10, w: 50, h: 30 });
});
