// The "Browse" tab of Settings > Themes: the ayaz-packs catalogue as a list beside the preview panel. A click
// selects a pack, the panel then paints the installed theme (or the pack's own picture while it is not installed).
// Go checks every download against the catalogue's sha256 before a pack folder is touched; this side only shows
// progress and the state it reads back from the installed packs.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, RefreshCw, Search, Trash2 } from "lucide-react";
import { backend, type CatalogPack } from "../core/backend";
import type { PackIconFile } from "../theme/iconPacks";
import type { PackThemeFile } from "../theme/themes";
import "./packCatalog.css";

type Kind = "themes" | "icons";

const key = (kind: string, id: string) => `${kind}/${id}`;

// What a row offers: install it, update it, or nothing because it is in and current.
function rowAction(row: CatalogPack, installed: Map<string, string>): "installed" | "update" | "install" {
  const local = installed.get(row.id);
  if (local === undefined) {
    return "install";
  }
  if (local && row.version && local !== row.version) {
    return "update";
  }
  return "installed";
}

// Sizes as the catalogue reports them: whole kilobytes, so a 789-byte theme does not read as "0 KB".
export function formatBytes(n: number): string {
  if (n >= 1 << 20) {
    return `${(n / (1 << 20)).toFixed(1)} MB`;
  }
  if (n >= 1 << 10) {
    return `${Math.round(n / (1 << 10))} KB`;
  }
  return `${n} B`;
}

// The panel for a pack the app has not installed: the catalogue's own picture and what it is. The row's Install
// button does the work; once the folder is there, the ordinary theme preview takes the panel over.
export function CataloguePane({ row }: { row: CatalogPack | null }) {
  return (
    <section className="tg-main pc-pane" aria-label="Selected catalogue pack">
      <header className="tg-preview-head">
        <div className="tg-preview-copy">
          <h2>{row?.name || "Catalogue"}</h2>
          <p>
            {row
              ? [row.version && `v${row.version}`, row.author, row.kind === "themes" ? "Theme" : "Icon pack"]
                  .filter(Boolean)
                  .join(" · ")
              : "Pick a pack on the left"}
          </p>
        </div>
      </header>
      <div className="pc-pane-body">
        {row?.preview?.url ? <img className="pc-pane-picture" src={row.preview.url} alt={`${row.name} preview`} /> : null}
        <p className="pc-pane-text">
          {row?.description ??
            "The catalogue lists themes and icon packs from the ayaz-packs repository. A click on a card shows what it looks like."}
        </p>
        {row && (
          <p className="pc-pane-note">
            {row.kind === "themes"
              ? "Install it to see the full app preview, then use it from the Themes tab."
              : "Install it, then pick it in the Icon packs tab."}
          </p>
        )}
      </div>
    </section>
  );
}

export function PackCatalog({
  themes,
  icons,
  selected,
  onSelect,
  onInstalled,
  onRemoved,
}: {
  themes: PackThemeFile[]; // the installed theme folders, what the catalogue is compared against
  icons: PackIconFile[];
  selected: string; // the id the preview panel shows
  onSelect(row: CatalogPack): void;
  onInstalled(kind: Kind): void; // the caller reads the pack folders again, so both lists show the new pack
  onRemoved(id: string): void; // a removed pack may still be named in settings.json; the caller fixes that
}) {
  const [catalog, setCatalog] = useState<{ themes: CatalogPack[]; icons: CatalogPack[] } | null>(null);
  const [error, setError] = useState("");
  const [kind, setKind] = useState<Kind>("themes");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<Record<string, true>>({});
  const [progress, setProgress] = useState<Record<string, { written: number; total: number }>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [removing, setRemoving] = useState<string | null>(null);

  // The catalogue is read once on mount and again on Retry; the pack folders arrive from the caller, which reads
  // them after every install and removal.
  const read = useCallback(() => {
    setError("");
    setCatalog(null);
    void backend.packCatalog().then(
      (c) => setCatalog({ themes: c.themes, icons: c.icons }),
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );
  }, []);
  useEffect(read, [read]);

  // One subscription for the whole list: the event names the pack, so a row only shows its own bar.
  useEffect(
    () =>
      backend.onPackProgress((p) => {
        setProgress((m) => ({ ...m, [key(p.kind, p.id)]: { written: p.written, total: p.total } }));
      }),
    [],
  );

  const installed = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of kind === "themes" ? themes : icons) {
      m.set(p.id, p.version ?? "");
    }
    return m;
  }, [kind, themes, icons]);

  const all = useMemo(() => (catalog ? (kind === "themes" ? catalog.themes : catalog.icons) : []), [catalog, kind]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return all;
    }
    return all.filter(
      (r) => r.name.toLowerCase().includes(q) || r.id.includes(q) || (r.description ?? "").toLowerCase().includes(q),
    );
  }, [all, query]);

  const install = async (row: CatalogPack) => {
    const k = key(kind, row.id);
    if (busy[k]) {
      return;
    }
    setFailed((m) => ({ ...m, [k]: "" }));
    setBusy((m) => ({ ...m, [k]: true }));
    try {
      await backend.installPack(kind, row.id);
      onInstalled(kind);
    } catch (e) {
      setFailed((m) => ({ ...m, [k]: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy((m) => {
        const next = { ...m };
        delete next[k];
        return next;
      });
      setProgress((m) => {
        const next = { ...m };
        delete next[k];
        return next;
      });
    }
  };

  const remove = async (row: CatalogPack) => {
    if (removing) {
      return;
    }
    setRemoving(row.id);
    try {
      await (kind === "themes" ? backend.removeThemePack(row.id) : backend.removeIconPack(row.id));
      onRemoved(row.id);
      onInstalled(kind);
    } catch (e) {
      setFailed((m) => ({ ...m, [key(kind, row.id)]: e instanceof Error ? e.message : String(e) }));
    } finally {
      setRemoving(null);
    }
  };

  return (
    <aside className="tg-side pc-side" aria-label="Pack catalogue">
      <div className="pc-head">
        <div className="pc-kinds" role="tablist" aria-label="Catalogue">
          {(["themes", "icons"] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={kind === k} className="pc-kind" onClick={() => setKind(k)}>
              {k === "themes" ? "Themes" : "Icons"}
              {catalog && <span className="pc-kind-count">{catalog[k].length}</span>}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="pc-retry"
          onClick={read}
          disabled={!error && !catalog}
          title="Read the catalogue again"
          aria-label="Refresh the catalogue"
        >
          <RefreshCw size={14} aria-hidden />
        </button>
      </div>

      <label className="tg-search pc-search">
        <Search size={14} aria-hidden />
        <input
          type="search"
          placeholder="Search the catalogue"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search the catalogue"
        />
      </label>

      {error && (
        <p className="pc-error" role="alert">
          {error}
          <button type="button" className="settings-btn" onClick={read}>
            Retry
          </button>
        </p>
      )}

      {!catalog && !error && <p className="pc-note">Reading the catalogue…</p>}

      {catalog && (
        <div className="tg-list" role="listbox" aria-label={kind === "themes" ? "Theme catalogue" : "Icon pack catalogue"}>
          {rows.map((row) => {
            const k = key(kind, row.id);
            const state = rowAction(row, installed);
            const p = progress[k];
            const percent = p && p.total > 0 ? Math.min(100, Math.round((p.written / p.total) * 100)) : 0;
            const problem = failed[k];
            return (
              <div
                key={row.id}
                role="option"
                aria-selected={selected === row.id}
                data-state={state}
                tabIndex={selected === row.id ? 0 : -1}
                className="tg-row pc-row"
                onClick={() => onSelect(row)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelect(row);
                  }
                }}
              >
                {row.preview?.url ? (
                  <img className="tg-swatch pc-thumb" src={row.preview.url} alt="" loading="lazy" />
                ) : (
                  <span className="tg-swatch pc-thumb" aria-hidden />
                )}
                <span className="tg-text">
                  <span className="tg-name">{row.name || row.id}</span>
                  <span className={problem ? "tg-problem" : "tg-meta"}>
                    {problem || `${row.version ? `v${row.version}` : ""}${row.author ? ` · ${row.author}` : ""}`}
                  </span>
                  {busy[k] && (
                    <span
                      className="pc-progress"
                      role="progressbar"
                      aria-label={`Downloading ${row.name || row.id}`}
                      aria-valuenow={percent}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <span className="pc-progress-bar" style={{ width: `${percent}%` }} />
                      <span className="pc-progress-label">
                        {p?.total ? `${percent}% of ${formatBytes(p.total)}` : "Downloading…"}
                      </span>
                    </span>
                  )}
                </span>
                <span className={`pc-state ${state}`}>{state === "installed" ? "Installed" : ""}</span>
                {state !== "installed" && (
                  <button
                    type="button"
                    className="pc-install"
                    disabled={!!busy[k]}
                    aria-label={`${state === "update" ? "Update" : "Install"} ${row.name || row.id}`}
                    title={state === "update" ? "Update this pack" : "Install this pack"}
                    onClick={(e) => {
                      e.stopPropagation();
                      void install(row);
                    }}
                  >
                    <Download size={14} aria-hidden />
                  </button>
                )}
                {state !== "install" && (
                  <button
                    type="button"
                    className="pc-remove"
                    disabled={removing === row.id}
                    aria-label={`Remove ${row.name || row.id}`}
                    title="Remove this pack"
                    onClick={(e) => {
                      e.stopPropagation();
                      void remove(row);
                    }}
                  >
                    <Trash2 size={14} aria-hidden />
                  </button>
                )}
              </div>
            );
          })}
          {rows.length === 0 && <p className="pc-note">Nothing matches “{query}”.</p>}
        </div>
      )}

      {catalog && (
        <div className="tg-list-foot">
          <span>
            {rows.length} of {all.length}
          </span>
          <span className="tg-key-help">
            <kbd>↵</kbd> show
          </span>
        </div>
      )}
    </aside>
  );
}
