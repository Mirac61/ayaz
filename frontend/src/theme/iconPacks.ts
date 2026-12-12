// The icon packs: what a pack is, how one is read, and which one is in use.
//
// A pack is a file under <config>/icons/<id>/icons.json. It holds three maps of name → [glyph, color]:
// the files (an extension without the dot, or a file name), the folders (a folder name) and the symbols
// (an LSP symbol kind). The editor's own glyphs stay the fallback, so a pack only has to name what it changes.
import { useSyncExternalStore } from "react";

// A glyph and the colour it is drawn in.
export type Icon = [glyph: string, color: string];

// An icon pack as ConfigService.IconPacks reads it: the file, plus the problem Go already found (no file, no JSON).
export interface PackIconFile {
  id: string;
  name?: string;
  version?: string;
  author?: string;
  description?: string;
  problem?: string;
  json?: string;
}

// A pack that can be used: the three maps with the names the editor asks for.
export interface IconPack {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  file: Record<string, Icon>;
  folder: Record<string, Icon>;
  symbol: Record<string, Icon>;
}

export interface InstalledIconPacks {
  packs: Record<string, IconPack>; // id → the pack
  labels: Record<string, string>; // what Settings shows: the "name" from the file, else the id
  problems: Record<string, string>; // id → why the pack is skipped
}

// The LSP symbol kinds 1-26, the names a pack uses for them.
export const SYMBOL_KINDS = [
  "file",
  "module",
  "namespace",
  "package",
  "class",
  "method",
  "property",
  "field",
  "constructor",
  "enum",
  "interface",
  "function",
  "variable",
  "constant",
  "string",
  "number",
  "boolean",
  "array",
  "object",
  "key",
  "null",
  "enum_member",
  "struct",
  "event",
  "operator",
  "type_parameter",
] as const;

const PACK_ID = /^[a-z0-9-]{1,32}$/;
// Every top-level key icons.json may carry. Anything else is a typo and would silently lose glyphs, so it is
// rejected, not ignored.
const PACK_KEYS = ["id", "name", "version", "author", "description", "file", "folder", "symbol"];
// The colours a pack may use: the same notations settings.json accepts.
const COLOR = /^(#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(rgb|hsl)a?\([^()]*\)|transparent)$/i;

const owns = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

// One map of a pack: name → [glyph, color]. A wrong shape is a problem with the pack, not a silent skip.
function parsePart(part: string, where: string, value: unknown): Record<string, Icon> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${where}: "${part}" must be an object of name → [glyph, color]`);
  }
  const out: Record<string, Icon> = Object.create(null);
  for (const [name, icon] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(icon) || icon.length !== 2) {
      throw new Error(`${where}.${part}.${name} must be [glyph, color]`);
    }
    const [glyph, color] = icon;
    if (typeof glyph !== "string" || glyph.length < 1 || glyph.length > 4) {
      throw new Error(`${where}.${part}.${name}: the glyph must be 1-4 characters`);
    }
    if (typeof color !== "string" || !COLOR.test(color)) {
      throw new Error(`${where}.${part}.${name}: the color must be a color like "#7e9cd8"`);
    }
    out[name] = [glyph, color];
  }
  return out;
}

// The installed packs: every pack that can be used, with the ones that cannot kept aside with their problem.
export function parseIconPacks(packs: readonly PackIconFile[]): InstalledIconPacks {
  const out: Record<string, IconPack> = {};
  const labels: Record<string, string> = {};
  const problems: Record<string, string> = {};
  for (const p of packs) {
    const id = p.id;
    if (p.problem) {
      problems[id] = p.problem;
      continue;
    }
    if (!PACK_ID.test(id)) {
      problems[id] = 'the folder name must be 1-32 lowercase letters, digits or "-"';
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(p.json || "");
    } catch {
      problems[id] = "icons.json is not valid JSON";
      continue;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      problems[id] = "icons.json must be an object";
      continue;
    }
    const o = raw as Record<string, unknown>;
    const unknown = Object.keys(o).find((k) => !PACK_KEYS.includes(k));
    if (unknown !== undefined) {
      problems[id] = `icons/${id}/icons.json: unknown key "${unknown}", one of ${PACK_KEYS.join(", ")}`;
      continue;
    }
    if (o.id !== id) {
      problems[id] = `icons/${id}/icons.json: the "id" must be "${id}"`;
      continue;
    }
    const where = `icons/${id}/icons.json`;
    try {
      const file = parsePart("file", where, o.file ?? {});
      const folder = parsePart("folder", where, o.folder ?? {});
      const symbol = parsePart("symbol", where, o.symbol ?? {});
      out[id] = {
        id,
        name: typeof o.name === "string" && o.name.trim() ? o.name.trim() : id,
        version: typeof o.version === "string" ? o.version : "",
        author: typeof o.author === "string" ? o.author : "",
        description: typeof o.description === "string" ? o.description : "",
        file,
        folder,
        symbol,
      };
      labels[id] = out[id].name;
    } catch (e) {
      problems[id] = e instanceof Error ? e.message : String(e);
    }
  }
  return { packs: out, labels, problems };
}

// The packs that are installed, and the one that is in use. The packs live in the module, so the editor's icons can
// ask for them without carrying them around.
let installed: Record<string, IconPack> = Object.create(null);
let installedLabels: Record<string, string> = Object.create(null);
let installedProblems: Record<string, string> = Object.create(null);
let active: IconPack | undefined;
const listeners = new Set<() => void>();

// installIconPacks reads the packs from <config>/icons and remembers them. A pack that cannot be used keeps its
// problem; the pack that was in use stays in use until applyIconPack names another one.
export function installIconPacks(packs: readonly PackIconFile[]): InstalledIconPacks {
  const { packs: usable, labels, problems } = parseIconPacks(packs);
  // Null prototypes: a pack id such as "constructor" must not read Object.prototype through a map lookup.
  installed = Object.assign(Object.create(null), usable);
  installedLabels = Object.assign(Object.create(null), labels);
  installedProblems = Object.assign(Object.create(null), problems);
  return { packs: installed, labels: installedLabels, problems: installedProblems };
}

// The pack that is in use, or undefined when the editor's own glyphs are in use.
export const activeIconPack = (): IconPack | undefined => active;

// What Settings shows for a pack: its name, else its id.
export const iconPackLabels = (): Record<string, string> => installedLabels;

// Why a pack cannot be used, for the ones that cannot.
export const iconPackProblems = (): Record<string, string> => installedProblems;

// The packs that can be used, by id.
export const iconPacks = (): Record<string, IconPack> => installed;

// applyIconPack puts the pack with that name in use. An empty or unknown name falls back to the editor's glyphs.
export function applyIconPack(name: string): void {
  const next = name && owns(installed, name) ? installed[name] : undefined;
  if (next === active) {
    return;
  }
  active = next;
  for (const listener of [...listeners]) {
    listener();
  }
}

// subscribeIconPack tells the caller when the pack in use changes, so the icons on the screen follow.
export function subscribeIconPack(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// useIconPack re-renders the caller when the pack in use changes.
export const useIconPack = (): IconPack | undefined => useSyncExternalStore(subscribeIconPack, activeIconPack, activeIconPack);
