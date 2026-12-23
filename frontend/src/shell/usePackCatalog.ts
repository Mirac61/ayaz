// The ayaz-packs catalogue as the marketplace needs it: every kind, and for all but languages one install
// at a time with its progress and the state a row shows. Go checks every download against the catalogue's sha256 before a pack folder is touched; this
// hook only keeps what a row renders.
import { useCallback, useEffect, useMemo, useState } from "react";
import { backend, type CatalogPack } from "../core/backend";

export type PackKind = "themes" | "icons" | "plugins";

export const rowKey = (kind: string, id: string) => `${kind}/${id}`;

// An install outlives the page that started it: a gallery mounted meanwhile picks it up from here.
const running = new Map<string, Promise<void>>();

export interface PackCatalogState {
  themes: CatalogPack[];
  icons: CatalogPack[];
  languages: CatalogPack[];
  plugins: CatalogPack[];
  error: string; // why the catalogue could not be read; "" while it is there
  loading: boolean;
  reload: () => void;
  // done: also after a failure
  install(kind: PackKind, id: string, done: () => void, sha256?: string): void;
  busy: Record<string, true>; // rowKey -> downloading
  progress: Record<string, { written: number; total: number }>;
  failed: Record<string, string>; // rowKey -> why that install failed
  resumed: number; // counts installs from an earlier mount that finished; the pack lists are stale then
}

export function usePackCatalog(): PackCatalogState {
  const [catalog, setCatalog] = useState<Pick<PackCatalogState, "themes" | "icons" | "languages" | "plugins"> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<Record<string, true>>({});
  const [progress, setProgress] = useState<Record<string, { written: number; total: number }>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});

  const [resumed, setResumed] = useState(0);

  const reload = useCallback(() => {
    setError("");
    setCatalog(null); // loading again, not "nothing to offer"
    void backend.packCatalog().then(
      (c) => setCatalog({ themes: c.themes, icons: c.icons, languages: c.languages, plugins: c.plugins }),
      (e: unknown) => {
        setCatalog({ themes: [], icons: [], languages: [], plugins: [] });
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

  const follow = useCallback((k: string, job: Promise<void>, done: () => void) => {
    setBusy((m) => ({ ...m, [k]: true }));
    const clear = () => {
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
    };
    void job.then(
      () => {
        clear();
        done();
      },
      (e: unknown) => {
        clear();
        setFailed((m) => ({ ...m, [k]: e instanceof Error ? e.message : String(e) }));
        done();
      },
    );
  }, []);

  useEffect(() => running.forEach((job, k) => follow(k, job, () => setResumed((n) => n + 1))), [follow]);

  const install = useCallback(
    (kind: PackKind, id: string, done: () => void, sha256 = "") => {
      const k = rowKey(kind, id);
      setFailed((m) => (m[k] ? { ...m, [k]: "" } : m));
      // a plugin installs only the file the confirmation showed; themes and icons have no confirmation
      const job = kind === "plugins" ? backend.installPlugin(id, sha256) : backend.installPack(kind, id);
      running.set(k, job);
      const forget = () => void running.delete(k);
      void job.then(forget, forget);
      follow(k, job, done);
    },
    [follow],
  );

  return useMemo(
    () => ({
      themes: catalog?.themes ?? [],
      icons: catalog?.icons ?? [],
      languages: catalog?.languages ?? [],
      plugins: catalog?.plugins ?? [],
      error,
      loading: catalog === null && !error,
      reload,
      install,
      busy,
      progress,
      failed,
      resumed,
    }),
    [catalog, error, reload, install, busy, progress, failed, resumed],
  );
}
