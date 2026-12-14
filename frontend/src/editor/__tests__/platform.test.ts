import { afterEach, expect, test, vi } from "vitest";
import { currentPlatform, detectFrontendPlatform, setPlatform } from "../platform";

afterEach(() => vi.unstubAllGlobals());

test("setPlatform takes known ids, folds other linux names into linux and ignores the rest", () => {
  setPlatform("windows");
  expect(currentPlatform()).toBe("windows");
  setPlatform("linux-arch");
  expect(currentPlatform()).toBe("linux-arch");
  setPlatform("linux-ubuntu");
  expect(currentPlatform()).toBe("linux");
  setPlatform("plan9");
  expect(currentPlatform()).toBe("linux");
});

test("detectFrontendPlatform reads the navigator", () => {
  vi.stubGlobal("navigator", { platform: "Win32", userAgent: "Mozilla/5.0 (Windows NT 10.0)" });
  expect(detectFrontendPlatform()).toBe("windows");
  vi.stubGlobal("navigator", { platform: "MacIntel", userAgent: "Mozilla/5.0 (Macintosh)" });
  expect(detectFrontendPlatform()).toBe("darwin");
  vi.stubGlobal("navigator", { platform: "Linux x86_64", userAgent: "Mozilla/5.0 (X11; Linux x86_64)" });
  expect(detectFrontendPlatform()).toBe("linux");
});
