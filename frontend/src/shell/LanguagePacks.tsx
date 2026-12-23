// Settings → Languages: the language packs of the catalogue and the installed ones. A pack's commands run in a shell,
// so installing and updating go through a dialog that shows every one of them; Go installs exactly the shown file.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { backend, type InstalledLanguage, type LanguagePreview } from "../core/backend";
import { errText } from "./commands/context";
import { usePackCatalog } from "./usePackCatalog";
import "./languagePacks.css";

// Cancel comes first, so it is what Enter hits; the native dialog keeps the focus inside and closes on Esc.
export function Confirm(props: { title: string; action: string; onConfirm(): void; onCancel(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    cancel.current!.focus(); // showModal picks the first focusable, which is the command list
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="lp-dialog"
      aria-label={props.title}
      onCancel={(e) => {
        e.preventDefault();
        props.onCancel();
      }}
    >
      <h2>{props.title}</h2>
      {props.children}
      <div className="lp-actions">
        <button ref={cancel} type="button" className="settings-btn" onClick={props.onCancel}>
          Cancel
        </button>
        <button type="button" className="settings-btn save" onClick={props.onConfirm}>
          {props.action}
        </button>
      </div>
    </dialog>
  );
}

export function LanguagePacks() {
  const cat = usePackCatalog();
  const [installed, setInstalled] = useState<InstalledLanguage[]>([]);
  const [preview, setPreview] = useState<(LanguagePreview & { update: boolean }) | null>(null);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);

  const fail = (e: unknown) => setError(errText(e));
  const list = useCallback(() => backend.installedLanguages().then(setInstalled, fail), []);
  useEffect(() => {
    alive.current = true;
    void list();
    return () => {
      alive.current = false;
    };
  }, [list]);

  // One step at a time: a second click cannot swap the file under an open dialog.
  const run = (step: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    void step()
      .catch(fail)
      .finally(() => setBusy(false));
  };
  const show = (id: string) =>
    run(async () => {
      const p = await backend.previewLanguagePack(id);
      if (alive.current) {
        setPreview({ ...p, update: installed.some((l) => l.id === id) });
      }
    });

  const ids = [...new Set([...cat.languages.map((l) => l.id), ...installed.map((l) => l.id)])].sort();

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
      <ul className="settings-group lp-list" aria-label="Language packs">
        {ids.map((id) => {
          const offer = cat.languages.find((l) => l.id === id);
          const have = installed.find((l) => l.id === id);
          const name = offer?.name || have?.name || id;
          const outdated = offer && have && (have.problem || have.version !== offer.version);
          return (
            <li key={id} className="set-row" data-language={id}>
              <div className="set-copy">
                <div className="lp-name">{name}</div>
                <div className="lp-note">
                  {[
                    have ? `Installed ${have.version && `v${have.version}`}`.trim() : "Not installed",
                    have?.problem,
                    outdated && `v${offer.version} available`,
                    !have && offer?.description,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </div>
              {offer && (!have || outdated) && (
                <button type="button" className="settings-btn" disabled={busy} onClick={() => show(id)}>
                  {have ? "Update" : "Install"}
                </button>
              )}
              {have && (
                <button type="button" className="settings-btn" disabled={busy} onClick={() => setRemoving({ id, name })}>
                  Remove
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {!ids.length && !cat.error && <p className="lp-note">{cat.loading ? "Loading the catalogue…" : "No language packs."}</p>}

      {preview && (
        <Confirm
          title={`${preview.update ? "Update" : "Install"} ${preview.name} ${preview.version}?`}
          action={preview.update ? "Update" : "Install"}
          onCancel={() => setPreview(null)}
          onConfirm={() => {
            setPreview(null);
            run(async () => {
              await backend.installLanguagePack(preview.id, preview.sha256);
              await list();
            });
          }}
        >
          <p className="lp-note">
            {preview.commands.length
              ? "This pack can run these commands in your shell. The server and formatter run while you edit, install commands only when you start them."
              : "This pack names no commands."}
          </p>
          <dl className="lp-commands" tabIndex={0} aria-label="Commands">
            {preview.commands.map((c) => (
              <div key={c.label}>
                <dt>{c.label}</dt>
                <dd>
                  <code>{c.command}</code>
                </dd>
              </div>
            ))}
          </dl>
        </Confirm>
      )}
      {removing && (
        <Confirm
          title={`Remove ${removing.name}?`}
          action="Remove"
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            setRemoving(null);
            run(async () => {
              await backend.removeLanguagePack(removing.id);
              await list();
            });
          }}
        >
          <p className="lp-note">The pack folder is deleted.</p>
        </Confirm>
      )}
    </>
  );
}
