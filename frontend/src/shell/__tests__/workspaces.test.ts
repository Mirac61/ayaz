import { expect, test } from "vitest";
import { closeAway, movePane, numbers, spaceOf, switchTo, type Desk } from "../workspaces";

const one: Desk = { n: 1, layout: { pane: 1 }, rest: {} };
const two: Desk = {
  n: 1,
  layout: { dir: "row", children: [{ pane: 1 }, { pane: 2 }] },
  rest: { 3: { layout: { pane: 3 }, active: 3 } },
};

test("switching keeps the layout and the focused pane, a blank space is dropped", () => {
  const away = switchTo(two, 3, 2, false, { pane: 9 });
  expect(away).toEqual({ active: 3, desk: { n: 3, layout: { pane: 3 }, rest: { 1: { layout: two.layout, active: 2 } } } });
  expect(switchTo(away.desk, 1, 3, false, { pane: 9 })).toEqual({ active: 2, desk: two });
  // a new space takes the fresh layout; the one left blank goes away
  expect(switchTo(one, 2, 1, true, { pane: 2 })).toEqual({ active: 2, desk: { n: 2, layout: { pane: 2 }, rest: {} } });
});

test("numbers and spaceOf cover the hidden spaces", () => {
  expect(numbers(two)).toEqual([1, 3]);
  expect([spaceOf(two, 2), spaceOf(two, 3), spaceOf(two, 7)]).toEqual([1, 3, undefined]);
});

test("moving a pane keeps its id; an emptied source is followed", () => {
  const moved = movePane(two, 2, 3, "row");
  expect(moved).toEqual({
    active: 1,
    desk: {
      n: 1,
      layout: { pane: 1 },
      rest: { 3: { layout: { dir: "row", children: [{ pane: 3 }, { pane: 2 }] }, active: 2 } },
    },
  });
  expect(movePane(one, 1, 4, "row")).toEqual({ active: 1, desk: { n: 4, layout: { pane: 1 }, rest: {} } });
});

test("closing a hidden pane empties and then drops its space", () => {
  expect(closeAway(two, 3)).toEqual({ ...two, rest: {} });
});
