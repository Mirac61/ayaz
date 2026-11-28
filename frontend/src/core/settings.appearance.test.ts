import { beforeEach, expect, test, vi } from "vitest";

const setAppearance = vi.hoisted(() => vi.fn(async (_light: boolean) => {}));
vi.mock("./backend", () => ({ backend: { setAppearance } }));

// A DOM just enough for paintTheme: setProperty stores values and colorScheme mirrors
// what applyTheme writes as "color-scheme".
const props: Record<string, string> = {};
const style = {
  setProperty(k: string, v: string) {
    props[k] = v;
  },
  get colorScheme() {
    return props["color-scheme"] ?? "";
  },
  removeProperty() {
    return "";
  },
};
(globalThis as Record<string, unknown>).document = {
  documentElement: { style, toggleAttribute: () => {} },
};

import { toggleGlass } from "./settings";

beforeEach(() => {
  for (const k of Object.keys(props)) {
    delete props[k];
  }
  setAppearance.mockClear();
});

test("the native window is told light/dark only when it actually changes", () => {
  toggleGlass(); // first paint: no value sent yet, so it is sent once
  toggleGlass(); // same theme, same light/dark: nothing more to send
  expect(setAppearance).toHaveBeenCalledTimes(1);
  expect(setAppearance).toHaveBeenCalledWith(expect.any(Boolean));
});
