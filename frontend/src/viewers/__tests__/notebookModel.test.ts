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

  it("deduplicates missing, empty, and duplicate cell IDs", () => {
    const doc = parseNotebook(
      JSON.stringify({
        cells: [
          { cell_type: "code", id: "dup", source: ["1"] },
          { cell_type: "code", id: "dup", source: ["2"] },
          { cell_type: "code", id: "", source: ["3"] },
          { cell_type: "code", source: ["4"] },
        ],
        metadata: {},
        nbformat: 4,
        nbformat_minor: 5,
      }),
    )!;
    const ids = doc.cells.map((c) => c.id);
    expect(ids[0]).toBe("dup");
    expect(new Set(ids).size).toBe(4);
    expect(ids.every((id) => id.length > 0)).toBe(true);
  });

  it("omits cell id for nbformat 4.0-4.4 and emits it for 4.5+", () => {
    const v44 = parseNotebook(
      JSON.stringify({
        cells: [{ cell_type: "code", id: "abc", source: ["x = 1"] }],
        metadata: {},
        nbformat: 4,
        nbformat_minor: 4,
      }),
    )!;
    const serialized44 = JSON.parse(serializeNotebook(v44));
    expect("id" in serialized44.cells[0]).toBe(false);

    const v45 = parseNotebook(
      JSON.stringify({
        cells: [{ cell_type: "code", id: "abc", source: ["x = 1"] }],
        metadata: {},
        nbformat: 4,
        nbformat_minor: 5,
      }),
    )!;
    const serialized45 = JSON.parse(serializeNotebook(v45));
    expect(serialized45.cells[0].id).toBe("abc");
  });

  it("detects tab indentation and defaults ambiguous files to 2 spaces", () => {
    const tabbed = JSON.stringify({ cells: [], metadata: {}, nbformat: 4, nbformat_minor: 5 }, null, "\t");
    const tabDoc = parseNotebook(tabbed)!;
    expect(tabDoc.indent).toBe("\t");
    expect(serializeNotebook(tabDoc)).toContain('\n\t"cells"');

    const singleLine = JSON.stringify({ cells: [], metadata: {}, nbformat: 4, nbformat_minor: 5 });
    const singleDoc = parseNotebook(singleLine)!;
    expect(singleDoc.indent).toBe(2);
    expect(serializeNotebook(singleDoc)).toContain('\n  "cells"');
  });

  it("handles carriage returns and CRLF in appendStreamOutput", () => {
    let out = appendStreamOutput([], "stdout", "line1\r\n");
    out = appendStreamOutput(out, "stdout", "10%");
    out = appendStreamOutput(out, "stdout", "\r50%");
    out = appendStreamOutput(out, "stdout", "\r100%\r\n");
    expect(out).toEqual([{ output_type: "stream", name: "stdout", text: ["line1\n", "100%\n"] }]);

    const singleChunk = appendStreamOutput([], "stdout", "loading...\rdone\n");
    expect(singleChunk).toEqual([{ output_type: "stream", name: "stdout", text: ["done\n"] }]);
  });
});
