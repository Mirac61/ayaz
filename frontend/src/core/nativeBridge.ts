export interface RemoteInfo {
  host: string;
  folder: string;
  container: boolean;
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
    container: params.get("kind") === "container",
  };
}

// Extracts the local tunnel-control URL (used to trigger SSH reconnect after timeout) when present.
// Only accepts loopback http://127.0.0.1:<port>/retry?token=... URLs to prevent SSRF via crafted links.
export function remoteControlURL(w: unknown = typeof window !== "undefined" ? window : undefined): string {
  if (!isRemoteMode(w)) {
    return "";
  }
  const raw = new URLSearchParams(locationSearch(w)).get("ctrl") ?? "";
  if (!raw) {
    return "";
  }
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" || u.hostname !== "127.0.0.1" || u.pathname !== "/retry" || !u.searchParams.get("token")) {
      return "";
    }
    return u.toString();
  } catch {
    return "";
  }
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
