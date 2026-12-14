import { expect, test } from "vitest";
import { hasNativeBridge } from "../nativeBridge";

test("Ayaz's own window has a native bridge, a browser on the server build has none", () => {
  const post = () => {};
  expect(hasNativeBridge({ chrome: { webview: { postMessage: post } } })).toBe(true);
  expect(hasNativeBridge({ webkit: { messageHandlers: { external: { postMessage: post } } } })).toBe(true);
  expect(hasNativeBridge({ wails: { invoke: post } })).toBe(true);
  // Safari has window.webkit too, without Wails' handler
  expect(hasNativeBridge({ webkit: { messageHandlers: {} } })).toBe(false);
  expect(hasNativeBridge({ chrome: {} })).toBe(false);
  expect(hasNativeBridge({})).toBe(false);
});
