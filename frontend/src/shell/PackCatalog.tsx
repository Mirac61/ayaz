// The "Browse" tab of Settings > Themes: the ayaz-packs catalogue, downloaded into the pack folders on a click.
// The bytes are checked by Go against the catalogue's sha256 before a pack folder is touched, so this side only shows
// progress and the state it read back from the installed packs.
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

export function PackCatalog({
  themes,
  icons,
  onInstalled,
  onRemoved,
}: {
  themes: PackThemeFile[]; // the installed theme folders, what the catalogue is compared against
  icons: PackIconFile[];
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

  const rows = useMemo(() => {
    const all = catalog ? (kind === "themes" ? catalog.themes : catalog.icons) : [];
    const q = query.trim().toLowerCase();
    if (!q) {
      return all;
    }
    return all.filter(
      (r) => r.name.toLowerCase().includes(q) || r.id.includes(q) || (r.description ?? "").toLowerCase().includes(q),
    );
  }, [catalog, kind, query]);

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
    <div className="pc">
      <div className="pc-head">
        <div className="pc-kinds" role="tablist" aria-label="Catalogue">
          {(["themes", "icons"] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={kind === k} className="pc-kind" onClick={() => setKind(k)}>
              {k === "themes" ? "Themes" : "Icon packs"}
              {catalog && <span className="pc-kind-count">{catalog[k].length}</span>}
            </button>
          ))}
        </div>
        <label className="pc-search">
          <Search size={14} aria-hidden />
          <input
            type="search"
            placeholder="Search the catalogue"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search the catalogue"
          />
        </label>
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

      {error && (
        <p className="pc-error" role="alert">
          The catalogue could not be read: {error}
          <button type="button" className="settings-btn" onClick={read}>
            Retry
          </button>
        </p>
      )}

      {!catalog && !error && <p className="pc-note">Reading the catalogue…</p>}

      {catalog && (
        <div className="pc-grid" role="list" aria-label={kind === "themes" ? "Theme catalogue" : "Icon pack catalogue"}>
          {rows.map((row) => {
            const k = key(kind, row.id);
            const state = rowAction(row, installed);
            const p = progress[k];
            const percent = p && p.total > 0 ? Math.min(100, Math.round((p.written / p.total) * 100)) : 0;
            const problem = failed[k];
            return (
              <div key={row.id} className="pc-card" role="listitem" data-state={state}>
                {row.preview?.url ? (
                  <img className="pc-thumb" src={row.preview.url} alt="" loading="lazy" />
                ) : (
                  <div className="pc-thumb pc-thumb-empty" aria-hidden />
                )}
                <div className="pc-copy">
                  <div className="pc-title">
                    <span className="pc-name">{row.name || row.id}</span>
                    {state === "installed" && <span className="pc-badge">Installed</span>}
                    {state === "update" && <span className="pc-badge update">Update</span>}
                  </div>
                  <div className="pc-meta">
                    {[row.version && `v${row.version}`, row.author, row.description].filter(Boolean).join(" · ")}
                  </div>
                  {busy[k] && (
                    <div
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
                    </div>
                  )}
                  {problem && (
                    <p className="pc-row-error" role="alert">
                      {problem}
                    </p>
                  )}
                </div>
                <div className="pc-actions">
                  {state !== "installed" && (
                    <button
                      type="button"
                      className="settings-btn save pc-install"
                      disabled={!!busy[k]}
                      onClick={() => void install(row)}
                      aria-label={`${state === "update" ? "Update" : "Install"} ${row.name || row.id}`}
                    >
                      <Download size={14} aria-hidden />
                      {state === "update" ? "Update" : "Install"}
                    </button>
                  )}
                  {state !== "install" && (
                    <button
                      type="button"
                      className="pc-remove"
                      disabled={removing === row.id}
                      onClick={() => void remove(row)}
                      title="Remove this pack"
                      aria-label={`Remove ${row.name || row.id}`}
                    >
                      <Trash2 size={14} aria-hidden />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {rows.length === 0 && <p className="pc-note">Nothing matches “{query}”.</p>}
        </div>
      )}
    </div>
  );
}

// Sizes as the catalogue reports them: whole kilobytes, so a 789-byte theme does not read as "0 KB".
function formatBytes(n: number): string {
  if (n >= 1 << 20) {
    return `${(n / (1 << 20)).toFixed(1)} MB`;
  }
  if (n >= 1 << 10) {
    return `${Math.round(n / (1 << 10))} KB`;
  }
  return `${n} B`;
}
