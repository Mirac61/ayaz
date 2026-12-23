// The installed language packs. Without one, their languages only have colors: no server, formatter, debugger or tests.
// Kept free of CodeMirror, like userServers.ts. Lookups take the first match, like the Go side.
import type { PlatformMap } from "../editor/lspInstall";

export interface LanguagePack {
  id: string;
  problem: string;
  extensions: string[] | null;
  languageId: string;
  // per extension, where languageId is not the one
  languageIds?: Record<string, string | undefined> | null;
  server: string;
  serverCommand: string;
  formatter: string;
  debugger: string;
  tests: string;
  install: Record<string, Record<string, string | undefined> | null | undefined> | null; // program name → install hints
}

let packs: LanguagePack[] = [];

const listeners = new Set<(changed: LanguagePack[]) => void>();

// Told which packs came, went or were updated, by whoever built something from them.
export function onPacksChanged(f: (changed: LanguagePack[]) => void): () => void {
  listeners.add(f);
  return () => void listeners.delete(f);
}

export function setLanguagePacks(all: LanguagePack[]): void {
  const before = packs;
  packs = all.filter((p) => !p.problem);
  const changed = changedPacks(before, packs);
  if (changed.length) {
    listeners.forEach((f) => f(changed));
  }
}

// The packs that came, went or were updated between two lists.
export function changedPacks(before: readonly LanguagePack[], after: readonly LanguagePack[]): LanguagePack[] {
  const only = (a: readonly LanguagePack[], b: readonly LanguagePack[]) => {
    const has = new Set(b.map((p) => JSON.stringify(p)));
    return a.filter((p) => !has.has(JSON.stringify(p)));
  };
  return [...only(before, after), ...only(after, before)];
}

const covering = (ext: string) => packs.filter((p) => p.extensions?.includes(ext));

export const hasPackFor = (ext: string) => covering(ext).length > 0;

export const packServerFor = (ext: string): [lang: string, server: string] | undefined => {
  const p = covering(ext).find((p) => p.server);
  return p && [p.languageIds?.[ext] ?? p.languageId, p.server];
};

export const packFormatter = (ext: string): string | undefined => covering(ext).find((p) => p.formatter)?.formatter;

export const packServerCommand = (server: string): string | undefined => packs.find((p) => p.server === server)?.serverCommand;

export const packInstall = (program: string): PlatformMap | undefined => {
  const install = packs.find((p) => p.install && Object.prototype.hasOwnProperty.call(p.install, program))?.install;
  return install?.[program] ?? undefined;
};

// ext narrows it to a pack for that file; without one (a launch configuration) any pack with the adapter counts.
export const packDebugger = (adapter: string, ext?: string) =>
  (ext === undefined ? packs : covering(ext)).some((p) => p.debugger === adapter);
export const packTests = (adapter: string) => packs.some((p) => p.tests === adapter);
