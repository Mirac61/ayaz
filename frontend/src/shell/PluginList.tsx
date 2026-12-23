// Settings → Plugins: the plugins of the catalogue and of the plugin folder, with install, update, remove and reload.
import { useCallback, useEffect, useRef, useState } from "react";
import { backend, type CatalogPack } from "../core/backend";
import { errText } from "./commands/context";
import { Confirm } from "./LanguagePacks";
import { rowKey, usePackCatalog } from "./usePackCatalog";
import "./languagePacks.css";

export function PluginList() {
  const cat = usePackCatalog();
  const [sums, setSums] = useState<Record<string, string | undefined>>({});
  const [names, setNames] = useState<string[] | null>(null);
  const [asking, setAsking] = useState<CatalogPack | null>(null);
  const [removing, setRemoving] = useState("");
  const [error, setError] = useState("");
  const reload = useRef<HTMLButtonElement>(null);

  const fail = (e: unknown) => setError(errText(e));
  const list = useCallback(
    () =>
      Promise.all([backend.plugins(), backend.pluginSums()]).then(([n, s]) => {
        setNames(n);
        setSums(s);
      }, fail),
    [],
  );
  useEffect(() => void list(), [list, cat.resumed]);
  const run = (step: () => Promise<unknown>) => {
    setError("");
    return step().then(list, fail);
  };
  // the button that was pressed goes away with the step, and would take the focus with it
  const refocus = () => reload.current?.focus();

  const ids = [...new Set([...(names ?? []), ...cat.plugins.map((p) => p.id)])].sort();
  return (
    <>
      {(error || cat.error) && (
        <div className="settings-banner" role="alert">
          {error || cat.error}
          {cat.error && (
            <button
              type="button"
              className="settings-btn lp-retry"
              onClick={() => {
                setError("");
                cat.reload();
              }}
            >
              Retry
            </button>
          )}
        </div>
      )}
      <ul className="settings-group lp-list" aria-label="Plugins">
        {ids.map((id) => {
          const offer = cat.plugins.find((p) => p.id === id);
          const have = names?.includes(id);
          const outdated = offer && have && sums[id] !== offer.file.sha256;
          const busy = cat.busy[rowKey("plugins", id)];
          const failed = cat.failed[rowKey("plugins", id)];
          return (
            <li key={id} className="set-row">
              <div className="set-copy">
                <div className="lp-name">{offer?.name || id}</div>
                <div className="lp-note">
                  {[
                    have ? `Command “Plugin: ${id}”` : "Not installed",
                    outdated && "Differs from the catalogue",
                    offer?.description,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
                {failed && (
                  <div className="lp-note" role="alert">
                    {failed}
                  </div>
                )}
              </div>
              {offer && names && (!have || outdated) && (
                <button
                  type="button"
                  className="settings-btn"
                  disabled={busy}
                  aria-label={`${have ? "Update" : "Install"} ${id}`}
                  onClick={() => setAsking(offer)}
                >
                  {have ? "Update" : "Install"}
                </button>
              )}
              {have && (
                <button
                  type="button"
                  className="settings-btn"
                  disabled={busy}
                  aria-label={`Remove ${id}`}
                  onClick={() => setRemoving(id)}
                >
                  Remove
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {names && !ids.length && !cat.error && <p className="lp-note">{cat.loading ? "Loading the catalogue…" : "No plugins."}</p>}
      <button type="button" ref={reload} className="settings-btn" onClick={() => void run(() => backend.reloadPlugins())}>
        Reload
      </button>
      {asking && (
        <Confirm
          title={`${names?.includes(asking.id) ? "Update" : "Install"} ${asking.name} ${asking.version}?`}
          action={names?.includes(asking.id) ? "Update" : "Install"}
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null);
            setError("");
            cat.install("plugins", asking.id, () => void list().then(refocus), asking.file.sha256);
          }}
        >
          <p className="lp-note">
            A plugin reads the selection, or the whole file, and can replace it. It gets no files and no network. Install only
            plugins you trust.
          </p>
          {names?.includes(asking.id) && <p className="lp-note">The plugin file you have is replaced.</p>}
        </Confirm>
      )}
      {removing && (
        <Confirm
          title={`Remove ${removing}?`}
          action="Remove"
          onCancel={() => setRemoving("")}
          onConfirm={() => {
            setRemoving("");
            void run(() => backend.removePlugin(removing)).then(refocus);
          }}
        >
          <p className="lp-note">The plugin file is deleted.</p>
        </Confirm>
      )}
    </>
  );
}
