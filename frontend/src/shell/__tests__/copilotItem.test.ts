import { expect, test } from "vitest";
import { copilotItem } from "../copilotItem";

test("the item shows only with ghost on and copilot chosen", () => {
  expect(copilotItem({ enabled: false, provider: "copilot" }, "signed-in")).toBeNull();
  expect(copilotItem({ enabled: true, provider: "other" }, "signed-in")).toBeNull();
  expect(copilotItem({ enabled: true, provider: "copilot" }, "signed-in")).not.toBeNull();
});

test("a click goes to sign in, the settings or the palette by state", () => {
  const on = { enabled: true, provider: "copilot" };
  expect(copilotItem(on, "signed-out")?.run).toBe("copilot.signIn");
  expect(copilotItem(on, "signed-in")?.run).toBe("settings.open");
  expect(copilotItem(on, "unknown")?.run).toBe("settings.open");
  expect(copilotItem(on, "not-installed")?.run).toBe("find.commands");
});
