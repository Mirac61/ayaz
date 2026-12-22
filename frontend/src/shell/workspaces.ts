// Workspaces (like Vim's tab pages): each has its own pane layout; buffers and pane ids are shared by all of them.
import { close, panes, split, type Layout } from "./layout";

export const MAX_SPACES = 5;

export interface Space {
  layout: Layout;
  active: number; // the pane to focus on return
}

// The visible space is n with its layout, the hidden ones are in rest.
export interface Desk {
  n: number;
  layout: Layout;
  rest: Record<number, Space>;
}

export const numbers = (d: Desk) => [d.n, ...Object.keys(d.rest).map(Number)].sort((a, b) => a - b);

export const allPanes = (d: Desk) => [d.layout, ...Object.values(d.rest).map((s) => s.layout)].flatMap(panes);

export const spaceOf = (d: Desk, id: number): number | undefined =>
  panes(d.layout).includes(id) ? d.n : numbers(d).find((n) => d.rest[n] && panes(d.rest[n].layout).includes(id));

// active: the pane focused now. drop: the space being left holds nothing, forget it.
// fresh: the layout of a space that does not exist yet.
export function switchTo(d: Desk, to: number, active: number, drop: boolean, fresh: Layout) {
  const rest = { ...d.rest };
  if (!drop) {
    rest[d.n] = { layout: d.layout, active };
  }
  const next = rest[to] ?? { layout: fresh, active: panes(fresh)[0] };
  delete rest[to];
  return { desk: { n: to, layout: next.layout, rest }, active: next.active };
}

// Pane id of the visible space moves to space `to` and keeps its id, so it stays mounted.
// A source left without panes is followed to the target.
export function movePane(d: Desk, id: number, to: number, dir: "row" | "col") {
  const left = close(d.layout, id);
  const target = d.rest[to];
  const layout = target ? split(target.layout, target.active, dir, id) : { pane: id };
  const rest = { ...d.rest };
  if (!left) {
    delete rest[to];
    return { desk: { n: to, layout, rest }, active: id };
  }
  rest[to] = { layout, active: id };
  const ids = panes(d.layout),
    i = ids.indexOf(id);
  return { desk: { n: d.n, layout: left, rest }, active: ids[i + 1] ?? ids[i - 1] };
}

// A pane of a hidden space goes away (its shell ended); the space goes with its last pane.
export function closeAway(d: Desk, id: number): Desk {
  const n = spaceOf(d, id);
  if (n === undefined || n === d.n) {
    return d;
  }
  const s = d.rest[n];
  const layout = close(s.layout, id);
  const rest = { ...d.rest };
  if (layout) {
    rest[n] = { layout, active: s.active === id ? panes(layout)[0] : s.active };
  } else {
    delete rest[n];
  }
  return { ...d, rest };
}
