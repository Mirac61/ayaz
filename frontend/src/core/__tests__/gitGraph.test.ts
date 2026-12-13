import { describe, expect, it } from "vitest";
import { layout, type GraphCommit } from "../gitGraph";

const c = (hash: string, ...parents: string[]): GraphCommit => ({ hash, parents });
const lanes = (cs: GraphCommit[]) => layout(cs).rows.map((r) => r.lane);

describe("layout", () => {
  it("returns nothing for an empty list", () => {
    expect(layout([])).toEqual({ rows: [], width: 0 });
  });

  it("keeps a straight history in lane 0", () => {
    const g = layout([c("c", "b"), c("b", "a"), c("a")]);
    expect(g.rows.map((r) => r.lane)).toEqual([0, 0, 0]);
    expect(g.width).toBe(1);
    expect(g.rows[0].segs).toEqual([{ kind: "down", from: 0, to: 0 }]);
    expect(g.rows[1].segs).toEqual([
      { kind: "up", from: 0, to: 0 },
      { kind: "down", from: 0, to: 0 },
    ]);
    // root commit: a line comes in, none goes out
    expect(g.rows[2].segs).toEqual([{ kind: "up", from: 0, to: 0 }]);
  });

  it("draws a branch and its merge", () => {
    // m merges f (feature) into main; both fork from a
    const g = layout([c("m", "b", "f"), c("f", "a"), c("b", "a"), c("a")]);
    expect(g.rows.map((r) => r.lane)).toEqual([0, 1, 0, 1]);
    expect(g.width).toBe(2);
    expect(g.rows[0].segs).toEqual([
      { kind: "down", from: 0, to: 0 },
      { kind: "down", from: 0, to: 1 },
    ]);
    // f: lane 0 passes by, f itself sits in lane 1
    expect(g.rows[1].segs).toEqual([
      { kind: "through", from: 0, to: 0 },
      { kind: "up", from: 1, to: 1 },
      { kind: "down", from: 1, to: 1 },
    ]);
    // b: parent a is already awaited in lane 1, so lane 0 bends over
    expect(g.rows[2].segs).toEqual([
      { kind: "through", from: 1, to: 1 },
      { kind: "up", from: 0, to: 0 },
      { kind: "down", from: 0, to: 1 },
    ]);
    // a: the lane that was awaiting it ends here
    expect(g.rows[3].segs).toEqual([{ kind: "up", from: 1, to: 1 }]);
  });

  it("gives two open tips their own lanes", () => {
    const g = layout([c("x", "a"), c("y", "a"), c("a")]);
    expect(g.rows.map((r) => r.lane)).toEqual([0, 1, 0]);
    // y bends into the lane that already waits for a
    expect(g.rows[1].segs).toEqual([
      { kind: "through", from: 0, to: 0 },
      { kind: "down", from: 1, to: 0 },
    ]);
    expect(g.rows[2].segs).toEqual([{ kind: "up", from: 0, to: 0 }]);
  });

  it("fans an octopus merge out to one lane per parent", () => {
    const g = layout([c("m", "a", "b", "d"), c("a"), c("b"), c("d")]);
    expect(g.rows[0].segs).toEqual([
      { kind: "down", from: 0, to: 0 },
      { kind: "down", from: 0, to: 1 },
      { kind: "down", from: 0, to: 2 },
    ]);
    expect(g.rows.map((r) => r.lane)).toEqual([0, 0, 1, 2]);
    expect(g.width).toBe(3);
  });

  it("lets parents outside the list run to the bottom", () => {
    const g = layout([c("b", "a"), c("x", "y")]);
    expect(g.rows[0].segs).toEqual([{ kind: "down", from: 0, to: 0 }]);
    expect(g.rows[1].lane).toBe(1);
    expect(g.rows[1].segs).toEqual([
      { kind: "through", from: 0, to: 0 },
      { kind: "down", from: 1, to: 1 },
    ]);
  });

  it("reuses a freed lane for a later tip", () => {
    // lane 0 is freed when b bends into lane 1, then taken by the next tip g
    const cs = [c("m", "b", "f"), c("f", "a"), c("b", "a"), c("a", "z"), c("g", "z"), c("z")];
    expect(lanes(cs)).toEqual([0, 1, 0, 1, 0, 1]);
    expect(layout(cs).width).toBe(2);
  });
});
