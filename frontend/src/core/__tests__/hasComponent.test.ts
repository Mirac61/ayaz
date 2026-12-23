import { expect, test } from "vitest";
import { hasComponent } from "../viewers";

test("a component file is one that exports something named like a component", () => {
  for (const text of [
    "export default () => null;",
    "export function QRCode() {}",
    "export const UIButton = () => null;",
    "function Button() {}\nexport { Button, buttonVariants };",
  ]) {
    expect(hasComponent("a.tsx", text), text).toBe(true);
  }
  for (const text of ["export const SAVE_LIMIT = 1;", "export function useSave() {}", "export { save };"]) {
    expect(hasComponent("a.tsx", text), text).toBe(false);
  }
  expect(hasComponent("a.vue", "")).toBe(true);
  expect(hasComponent("a.ts", "export default 1")).toBe(false);
});
