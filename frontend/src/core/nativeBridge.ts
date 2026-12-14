// Whether the page runs inside Ayaz's own window (WebView2, WKWebView, WebKitGTK), the same check the Wails runtime
// makes before it talks to Go. Without one the page is the server build in a browser.
export function hasNativeBridge(w: unknown): boolean {
  const g = w as {
    chrome?: { webview?: { postMessage?: unknown } };
    webkit?: { messageHandlers?: { external?: { postMessage?: unknown } } };
    wails?: { invoke?: unknown };
  };
  return !!(g?.chrome?.webview?.postMessage || g?.webkit?.messageHandlers?.external?.postMessage || g?.wails?.invoke);
}
