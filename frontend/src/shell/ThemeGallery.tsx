import { useEffect, useState } from "react";
import { Check, Search, Trash2 } from "lucide-react";
import { backend } from "../core/backend";
import { availableThemes, setThemePacks, settings, themeList, themeName, themeSpecs, type ThemeEntry } from "../core/settings";
import { DEFAULT_THEME, installedThemes, isBuiltinTheme, resolveTheme } from "../theme/themes";
import "./themeGallery.css";

// The installed themes: search, pick, apply, remove. The preview of the window comes with its own commit.
export function ThemeGallery({
  value,
  onPick,
  onRemoved,
}: {
  value: string; // the theme settings.json names
  onPick(id: string): void;
  onRemoved(id: string): void; // the pack folder is gone; the caller fixes the draft if it named it
}) {
  const [packs, setPacks] = useState<Awaited<ReturnType<typeof backend.themePacks>>>([]);
  const [sel, setSel] = useState(value);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState<string | null>(null); // the pack a Remove click is asking about

  // The installed packs are the gallery's data: read once, and again after a removal.
  useEffect(() => {
    let live = true;
    void backend.themePacks().then(
      (p) => {
        if (live) {
          setThemePacks(p);
          setPacks(p);
        }
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);

  // Derived on every render: a settings.json theme added while the page is open must reach the list without a remount.
  const entries = themeList();
  useEffect(() => {
    setSel(value);
  }, [value]);
  useEffect(() => {
    if (!entries.some((e) => e.id === sel)) {
      setSel(value);
    }
  }, [entries, sel, value]);
  useEffect(() => {
    if (pending && !entries.some((e) => e.id === pending)) {
      setPending(null); // the pack is already gone; nothing left to ask about
    }
  }, [entries, pending]);

  const strip = (id: string) => {
    try {
      const t = resolveTheme(id, themeSpecs());
      return {
        background: `linear-gradient(90deg, ${t.ui.bg0} 0 20%, ${t.ui.bg1} 20% 40%, ${t.ui.fg1} 40% 60%, ${t.ui.accent} 60% 80%, ${t.syntax.keyword} 80% 100%)`,
      };
    } catch {
      return {};
    }
  };
  const meta = (t: ThemeEntry) => {
    if (t.pack) {
      const p = packs.find((x) => x.id === t.id);
      return p?.author ? `${p.author} · v${p.version ?? "?"}` : "Pack";
    }
    // A theme from settings.json's "themes" is not a built-in, even though it is not a pack either.
    return isBuiltinTheme(t.id) ? "Built-in" : "settings.json";
  };

  // A saved settings theme may extend the pack; deleting the folder would break that theme (and the settings file
  // on the next start), so refuse before anything is removed.
  const canRemove = (id: string) => {
    const { specs } = installedThemes(packs.filter((p) => p.id !== id));
    const known = { ...specs, ...settings().themes };
    for (const name of Object.keys(settings().themes)) {
      resolveTheme(name, known);
    }
  };

  const remove = async (id: string) => {
    setPending(null);
    setError("");
    try {
      canRemove(id);
    } catch {
      setError(`Can't remove "${id}": a theme in settings.json still extends it.`);
      return;
    }
    try {
      await backend.removeThemePack(id);
      const remaining = packs.filter((p) => p.id !== id);
      // The folder is gone: complete the local removal and tell Settings before any refresh can fail.
      setThemePacks(remaining);
      setPacks(remaining);
      const still = availableThemes();
      if (!still.includes(sel)) {
        setSel(still.includes(value) ? value : DEFAULT_THEME);
      }
      onRemoved(id);
      try {
        const next = await backend.themePacks();
        setThemePacks(next);
        setPacks(next);
      } catch {
        /* the folder is gone; the next start lists it anew */
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const use = (id: string) => onPick(id);
  const shown = entries.filter((e) => `${e.label} ${e.id}`.toLowerCase().includes(query.trim().toLowerCase()));
  // Only a row the search still shows can be used; a filtered-out selection must not leave *Use theme* armed.
  const chosen = shown.find((e) => e.id === sel);
  const canUse = !!chosen && !chosen.problem;
  // When the selection is filtered out, the first visible row keeps the list in the tab order.
  const tabStop = chosen ? sel : shown[0]?.id;
  const applied = themeName(); // the check marks the theme in use, not the draft the form is holding

  const onRowKey = (e: React.KeyboardEvent, t: ThemeEntry) => {
    if (e.target !== e.currentTarget) {
      return; // the Remove button keeps its own keys
    }
    if (e.key === "Enter" && !t.problem) {
      use(t.id);
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const el = e.currentTarget as HTMLElement;
      const rows = [...(el.parentElement?.querySelectorAll<HTMLElement>(".tg-row") ?? [])];
      rows[rows.indexOf(el) + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
    }
  };

  return (
    <div className="tg">
      <div className="tg-head">
        <span className="tg-count">{entries.length} themes installed</span>
        <button type="button" className="settings-btn save" disabled={!canUse} onClick={() => use(sel)}>
          Use theme
        </button>
      </div>

      <aside className="tg-side" aria-label="Installed themes">
        <label className="tg-search">
          <Search aria-hidden />
          <input
            type="search"
            aria-label="Search themes"
            placeholder="Search themes"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className="tg-list" role="listbox" aria-label="Themes">
          {shown.map((t) => (
            <div
              key={t.id}
              role="option"
              aria-selected={sel === t.id}
              tabIndex={t.id === tabStop ? 0 : -1}
              className={t.problem ? "tg-row broken" : "tg-row"}
              onFocus={() => setSel(t.id)}
              onClick={() => setSel(t.id)}
              onDoubleClick={() => !t.problem && use(t.id)}
              onKeyDown={(e) => onRowKey(e, t)}
            >
              <span className="tg-swatch" style={strip(t.id)} aria-hidden />
              <span className="tg-text">
                <span className="tg-name">{t.label}</span>
                <span className={t.problem ? "tg-problem" : t.note ? "tg-note" : "tg-meta"}>
                  {t.problem ?? t.note ?? meta(t)}
                </span>
              </span>
              {t.id === applied && <Check className="tg-check" aria-label="In use" />}
              {t.pack && (
                <button
                  type="button"
                  className="tg-remove"
                  aria-label={`Remove ${t.label}`}
                  title="Remove this pack"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPending(t.id); // deleting a hand-built pack is permanent, so ask first
                  }}
                >
                  <Trash2 />
                </button>
              )}
            </div>
          ))}
          {!shown.length && <p className="tg-none">No theme matches this search</p>}
        </div>
        {pending && (
          <div className="tg-confirm" role="alertdialog" aria-label="Remove pack">
            <span className="tg-confirm-text">
              Remove “{entries.find((e) => e.id === pending)?.label ?? pending}”? This deletes the pack folder for good.
            </span>
            <button type="button" className="settings-btn save" onClick={() => void remove(pending)}>
              Remove
            </button>
            <button type="button" className="settings-btn" onClick={() => setPending(null)}>
              Cancel
            </button>
          </div>
        )}
        {error && (
          <p className="tg-error" role="alert">
            {error}
          </p>
        )}
      </aside>
    </div>
  );
}
