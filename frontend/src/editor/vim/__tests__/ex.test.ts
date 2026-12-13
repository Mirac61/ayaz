import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { retabChanges, retabLine } from "../ex";

// The document after :retab over the range, one line per entry.
const retab = (lines: string[], tabSize: number, tabs: boolean, range: [number, number], bang = false): string[] => {
  const state = EditorState.create({ doc: lines.join("\n") });
  return state
    .update({ changes: retabChanges(state.doc, tabSize, tabs, range, bang) })
    .state.doc.toString()
    .split("\n");
};

describe(":retab", () => {
  it("writes every run with a tab again as spaces of the tab width", () => {
    expect(retabLine("\tx", 4, false)).toBe("    x");
    expect(retabLine("\t\tx", 4, false)).toBe("        x");
    expect(retabLine(" \tx", 8, false)).toBe("        x");
    // A tab after other text goes to the next tabstop from where it stands.
    expect(retabLine("x\ty", 4, false)).toBe("x   y");
    expect(retabLine("\ta\tb", 4, false)).toBe("    a   b");
  });

  it("writes runs back as tabs when the file indents with tabs", () => {
    expect(retabLine("\tx", 4, true)).toBe("\tx");
    expect(retabLine("\t\tx", 4, true)).toBe("\t\tx");
    expect(retabLine("x\ty", 4, true)).toBe("x\ty");
  });

  it("leaves a run of spaces alone under plain :retab, and takes it with !", () => {
    expect(retabLine("    x", 4, true)).toBe("    x");
    expect(retabLine("    x", 4, true, true)).toBe("\tx");
    expect(retabLine("      x", 4, true, true)).toBe("\t  x");
    expect(retabLine("x  y", 4, true, true)).toBe("x  y");
  });

  it("keeps the rest of the line and an empty line", () => {
    expect(retabLine('    "  a"', 4, false)).toBe('    "  a"');
    expect(retabLine("", 4, false)).toBe("");
    expect(retabLine("x", 4, true)).toBe("x");
  });

  it("leaves the line alone for a tab width it cannot use", () => {
    expect(retabLine("\tx", 0, false)).toBe("\tx");
    expect(retabLine("\tx", 2.5, false)).toBe("\tx");
  });

  it("changes only the lines of the range", () => {
    const lines = ["\ta", "\tb", "    c", "\td"];
    expect(retab(lines, 4, false, [0, 0])).toEqual(["    a", "\tb", "    c", "\td"]);
    expect(retab(["\ta", "\tb", "\tc"], 4, false, [1, 2])).toEqual(["\ta", "    b", "    c"]);
    expect(retab(lines, 4, false, [0, 3])).toEqual(["    a", "    b", "    c", "    d"]);
  });

  it("skips lines that are already right and lines outside the document", () => {
    expect(retab(["  a"], 2, false, [0, 0])).toEqual(["  a"]);
    expect(retab(["a"], 4, false, [0, 5])).toEqual(["a"]);
    expect(retab(["a", "\tb"], 4, false, [5, 9])).toEqual(["a", "\tb"]);
  });
});
