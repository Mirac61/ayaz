// Settings → Plugins: what is in the plugin folder, with remove and reload.
import { useCallback, useEffect, useRef, useState } from "react";
import { backend } from "../core/backend";
import { errText } from "./commands/context";
import { Confirm } from "./LanguagePacks";
import "./languagePacks.css";

export function PluginList() {
  const [names, setNames] = useState<string[] | null>(null);
  const [removing, setRemoving] = useState("");
  const [error, setError] = useState("");

  const reload = useRef<HTMLButtonElement>(null);

  const fail = (e: unknown) => setError(errText(e));
  const list = useCallback(() => backend.plugins().then(setNames, fail), []);
  useEffect(() => void list(), [list]);
  const run = (step: () => Promise<unknown>) => {
    setError("");
    return step().then(list, fail);
  };

  return (
    <>
      {error && (
        <div className="settings-banner" role="alert">
          {error}
        </div>
      )}
      <ul className="settings-group lp-list" aria-label="Plugins">
        {names?.map((name) => (
          <li key={name} className="set-row">
            <div className="set-copy">
              <div className="lp-name">{name}</div>
              <div className="lp-note">Command “Plugin: {name}”</div>
            </div>
            <button type="button" className="settings-btn" aria-label={`Remove ${name}`} onClick={() => setRemoving(name)}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      {names?.length === 0 && <p className="lp-note">No plugins in the plugin folder.</p>}
      <button type="button" ref={reload} className="settings-btn" onClick={() => void run(() => backend.reloadPlugins())}>
        Reload
      </button>
      {removing && (
        <Confirm
          title={`Remove ${removing}?`}
          action="Remove"
          onCancel={() => setRemoving("")}
          onConfirm={() => {
            setRemoving("");
            // the removed row took the focus with it
            void run(() => backend.removePlugin(removing)).then(() => reload.current?.focus());
          }}
        >
          <p className="lp-note">The plugin file is deleted.</p>
        </Confirm>
      )}
    </>
  );
}
