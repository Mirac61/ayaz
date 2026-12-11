import { useEffect, useMemo, useState } from "react";
import { Check, Search, Trash2 } from "lucide-react";
import { backend } from "../core/backend";
import { setThemePacks, themeList, themeSpecs, type ThemeEntry } from "../core/settings";
import { DEFAULT_THEME, resolveTheme } from "../theme/themes";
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

  const entries = useMemo(() => themeList(), [packs]);
  useEffect(() => {
    setSel(value);
  }, [value]);
  useEffect(() => {
    if (!entries.some((e) => e.id === sel)) {
      setSel(value);
    }
  }, [entries, sel, value]);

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
    if (!t.pack) {
      return "Built-in";
    }
    const p = packs.find((x) => x.id === t.id);
    return p?.author ? `${p.author} · v${p.version ?? "?"}` : "Pack";
  };

  const remove = async (id: string) => {
    try {
      await backend.removeThemePack(id);
      const next = await backend.themePacks();
      setThemePacks(next);
      setPacks(next);
      if (sel === id) {
        setSel(value === id ? DEFAULT_THEME : value);
      }
      onRemoved(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const use = (id: string) => onPick(id);
  const shown = entries.filter((e) => `${e.label} ${e.id}`.toLowerCase().includes(query.trim().toLowerCase()));
  const chosen = entries.find((e) => e.id === sel);
  const canUse = !!chosen && !chosen.problem;

  const onRowKey = (e: React.KeyboardEvent, t: ThemeEntry) => {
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
              tabIndex={sel === t.id ? 0 : -1}
              className={t.problem ? "tg-row broken" : "tg-row"}
              onFocus={() => setSel(t.id)}
              onClick={() => setSel(t.id)}
              onDoubleClick={() => !t.problem && use(t.id)}
              onKeyDown={(e) => onRowKey(e, t)}
            >
              <span className="tg-swatch" style={strip(t.id)} aria-hidden />
              <span className="tg-text">
                <span className="tg-name">{t.label}</span>
                <span className={t.problem ? "tg-problem" : "tg-meta"}>{t.problem ?? meta(t)}</span>
              </span>
              {t.id === value && <Check className="tg-check" aria-label="In use" />}
              {t.pack && (
                <button
                  type="button"
                  className="tg-remove"
                  aria-label={`Remove ${t.label}`}
                  title="Remove this pack"
                  onClick={(e) => {
                    e.stopPropagation();
                    void remove(t.id);
                  }}
                >
                  <Trash2 />
                </button>
              )}
            </div>
          ))}
          {!shown.length && <p className="tg-none">No theme matches this search</p>}
        </div>
        {error && (
          <p className="tg-error" role="alert">
            {error}
          </p>
        )}
      </aside>
    </div>
  );
}
