// The ayaz-packs catalogue as the Themes page needs it: both kinds, one install at a time with its progress, and the
// state a row shows. Go checks every download against the catalogue's sha256 before a pack folder is touched; this
// hook only keeps what a row renders.
import { useCallback, useEffect, useMemo, useState } from "react";
import { backend, type CatalogPack } from "../core/backend";

export type PackKind = "themes" | "icons";

export const rowKey = (kind: string, id: string) => `${kind}/${id}`;

export interface PackCatalogState {
  themes: CatalogPack[];
  icons: CatalogPack[];
  error: string; // why the catalogue could not be read; "" while it is there
  loading: boolean;
  reload: () => void;
  install(kind: PackKind, id: string, done: () => void): void;
  busy: Record<string, true>; // rowKey -> downloading
  progress: Record<string, { written: number; total: number }>;
  failed: Record<string, string>; // rowKey -> why that install failed
}

export function usePackCatalog(): PackCatalogState {
  const [catalog, setCatalog] = useState<{ themes: CatalogPack[]; icons: CatalogPack[] } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<Record<string, true>>({});
  const [progress, setProgress] = useState<Record<string, { written: number; total: number }>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});

  const reload = useCallback(() => {
    setError("");
    void backend.packCatalog().then(
      (c) => setCatalog({ themes: c.themes, icons: c.icons }),
      (e: unknown) => {
        setCatalog({ themes: [], icons: [] });
        setError(e instanceof Error ? e.message : String(e));
      },
    );
  }, []);
  useEffect(reload, [reload]);

  // One subscription for every row: the event names the pack, so only that row paints a bar.
  useEffect(
    () =>
      backend.onPackProgress((p) => {
        setProgress((m) => ({ ...m, [rowKey(p.kind, p.id)]: { written: p.written, total: p.total } }));
      }),
    [],
  );

  const install = useCallback((kind: PackKind, id: string, done: () => void) => {
    const k = rowKey(kind, id);
    setFailed((m) => (m[k] ? { ...m, [k]: "" } : m));
    setBusy((m) => ({ ...m, [k]: true }));
    void backend.installPack(kind, id).then(
      () => {
        clear(k);
        done();
      },
      (e: unknown) => {
        clear(k);
        setFailed((m) => ({ ...m, [k]: e instanceof Error ? e.message : String(e) }));
      },
    );
    function clear(key: string) {
      setBusy((m) => {
        const next = { ...m };
        delete next[key];
        return next;
      });
      setProgress((m) => {
        const next = { ...m };
        delete next[key];
        return next;
      });
    }
  }, []);

  return useMemo(
    () => ({
      themes: catalog?.themes ?? [],
      icons: catalog?.icons ?? [],
      error,
      loading: catalog === null && !error,
      reload,
      install,
      busy,
      progress,
      failed,
    }),
    [catalog, error, reload, install, busy, progress, failed],
  );
}
