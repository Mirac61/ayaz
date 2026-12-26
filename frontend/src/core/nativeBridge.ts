export interface RemoteInfo {
  host: string;
  folder: string;
}

function locationSearch(w: unknown): string {
  const loc = (w as { location?: { search?: string } } | undefined)?.location;
  return typeof loc?.search === "string" ? loc.search : "";
}

// Whether the page was opened in SSH remote mode (?remote=1&host=...&folder=...).
export function isRemoteMode(w: unknown = typeof window !== "undefined" ? window : undefined): boolean {
  const search = locationSearch(w);
  if (!search) {
    return false;
  }
  const params = new URLSearchParams(search);
  const flag = params.get("remote");
  return flag === "1" || flag === "true";
}

// Extracts remote host and folder from the URL query parameters when in remote mode.
export function remoteInfo(w: unknown = typeof window !== "undefined" ? window : undefined): RemoteInfo | null {
  if (!isRemoteMode(w)) {
    return null;
  }
  const params = new URLSearchParams(locationSearch(w));
  return {
    host: params.get("host") ?? "",
    folder: params.get("folder") ?? "",
  };
}

// Extracts the local tunnel-control URL (used to trigger SSH reconnect after timeout) when present.
export function remoteControlURL(w: unknown = typeof window !== "undefined" ? window : undefined): string {
  if (!isRemoteMode(w)) {
    return "";
  }
  const params = new URLSearchParams(locationSearch(w));
  return params.get("ctrl") ?? "";
}

// Whether the page runs inside Ayaz's own window (WebView2, WKWebView, WebKitGTK), the same check the Wails runtime
// makes before it talks to Go. Without one (or in remote mode) the page uses the server build's HTTP/WebSocket streams.
export function hasNativeBridge(w: unknown): boolean {
  if (isRemoteMode(w)) {
    return false;
  }
  const g = w as {
    chrome?: { webview?: { postMessage?: unknown } };
    webkit?: { messageHandlers?: { external?: { postMessage?: unknown } } };
    wails?: { invoke?: unknown };
  };
  return !!(g?.chrome?.webview?.postMessage || g?.webkit?.messageHandlers?.external?.postMessage || g?.wails?.invoke);
}
