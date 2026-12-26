import { expect, test, vi } from "vitest";
import { listenMenuCommands } from "../workbenchParts";

test("listenMenuCommands dispatches valid command IDs and ignores invalid details", () => {
  const target = new EventTarget();
  const run = vi.fn();
  const onError = vi.fn();
  const dispose = listenMenuCommands(target, run, onError);

  target.dispatchEvent(new CustomEvent("ayaz:command", { detail: "" }));
  target.dispatchEvent(new CustomEvent("ayaz:command", { detail: 42 }));
  target.dispatchEvent(new CustomEvent("ayaz:command", { detail: null }));
  target.dispatchEvent(new Event("ayaz:command"));
  expect(run).not.toHaveBeenCalled();

  target.dispatchEvent(new CustomEvent("ayaz:command", { detail: "file.save" }));
  expect(run).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledWith("file.save");

  dispose();
  target.dispatchEvent(new CustomEvent("ayaz:command", { detail: "file.open" }));
  expect(run).toHaveBeenCalledTimes(1);
  expect(onError).not.toHaveBeenCalled();
});

test("listenMenuCommands forwards synchronous throws and rejected promises to onError", async () => {
  const target = new EventTarget();
  const syncErr = new Error("boom sync");
  const asyncErr = new Error("boom async");
  const onError = vi.fn();

  const dispose = listenMenuCommands(
    target,
    (id) => {
      if (id === "sync") {
        throw syncErr;
      }
      return Promise.reject(asyncErr);
    },
    onError,
  );

  target.dispatchEvent(new CustomEvent("ayaz:command", { detail: "sync" }));
  target.dispatchEvent(new CustomEvent("ayaz:command", { detail: "async" }));
  await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(2));
  expect(onError).toHaveBeenNthCalledWith(1, syncErr);
  expect(onError).toHaveBeenNthCalledWith(2, asyncErr);
  dispose();
});
