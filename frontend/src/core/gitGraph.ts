// Lane layout for the git history graph. Pure: no UI, no backend.

export interface GraphCommit {
  hash: string;
  parents: string[];
}

// Columns are lane indices. A line is coloured by the lane it lives in:
// `from` for up and through, `to` for down.
export type GraphSeg =
  // from the top edge in `from` to the node in `to`
  | { kind: "up"; from: number; to: number }
  // from the node in `from` to the bottom edge in `to`
  | { kind: "down"; from: number; to: number }
  // a lane that passes the row without touching its node
  | { kind: "through"; from: number; to: number };

export interface GraphRow {
  hash: string;
  lane: number;
  segs: GraphSeg[];
}

export interface Graph {
  rows: GraphRow[];
  // number of lanes ever used, for the SVG width
  width: number;
}

// commits must be in `git log --topo-order` (children before parents).
// A parent that is not in the list keeps its lane down to the last row.
export function layout(commits: GraphCommit[]): Graph {
  // lanes[i] is the hash lane i waits for, or null when free
  const lanes: (string | null)[] = [];
  const rows: GraphRow[] = [];
  let width = 0;

  const freeLane = (): number => {
    const i = lanes.indexOf(null);
    return i >= 0 ? i : lanes.length;
  };

  for (const c of commits) {
    const ins: number[] = [];
    lanes.forEach((h, i) => {
      if (h === c.hash) {
        ins.push(i);
      }
    });
    const lane = ins.length > 0 ? ins[0] : freeLane();
    const segs: GraphSeg[] = [];

    lanes.forEach((h, i) => {
      if (h !== null && h !== c.hash) {
        segs.push({ kind: "through", from: i, to: i });
      }
    });
    for (const i of ins) {
      segs.push({ kind: "up", from: i, to: lane });
      lanes[i] = null;
    }

    c.parents.forEach((p, n) => {
      let to = lanes.indexOf(p);
      if (to < 0) {
        to = n === 0 ? lane : freeLane();
        lanes[to] = p;
      }
      segs.push({ kind: "down", from: lane, to });
    });

    width = Math.max(width, lanes.length, lane + 1);
    rows.push({ hash: c.hash, lane, segs });
  }
  return { rows, width };
}
