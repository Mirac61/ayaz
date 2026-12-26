import { expect, test } from "vitest";
import { hasNativeBridge, isRemoteMode, remoteInfo } from "../nativeBridge";

test("recognizes WebView2, WKWebView, and WebKitGTK bridges and rejects plain browsers", () => {
  const post = () => {};
  expect(hasNativeBridge({ chrome: { webview: { postMessage: post } } })).toBe(true);
  expect(hasNativeBridge({ webkit: { messageHandlers: { external: { postMessage: post } } } })).toBe(true);
  expect(hasNativeBridge({ wails: { invoke: post } })).toBe(true);
  expect(hasNativeBridge(undefined)).toBe(false);
  expect(hasNativeBridge({ webkit: { messageHandlers: {} } })).toBe(false);
  expect(hasNativeBridge({ chrome: {} })).toBe(false);
  expect(hasNativeBridge({})).toBe(false);
});

test("reports remote mode and disables native bridge when remote=1 is in the URL", () => {
  const post = () => {};
  const remoteWin = {
    location: { search: "?remote=1&host=vm&folder=%2Fhome%2Fuser%2Fprojekt" },
    webkit: { messageHandlers: { external: { postMessage: post } } },
    wails: { invoke: post },
  };
  expect(isRemoteMode(remoteWin)).toBe(true);
  expect(hasNativeBridge(remoteWin)).toBe(false);
  expect(remoteInfo(remoteWin)).toEqual({ host: "vm", folder: "/home/user/projekt", container: false });
  expect(remoteInfo({ location: { search: "?remote=1&kind=container&host=app&folder=%2Fwork" } })).toEqual({
    host: "app",
    folder: "/work",
    container: true,
  });
  expect(isRemoteMode({ location: { search: "" } })).toBe(false);
  expect(remoteInfo({ location: { search: "" } })).toBeNull();
});
