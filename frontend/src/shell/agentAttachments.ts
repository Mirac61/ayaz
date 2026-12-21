import type { SentFile } from "../agent/thread";
import { fileUri } from "./agent";

// The image of a paste, if it carries one; text pastes fall through to the field.
export const base64 = async (blob: Blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
};

// A path on disk as the link the agent gets: its name, its type when known, a file:// address.
const MIME: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  md: "text/markdown",
  txt: "text/plain",
  log: "text/plain",
  json: "application/json",
  csv: "text/csv",
  yml: "text/yaml",
  yaml: "text/yaml",
  zip: "application/zip",
};

export function linkedFile(path: string): SentFile {
  const name = path.split(/[\\/]/).pop() || path;
  const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  const mimeType = MIME[ext];
  return { uri: fileUri("", path), name, ...(mimeType ? { mimeType } : {}) };
}

// The MIME type of a path when it is an image: those go to the agent as image blocks (with a thumbnail), not as links.
export const imageMime = (path: string): string | undefined => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const mime = MIME[name.slice(name.lastIndexOf(".") + 1).toLowerCase()];
  return mime?.startsWith("image/") ? mime : undefined;
};
