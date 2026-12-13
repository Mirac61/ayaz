import { expect, test } from "vitest";
import { previewable } from "../previewable";

test("text files are previewed", () => {
  for (const p of ["a.ts", "docs/README.md", "Makefile", ".gitignore", "x.go"]) {
    expect(previewable(p), p).toBe(true);
  }
});

test("binary and rendered files wait for Enter: no heavy loading under a moving cursor", () => {
  for (const p of ["a.PNG", "b.jpg", "c.pdf", "d.zip", "e.woff2", "f.sqlite", "dir/g.mp4", "h.wasm", "i.dylib"]) {
    expect(previewable(p), p).toBe(false);
  }
});
