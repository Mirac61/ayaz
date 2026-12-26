import { describe, expect, it } from "vitest";
import {
  ansiToHtml,
  appendStreamOutput,
  extractOutline,
  notebookLanguage,
  parseNotebook,
  serializeNotebook,
  toLines,
} from "../notebookModel";

describe("notebookModel", () => {
  it("parses and serializes nbformat v4 preserving metadata and outputs", () => {
    const raw = JSON.stringify(
      {
        cells: [
          {
            cell_type: "markdown",
            id: "m1",
            metadata: { tags: ["intro"] },
            source: ["# Title\n", "Hello"],
          },
          {
            cell_type: "code",
            id: "c1",
            metadata: {},
            execution_count: 3,
            source: ["print(42)\n"],
            outputs: [{ output_type: "stream", name: "stdout", text: ["42\n"] }],
          },
        ],
        metadata: { kernelspec: { language: "python", name: "python3" } },
        nbformat: 4,
        nbformat_minor: 5,
      },
      null,
      2,
    );

    const doc = parseNotebook(raw);
    expect(doc).not.toBeNull();
    expect(doc!.indent).toBe(2);
    expect(doc!.cells).toHaveLength(2);
    expect(doc!.cells[0].source).toBe("# Title\nHello");
    expect(doc!.cells[1].execution_count).toBe(3);
    expect(notebookLanguage(doc!)).toBe("python");

    const saved = serializeNotebook(doc!);
    const reparsed = parseNotebook(saved);
    expect(reparsed!.cells[0].metadata).toEqual({ tags: ["intro"] });
    expect(reparsed!.cells[1].outputs).toEqual([{ output_type: "stream", name: "stdout", text: ["42\n"] }]);
  });

  it("extracts markdown outline headings outside code fences", () => {
    const doc = parseNotebook(
      JSON.stringify({
        cells: [
          { cell_type: "markdown", source: ["# One\n", "```\n# Not a heading\n```\n", "## Two\n"] },
          { cell_type: "code", source: ["# Python comment\n"] },
          { cell_type: "markdown", source: ["### Three"] },
        ],
      }),
    )!;
    expect(extractOutline(doc)).toEqual([
      { index: 0, level: 1, text: "One" },
      { index: 0, level: 2, text: "Two" },
      { index: 2, level: 3, text: "Three" },
    ]);
  });

  it("converts text to nbformat lines", () => {
    expect(toLines("")).toEqual([]);
    expect(toLines("a\nb")).toEqual(["a\n", "b"]);
    expect(toLines("a\nb\n")).toEqual(["a\n", "b\n"]);
  });

  it("merges consecutive stream chunks of the same name", () => {
    let out = appendStreamOutput([], "stdout", "hel");
    out = appendStreamOutput(out, "stdout", "lo\n");
    out = appendStreamOutput(out, "stderr", "warn\n");
    expect(out).toHaveLength(2);
    expect(out[0].text).toEqual(["hello\n"]);
    expect(out[1].name).toBe("stderr");
  });

  it("renders ANSI colors safely and escapes HTML", () => {
    const html = ansiToHtml("\x1b[1;31m<err>\x1b[0m ok");
    expect(html).toContain("&lt;err&gt;");
    expect(html).toContain("font-weight:600");
    expect(html).toContain(" ok");
  });
});
