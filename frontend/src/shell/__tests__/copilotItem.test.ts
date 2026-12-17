import { expect, test } from "vitest";
import { copilotItem } from "../copilotItem";

test("the item stays hidden when ghost is off, another provider is chosen, or Copilot is already signed in or checking", () => {
  expect(copilotItem({ enabled: false, provider: "copilot" }, { state: "signed-out" })).toBeNull();
  expect(copilotItem({ enabled: true, provider: "other" }, { state: "signed-out" })).toBeNull();
  expect(copilotItem({ enabled: true, provider: "copilot" }, { state: "signed-in" })).toBeNull();
  expect(copilotItem({ enabled: true, provider: "copilot" }, { state: "unknown" })).toBeNull();
});

test("the item shows actionable states: sign in, active device code, and missing binary", () => {
  const on = { enabled: true, provider: "copilot" };
  expect(copilotItem(on, { state: "signed-out" })).toMatchObject({
    label: "copilot: sign in",
    run: "copilot.signIn",
  });
  expect(copilotItem(on, { state: "signed-out", code: "4CA0-45F6" })).toMatchObject({
    label: "copilot: 4CA0-45F6",
    run: "copilot.signIn",
  });
  expect(copilotItem(on, { state: "not-installed" })).toMatchObject({
    label: "copilot: not installed",
    run: "find.commands",
  });
});
