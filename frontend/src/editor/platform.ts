import { isMac } from "../core/keymap";

// Kept free of the LSP client: main.tsx hands the backend's platform in before any editor exists.
export type PlatformId = "darwin" | "windows" | "linux-arch" | "linux-debian" | "linux-fedora" | "linux";

export function detectFrontendPlatform(): PlatformId {
  if (typeof navigator === "undefined") {
    return isMac ? "darwin" : "linux";
  }
  if (/Win/i.test(navigator.platform) || /Windows/i.test(navigator.userAgent)) {
    return "windows";
  }
  if (/Mac/i.test(navigator.platform) || /Macintosh/i.test(navigator.userAgent)) {
    return "darwin";
  }
  return "linux";
}

let activePlatform: PlatformId = detectFrontendPlatform();

export function setPlatform(p: string) {
  if (p === "darwin" || p === "windows" || p === "linux-arch" || p === "linux-debian" || p === "linux-fedora" || p === "linux") {
    activePlatform = p;
  } else if (p.startsWith("linux")) {
    activePlatform = "linux";
  }
}

export const currentPlatform = (): PlatformId => activePlatform;
