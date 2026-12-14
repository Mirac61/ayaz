import { expect, test } from "vitest";
import { resetStatus, setStatus, statusNow } from "../status";

test("setStatus holds the latest status and reset returns the empty one", () => {
  resetStatus();
  expect(statusNow()).toEqual({ pane: 1, path: null, dirty: false, mode: "normal", line: 1, col: 1, lines: 1 });

  setStatus({ pane: 2, path: "src/a.ts", dirty: true, mode: "insert", line: 7, col: 3, lines: 20 });
  expect(statusNow().pane).toBe(2);
  expect(statusNow().path).toBe("src/a.ts");
  expect(statusNow().line).toBe(7);

  resetStatus();
  expect(statusNow().path).toBeNull();
  expect(statusNow().pane).toBe(1);
});
