import { expect, test } from "vitest";
import { hasNativeBridge, isRemoteMode, remoteControlURL, remoteInfo } from "../nativeBridge";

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

test("remoteControlURL only accepts loopback /retry URLs with a token", () => {
  const valid = "http://127.0.0.1:43210/retry?token=abc123";
  expect(remoteControlURL({ location: { search: `?remote=1&ctrl=${encodeURIComponent(valid)}` } })).toBe(valid);
  // Reject non-remote mode
  expect(remoteControlURL({ location: { search: `?ctrl=${encodeURIComponent(valid)}` } })).toBe("");
  // Reject external host, wrong path, https, missing token
  for (const bad of [
    "https://evil.example/retry?token=abc",
    "http://localhost:43210/retry?token=abc",
    "http://127.0.0.1:9222/json?token=abc",
    "http://127.0.0.1:43210/retry",
    "not-a-url",
  ]) {
    expect(remoteControlURL({ location: { search: `?remote=1&ctrl=${encodeURIComponent(bad)}` } })).toBe("");
  }
});
