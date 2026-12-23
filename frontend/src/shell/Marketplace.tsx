// The marketplace: themes, icon packs, language packs and plugins of the catalogue and of the config folder in one list.
// It installs, updates and removes; which theme or icon pack is in use stays with Settings. A language pack's commands
// run in a shell, so installing and updating one shows every command first; Go installs exactly the shown file.
import { Check, Moon, Sun } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { backend, type CatalogPack, type LanguagePreview } from "../core/backend";
import { setIconPacks, setThemePacks, themeSpecs } from "../core/settings";
import { useIconPack } from "../theme/iconPacks";
import { fileIcon } from "../theme/icons";
import { isLight, resolveTheme } from "../theme/themes";
import { errText } from "./commands/context";
import { LookDialog, LookThumb, type Look } from "./MarketPreview";
import { onMarketWish, takeMarketWish, type MarketKind, type MarketWish } from "./marketWish";
import { removeLook } from "./packRemove";
import { rowKey, usePackCatalog } from "./usePackCatalog";
import "./marketplace.css";

type Kind = Exclude<MarketKind, "all">;

const KINDS: [MarketKind, string][] = [
  ["all", "All"],
  ["themes", "Themes"],
  ["icons", "Icons"],
  ["languages", "Languages"],
  ["plugins", "Plugins"],
];
const TONES = [
  ["", "All"],
  ["light", "Light"],
  ["dark", "Dark"],
] as const;
const KIND_NAME: Record<Kind, string> = { themes: "Theme", icons: "Icons", languages: "Language", plugins: "Plugin" };

// The file ending whose icon stands for a language pack, where it is not the pack's id.
const LANGUAGE_EXT = new Map([
  ["python", "py"],
  ["rust", "rs"],
  ["csharp", "cs"],
  ["elixir", "ex"],
  ["terraform", "tf"],
  ["typst", "typ"],
  ["latex", "tex"],
]);

function LanguageIcon({ id }: { id: string }) {
  const [glyph, color] = fileIcon(`x.${LANGUAGE_EXT.get(id) ?? id}`);
  return (
    <span className="mk-thumb mk-tile" aria-hidden>
      <span className="glyph" style={{ color }}>
        {glyph}
      </span>
    </span>
  );
}

interface Have {
  name?: string;
  version?: string;
  problem?: string;
  sha?: string; // plugins carry no version: the file is compared
}

interface Row {
  kind: Kind;
  id: string;
  name: string;
  offer?: CatalogPack;
  have?: Have;
  outdated: boolean;
}

// null: that folder has not been read, so nothing of its kind is offered for install (it may be there already)
type Installed = Record<Kind, Map<string, Have> | null>;

const NONE: Installed = { themes: null, icons: null, languages: null, plugins: null };

// Cancel comes first, so it is what Enter hits; the native dialog keeps the focus inside and closes on Esc.
function Confirm(props: { title: string; action: string; onConfirm(): void; onCancel(): void; children: ReactNode }) {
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
      className="mk-dialog"
      aria-label={props.title}
      onCancel={(e) => {
        e.preventDefault();
        props.onCancel();
      }}
    >
      <h2>{props.title}</h2>
      {props.children}
      <div className="mk-actions">
        <button ref={cancel} type="button" className="mk-btn" onClick={props.onCancel}>
          Cancel
        </button>
        <button type="button" className="mk-btn primary" onClick={props.onConfirm}>
          {props.action}
        </button>
      </div>
    </dialog>
  );
}

// WebKit on macOS leaves buttons out of the Tab order, so the page moves the focus itself; arrows walk it too. A dialog
// keeps the focus inside, where the arrows stay with the command list.
function walk(e: React.KeyboardEvent<HTMLElement>) {
  const dialog = (e.target as Element).closest("dialog");
  const arrow = !dialog && (e.key === "ArrowDown" || e.key === "ArrowUp");
  if ((e.key !== "Tab" && !arrow) || e.metaKey || e.ctrlKey || e.altKey) {
    return;
  }
  e.preventDefault();
  const items = [
    ...(dialog ?? e.currentTarget).querySelectorAll<HTMLElement>('input, textarea, button:not(:disabled), [tabindex="0"]'),
  ];
  const inside = dialog ? items : items.filter((el) => !el.closest("dialog"));
  const back = e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey);
  const at = inside.indexOf(e.target as HTMLElement);
  const next = at < 0 ? (back ? inside.length - 1 : 0) : (at + (back ? -1 : 1) + inside.length) % inside.length;
  inside[next]?.focus();
}

// An installed theme is judged by its editor background; the catalogue names no tone, so for the rest the name has to do.
// shortcut: guessed from the name, give index.json a "tone" once a theme is named otherwise.
function isLightTheme(r: Row): boolean {
  if (r.have && !r.have.problem) {
    try {
      return isLight(resolveTheme(r.id, themeSpecs()).ui.bg1);
    } catch {
      // not paintable: the name below
    }
  }
  return /light|latte|lotus|dawn|day/i.test(`${r.id} ${r.name}`);
}

const byId = <T extends Have & { id: string }>(list: T[]) => new Map<string, Have>(list.map((p) => [p.id, p]));

export function Marketplace({ onClose, autoFocus }: { onClose?: () => void; autoFocus?: boolean }) {
  const [first] = useState(takeMarketWish);
  const [kind, setKind] = useState<MarketKind>(first?.kind ?? "all");
  const [query, setQuery] = useState(first?.query ?? "");
  const [onlyInstalled, setOnlyInstalled] = useState(false);
  const [tone, setTone] = useState<"" | "light" | "dark">(""); // of the Themes list
  const cat = usePackCatalog();
  useIconPack(); // the language icons follow the pack in use
  const [installed, setInstalled] = useState<Installed>(NONE);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [language, setLanguage] = useState<(LanguagePreview & { update: boolean }) | null>(null);
  const [asking, setAsking] = useState<Row | null>(null); // a plugin to install or update, a theme or icons to update
  const [removing, setRemoving] = useState<Row | null>(null);
  const [looking, setLooking] = useState<Look | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  const newest = useRef(0);
  const root = useRef<HTMLElement>(null);

  const fail = (e: unknown) => setError(errText(e));

  // Reads can finish out of order, so only the newest one lands. The themes and icons go into the window's registries too.
  const list = useCallback(async () => {
    const mine = ++newest.current;
    const results = await Promise.allSettled([
      backend.themePacks(),
      backend.iconPacks(),
      backend.installedLanguages(),
      Promise.all([backend.plugins(), backend.pluginSums()]),
    ]);
    if (mine !== newest.current || !alive.current) {
      return;
    }
    const [themes, icons, languages, plugins] = results;
    const problems = themes.status === "fulfilled" ? setThemePacks(themes.value) : {};
    const iconProblems = icons.status === "fulfilled" ? setIconPacks(icons.value) : {};
    const withProblems = (l: { id: string; problem?: string }[], p: Record<string, string>) =>
      byId(l.map((x) => ({ ...x, problem: x.problem || p[x.id] })));
    setInstalled((was) => ({
      themes: themes.status === "fulfilled" ? withProblems(themes.value, problems) : was.themes,
      icons: icons.status === "fulfilled" ? withProblems(icons.value, iconProblems) : was.icons,
      languages: languages.status === "fulfilled" ? byId(languages.value) : was.languages,
      plugins:
        plugins.status === "fulfilled" ? new Map(plugins.value[0].map((id) => [id, { sha: plugins.value[1][id] }])) : was.plugins,
    }));
    setLoaded(true);
    const broken = results.find((r) => r.status === "rejected");
    if (broken) {
      fail(broken.reason);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void list();
    return () => {
      alive.current = false;
    };
  }, [list, cat.resumed]);
  // Another window installed or removed something, or the plugin folder was read again.
  useEffect(
    () =>
      backend.onConfigChanged((file) => {
        if (["themes", "icons", "languages", "plugins"].includes(file)) {
          void list();
        }
      }),
    [list],
  );
  const grab = useRef(autoFocus);
  useEffect(() => {
    if (grab.current) {
      search.current?.focus();
    }
    return onMarketWish((w: MarketWish) => {
      setKind(w.kind);
      setQuery(w.query);
      setOnlyInstalled(false);
    });
  }, []);

  const rows: Row[] = (["themes", "icons", "languages", "plugins"] as const).flatMap((k) => {
    const offers = new Map(cat[k].map((o) => [o.id, o]));
    return [...new Set([...offers.keys(), ...(installed[k]?.keys() ?? [])])].sort().map((id) => {
      const offer = offers.get(id);
      const have = installed[k]?.get(id);
      // only a newer catalogue version is an update: a pack installed by hand may be ahead of it
      const differs =
        k === "plugins"
          ? have?.sha !== offer?.file.sha256
          : (offer?.version ?? "").localeCompare(have?.version ?? "", undefined, { numeric: true }) > 0;
      return {
        kind: k,
        id,
        name: offer?.name || have?.name || id,
        offer,
        have,
        outdated: !!offer && !!have && (!!have.problem || differs),
      };
    });
  });
  const q = query.trim().toLowerCase();
  const shown = rows.filter(
    (r) =>
      (kind === "all" || r.kind === kind) &&
      (!onlyInstalled || r.have) &&
      (kind !== "themes" || !tone || isLightTheme(r) === (tone === "light")) &&
      `${r.name} ${r.id} ${r.offer?.description ?? ""}`.toLowerCase().includes(q),
  );

  const lookOf = (r: Row): Look | null =>
    r.kind !== "languages"
      ? {
          kind: r.kind,
          id: r.id,
          name: r.name,
          installed: !!r.have && !r.have.problem,
          picture: r.offer?.preview?.url,
          description: r.offer?.description,
          readme: !!r.offer?.readme,
        }
      : null;
  // the preview walks the cards as they are listed, around the ends
  const step = (delta: 1 | -1) =>
    setLooking((now) => {
      const looks = shown.flatMap((r) => lookOf(r) ?? []);
      const at = looks.findIndex((l) => l.kind === now?.kind && l.id === now.id);
      return at < 0 ? now : looks[(at + delta + looks.length) % looks.length];
    });

  // the button that was pressed may go away or be disabled with its step, and a removed dialog takes the focus with it
  const opener = useRef<HTMLButtonElement | null>(null);
  const keepFocus = () => {
    if (alive.current && (!document.activeElement || document.activeElement === document.body)) {
      const from = opener.current;
      (from?.isConnected && !from.disabled ? from : search.current)?.focus();
    }
  };
  const cancel = (close: (none: null) => void) => () => {
    close(null);
    requestAnimationFrame(keepFocus);
  };

  // One step at a time: a second click cannot swap the file under an open dialog.
  const run = (step: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    void step()
      .catch(fail)
      .finally(() => {
        setBusy(false);
        keepFocus();
      });
  };

  // themes, icons and plugins: download with progress
  const download = (r: Row & { kind: "themes" | "icons" | "plugins" }) => {
    setError("");
    cat.install(r.kind, r.id, () => void list().then(keepFocus), r.offer?.file.sha256);
  };

  const get = (r: Row) => {
    if (r.kind === "languages") {
      run(async () => {
        const p = await backend.previewLanguagePack(r.id);
        if (alive.current) {
          setLanguage({ ...p, update: !!r.have });
        }
      });
    } else if (r.kind === "plugins" || r.have) {
      setAsking(r);
    } else {
      download(r as Row & { kind: "themes" | "icons" });
    }
  };

  const remove = (r: Row) =>
    run(async () => {
      if (r.kind === "languages") {
        await backend.removeLanguagePack(r.id);
      } else if (r.kind === "plugins") {
        await backend.removePlugin(r.id);
      } else {
        await removeLook(r.kind, r.id);
      }
      await list();
    });

  const retry = () => {
    setError("");
    cat.reload();
    void list();
  };

  return (
    <section
      ref={root}
      className="mk"
      aria-label="Marketplace"
      tabIndex={-1}
      onKeyDown={(e) => {
        walk(e);
        // Leaves the search field, so the window's chords (close the tab, find files) work again. On the start page's
        // place Escape closes the page instead.
        if (e.key === "Escape" && !onClose && e.target === search.current) {
          e.preventDefault();
          root.current?.focus();
        }
      }}
    >
      <header className="mk-head">
        <h1>Marketplace</h1>
        {onClose && (
          <button type="button" className="mk-btn" onClick={onClose}>
            Close
          </button>
        )}
      </header>
      <div className="mk-tools">
        <input
          ref={search}
          type="search"
          className="mk-search"
          aria-label="Search the marketplace"
          placeholder="Search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="mk-kinds" role="group" aria-label="Kind">
          {KINDS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={kind === id} onClick={() => setKind(id)}>
              {label}
            </button>
          ))}
        </div>
        {kind === "themes" && (
          <div className="mk-tones" role="group" aria-label="Tone">
            {TONES.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={tone === id} onClick={() => setTone(id)}>
                {id === "light" && <Sun aria-hidden />}
                {id === "dark" && <Moon aria-hidden />}
                {label}
              </button>
            ))}
          </div>
        )}
        <label className="mk-installed">
          <input type="checkbox" checked={onlyInstalled} onChange={(e) => setOnlyInstalled(e.target.checked)} />
          Installed
        </label>
        <button
          type="button"
          className="mk-btn"
          title="Read the plugin folder again"
          disabled={busy}
          onClick={() => run(async () => backend.reloadPlugins().then(list))}
        >
          Reload plugins
        </button>
      </div>
      {(error || cat.error) && (
        <div className="mk-banner" role="alert">
          <span>{error || `Catalogue: ${cat.error}`}</span>
          <button type="button" className="mk-btn" onClick={retry}>
            Retry
          </button>
        </div>
      )}
      <ul className="mk-list" aria-label="Packs">
        {shown.map((r) => {
          const key = rowKey(r.kind, r.id);
          const downloading = cat.busy[key];
          const progress = cat.progress[key];
          const percent =
            progress && progress.total > 0 ? Math.min(100, Math.round((progress.written / progress.total) * 100)) : 0;
          const state = r.have ? `Installed${r.have.version ? ` v${r.have.version}` : ""}` : "";
          const update = r.outdated
            ? r.kind === "plugins"
              ? "Differs from the catalogue"
              : `v${r.offer!.version} available`
            : "";
          const look = lookOf(r);
          return (
            <li
              key={key}
              data-pack={key}
              className={r.kind === "languages" || r.kind === "plugins" ? "mk-compact" : undefined}
              // a plugin's icon is small: the whole card opens it, the icon button stays for the keyboard
              onClick={(e) => {
                const on = e.target as Element;
                if (r.kind === "plugins" && !on.closest("button, progress")) {
                  opener.current = e.currentTarget.querySelector<HTMLButtonElement>(".mk-look-btn");
                  setLooking(look);
                }
              }}
            >
              {!look && <LanguageIcon id={r.id} />}
              {look && (
                <button
                  type="button"
                  className="mk-look-btn"
                  aria-label={`Preview ${r.name}`}
                  onClick={(e) => {
                    opener.current = e.currentTarget;
                    setLooking(look);
                  }}
                >
                  <LookThumb look={look} />
                </button>
              )}
              <div className="mk-copy">
                <div className="mk-name">{r.name}</div>
                <div className="mk-meta">
                  {r.kind === "themes" ? (
                    <span className="mk-chip">
                      {isLightTheme(r) ? <Sun aria-hidden /> : <Moon aria-hidden />}
                      {isLightTheme(r) ? "Light" : "Dark"}
                    </span>
                  ) : (
                    kind === "all" && <span className="mk-chip">{KIND_NAME[r.kind]}</span>
                  )}
                  {state && (
                    <span className="mk-state">
                      <Check aria-hidden />
                      {state}
                    </span>
                  )}
                </div>
                {(r.have?.problem || update) && (
                  <div className="mk-note mk-failed">{[r.have?.problem, update].filter(Boolean).join(" · ")}</div>
                )}
                {r.offer?.description && <div className="mk-desc">{r.offer.description}</div>}
                {r.kind === "plugins" && r.have && <div className="mk-note">Command “Plugin: {r.id}”</div>}
                {cat.failed[key] && (
                  <div className="mk-note mk-failed" role="alert">
                    {cat.failed[key]}
                  </div>
                )}
                {downloading && (
                  <progress aria-label={`Downloading ${r.name}`} max={100} value={progress?.total ? percent : undefined} />
                )}
              </div>
              <div className="mk-buttons">
                {r.offer && installed[r.kind] && (!r.have || r.outdated) && (
                  <button
                    type="button"
                    className="mk-btn"
                    disabled={busy || downloading}
                    aria-label={`${r.have ? "Update" : "Install"} ${r.name}`}
                    onClick={(e) => {
                      opener.current = e.currentTarget;
                      get(r);
                    }}
                  >
                    {r.have ? "Update" : "Install"}
                  </button>
                )}
                {r.have && (
                  <button
                    type="button"
                    className="mk-btn"
                    disabled={busy || downloading}
                    aria-label={`Remove ${r.name}`}
                    onClick={(e) => {
                      opener.current = e.currentTarget;
                      setRemoving(r);
                    }}
                  >
                    Remove
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {!shown.length && (
        <p className="mk-note">{cat.loading || !loaded ? "Loading the catalogue…" : "Nothing matches this search."}</p>
      )}

      {looking && <LookDialog look={looking} onStep={step} onClose={() => cancel(setLooking)()} />}
      {language && (
        <Confirm
          title={`${language.update ? "Update" : "Install"} ${language.name} ${language.version}?`}
          action={language.update ? "Update" : "Install"}
          onCancel={cancel(setLanguage)}
          onConfirm={() => {
            setLanguage(null);
            run(async () => {
              await backend.installLanguagePack(language.id, language.sha256);
              await list();
            });
          }}
        >
          <p className="mk-note">
            {language.commands.length
              ? "This pack can run these commands in your shell. The server and formatter run while you edit, install commands only when you start them."
              : "This pack names no commands."}
          </p>
          <dl className="mk-commands" tabIndex={0} aria-label="Commands">
            {language.commands.map((c) => (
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
      {asking && (
        <Confirm
          title={`${asking.have ? "Update" : "Install"} ${asking.name} ${asking.offer!.version}?`}
          action={asking.have ? "Update" : "Install"}
          onCancel={cancel(setAsking)}
          onConfirm={() => {
            setAsking(null);
            download(asking as Row & { kind: "themes" | "icons" | "plugins" });
          }}
        >
          {asking.kind === "plugins" ? (
            <>
              <p className="mk-note">
                A plugin reads the selection, or the whole file, and can replace it. It gets no files and no network. Install only
                plugins you trust.
              </p>
              {asking.have && <p className="mk-note">The plugin file you have is replaced.</p>}
            </>
          ) : (
            <p className="mk-note">The pack folder you have is replaced.</p>
          )}
        </Confirm>
      )}
      {removing && (
        <Confirm
          title={`Remove ${removing.name}?`}
          action="Remove"
          onCancel={cancel(setRemoving)}
          onConfirm={() => {
            setRemoving(null);
            remove(removing);
          }}
        >
          <p className="mk-note">{removing.kind === "plugins" ? "The plugin file is deleted." : "The pack folder is deleted."}</p>
        </Confirm>
      )}
    </section>
  );
}
