// Removing a theme or icon pack: refuse when a settings.json theme builds on it, and move every setting that names it
// back to its default, so nothing is left pointing at a deleted folder.
import { backend } from "../core/backend";
import { DEFAULTS, setIconPacks, setThemePacks, settings, stripJsonc } from "../core/settings";
import { writeSettings } from "../core/settingsJsonc";
import { installedThemes, isBuiltinTheme, resolveTheme, type ThemeSpec } from "../theme/themes";

type Packs = Awaited<ReturnType<typeof backend.themePacks>>;

// The first settings theme that resolves now but would not without the pack; "" if none. One that is already broken
// cannot get worse.
export function extendedBy(id: string, packs: Packs, own: Record<string, ThemeSpec> = settings().themes): string {
  const before = { ...installedThemes(packs).specs, ...own };
  const after = { ...installedThemes(packs.filter((p) => p.id !== id)).specs, ...own };
  const resolves = (name: string, seen: Record<string, ThemeSpec>) => {
    try {
      resolveTheme(name, seen);
      return true;
    } catch {
      return false;
    }
  };
  return Object.keys(own).find((name) => !resolves(name, after) && resolves(name, before)) ?? "";
}

type Saved = {
  theme?: unknown;
  themeLight?: unknown;
  themeDark?: unknown;
  iconPack?: unknown;
  themes?: Record<string, ThemeSpec>;
};

// The file as written, not validated: it may name a pack that is gone or broken, and still has to be repaired. null: not
// JSON at all, which is not applied and is not rewritten.
function saved(text: string): Saved | null {
  try {
    const value: unknown = JSON.parse(stripJsonc(text));
    return value && typeof value === "object" ? (value as Saved) : null;
  } catch {
    return null;
  }
}

// Read again for every try: a save made meanwhile must neither be overwritten nor leave the dead name behind.
async function repairSettings(kind: "themes" | "icons", id: string) {
  for (let attempt = 1; ; attempt++) {
    const text = await backend.settings();
    const now = saved(text);
    if (!now) {
      return;
    }
    const patch: Record<string, string> = {};
    if (kind === "icons") {
      if (now.iconPack === id) {
        patch.iconPack = DEFAULTS.iconPack;
      }
    } else if (!isBuiltinTheme(id) && !now.themes?.[id]) {
      // a built-in or a settings theme of the same name takes the pack's place
      for (const key of ["theme", "themeLight", "themeDark"] as const) {
        if (now[key] === id) {
          patch[key] = DEFAULTS[key];
        }
      }
    }
    if (!Object.keys(patch).length) {
      return;
    }
    try {
      return await backend.saveSettings(text, writeSettings(text, patch));
    } catch (e) {
      if (attempt === 3) {
        throw e;
      }
    }
  }
}

export async function removeLook(kind: "themes" | "icons", id: string): Promise<void> {
  // The lists are read before the folder goes: a failed read afterwards must not stop the repair.
  if (kind === "themes") {
    const packs = await backend.themePacks();
    // the file's themes: a window without a folder does not reload them
    const file = saved(await backend.settings());
    const name = extendedBy(id, packs, file ? (file.themes ?? {}) : undefined);
    if (name) {
      throw new Error(`Can't remove "${id}": the theme "${name}" in settings.json still extends it.`);
    }
    await backend.removeThemePack(id);
    setThemePacks(packs.filter((p) => p.id !== id));
  } else {
    const packs = await backend.iconPacks();
    await backend.removeIconPack(id);
    setIconPacks(packs.filter((p) => p.id !== id));
  }
  await repairSettings(kind, id);
}
