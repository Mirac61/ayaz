import React, { lazy, useCallback, useEffect, useRef, useState } from "react";
import { backend, type Info } from "../core/backend";
import { isMac } from "../core/keymap";
import { errText } from "./commands/context";
import { rememberFolder, recentFolders } from "./folders";
import { Picker, type PickerSource } from "./Picker";
import { setZoom, zoomLevel } from "./zoom";
import { Deferred } from "./Deferred";
import { ago, sky } from "./startPage";
import { onTitlebarDoubleClick, WindowControls } from "./WindowControls";
import { resetStatus } from "./status";
import { MARKET_EVENT } from "./marketWish";
import { SETTINGS, SETTINGS_EVENT, showSettings } from "./pages";
import { availableThemes, setThemeOverride, settings, themeName } from "../core/settings";
// The start page (.welcome, .start) is styled here, so it must not wait for the lazy Workbench chunk.
import "./shell.css";

// The start page does not need the editor: its chunk (CodeMirror, LSP, languages) loads when a folder opens.
const Workbench = lazy(() => import("./Workbench").then((m) => ({ default: m.Workbench })));

const Marketplace = lazy(() => import("./Marketplace").then((m) => ({ default: m.Marketplace })));

const DocsHub = lazy(() => import("./DocsHub").then((m) => ({ default: m.DocsHub })));

const SKY = sky();
const RECENT = 5; // listed on the start page and opened by 1-5; "r" lists all of them

const shorten = (root: string) => root.replace(/^\/Users\/[^/]+/, "~").replace(/^\/home\/[^/]+/, "~");
// The folder a project sits in, its last two parts: enough to tell two of a name apart.
const folderOf = (root: string) => shorten(root).split(/[/\\]/).slice(0, -1).slice(-2).join("/");

// Opens the folder from the command line (first window only), otherwise shows the start page.
export function Shell() {
  const [ws, setWs] = useState<Info | null | undefined>(undefined);
  const [err, setErr] = useState("");
  const [picker, setPicker] = useState<PickerSource | null>(null);
  const [theme, setTheme] = useState(() => themeName());
  // Stable, so it focuses once on mount and the single-key actions work without a click first.
  const page = useRef<HTMLDivElement | null>(null);
  const focusPage = () => page.current?.focus({ preventScroll: true });
  const focusOnMount = useCallback((el: HTMLDivElement | null) => {
    page.current = el;
    el?.focus({ preventScroll: true });
  }, []);

  const [showClone, setShowClone] = useState(false);
  const [showDocs, setShowDocs] = useState(false);
  // Without a folder there are no tabs: the marketplace takes the start page's place.
  const [showMarket, setShowMarket] = useState(() => new URLSearchParams(location.search).has("market"));
  useEffect(() => {
    const show = () => {
      setShowMarket(true);
    };
    window.addEventListener(MARKET_EVENT, show);
    return () => window.removeEventListener(MARKET_EVENT, show);
  }, []);
  const [cloneUrl, setCloneUrl] = useState("");
  const [cloning, setCloning] = useState(false);
  const [initial, setInitial] = useState<string | undefined>(); // a file the next workbench opens first
  const reopened = useRef<string | undefined>(undefined); // the workspace that came back by itself at start

  const [picture, setPicture] = useState("");
  const loadPicture = () => backend.background().then(setPicture, (e) => setErr(errText(e)));
  useEffect(() => void loadPicture(), []);

  const show = (w: Info | null) => {
    if (w) {
      rememberFolder(w);
    } else {
      void backend.setTitle("Ayaz").catch(() => {});
    }
    setInitial(undefined);
    setShowMarket(false);
    resetStatus();
    setWs(w);
  };

  useEffect(() => {
    if (zoomLevel() !== 1) {
      void setZoom(zoomLevel()).catch(() => {});
    }
    if (new URLSearchParams(location.search).has("new")) {
      return setWs(null);
    }
    const failed = (e: unknown) => {
      setErr(errText(e));
      setWs(null);
    };
    // Without a folder on the command line the last one opens again; a folder that is gone falls back to the start page.
    const last = recentFolders()[0]?.root;
    const restore = () =>
      settings().restoreFolder && last
        ? backend.openFolder(last).then(
            (w) => {
              reopened.current = w?.id;
              return w;
            },
            () => null,
          )
        : null;
    backend
      .initialWorkspace()
      .then((w) => w ?? restore())
      .then(show, failed);
  }, []);

  // Settings is a tab: without a folder it opens in an empty editor, which also guards its unsaved edits on close.
  useEffect(() => {
    if (ws !== null) {
      return;
    }
    let alive = true;
    const toTab = () =>
      void backend.openScratch().then(
        (w) => {
          if (alive && w) {
            show(w);
            setInitial(SETTINGS);
          }
        },
        (e) => alive && setErr(errText(e)),
      );
    window.addEventListener(SETTINGS_EVENT, toTab);
    if (ws === null && new URLSearchParams(location.search).has("settings")) {
      toTab();
    }
    return () => {
      alive = false;
      window.removeEventListener(SETTINGS_EVENT, toTab);
    };
  }, [ws]);

  const open = (root: string | null) => (root ? backend.openFolder(root) : backend.openFolderDialog());
  const pick = (root: string | null) =>
    open(root).then(
      (w) => w && show(w),
      (e) => setErr(errText(e)),
    );

  const switchTo = (root: string | null) => {
    const old = ws;
    return open(root)
      .then(async (w) => {
        if (!w || !old) {
          return;
        }
        show(w);
        // The editor's chunks are already here; the import keeps CodeMirror out of the start page.
        const [{ closeLsp }, { closeProse }] = await Promise.all([import("../editor/lsp"), import("../editor/prose")]);
        closeLsp(old.id);
        closeProse(old.id);
        void backend.closeWorkspace(old.id);
      })
      .catch((e) => setErr(errText(e)));
  };

  const closeClone = () => {
    setShowClone(false);
    focusPage();
  };

  const handleClone = async () => {
    if (cloning) {
      return;
    }
    const trimmed = cloneUrl.trim();
    if (!trimmed) {
      return;
    }
    const url = trimmed.includes("://") || trimmed.startsWith("git@") ? trimmed : `https://github.com/${trimmed}.git`;
    setCloning(true);
    try {
      const res = await backend.clone(url);
      if (res) {
        setShowClone(false);
        setCloneUrl("");
        show(res);
      }
    } catch (e) {
      setErr(`Clone failed: ${errText(e)}`);
    } finally {
      setCloning(false);
    }
  };

  // Native application menu bar items (app/menu.go) dispatch "ayaz:command"; handle the ones valid on the start page.
  const menuHandler = useRef<(id: string) => void>(() => {});
  useEffect(() => {
    if (ws !== null) {
      return;
    }
    const on = (e: Event) => {
      const id = (e as CustomEvent<unknown>).detail;
      if (typeof id === "string" && id) {
        menuHandler.current(id);
      }
    };
    window.addEventListener("ayaz:command", on);
    return () => window.removeEventListener("ayaz:command", on);
  }, [ws]);

  if (ws === undefined) {
    return null;
  }
  if (ws) {
    return (
      <Deferred onFail={() => void backend.closeWindow()} what="editor">
        <Workbench key={ws.id} ws={ws} onSwitch={switchTo} initial={initial} reopened={reopened.current === ws.id} />
      </Deferred>
    );
  }

  const folders = recentFolders();
  const recent = folders.slice(0, RECENT);

  const openThemePicker = () =>
    setPicker({
      title: "Theme",
      start: Math.max(0, availableThemes().indexOf(theme)),
      async query(q) {
        return availableThemes()
          .filter((t) => t.includes(q.toLowerCase()))
          .map((t) => ({ label: t, hint: t === theme ? "current" : "" }));
      },
      pick: (it) => {
        if (setThemeOverride(it.label)) {
          setTheme(it.label);
        }
      },
    });

  const openRecentPicker = () => {
    let shown = folders;
    setPicker({
      title: "Recent folders",
      async query(q) {
        const term = q.trim().toLowerCase();
        shown = folders.filter((f) => f.name.toLowerCase().includes(term) || f.root.toLowerCase().includes(term));
        return shown.map((f) => ({ label: f.name, hint: shorten(f.root) }));
      },
      pick: (_, i) => void pick(shown[i].root),
    });
  };

  const openBackgroundPicker = () => {
    const choices: [string, () => Promise<unknown>][] = [["Choose picture…", () => backend.chooseBackground()]];
    if (picture) {
      choices.push(["Remove picture", () => backend.removeBackground()]);
    }
    setPicker({
      title: "Background",
      async query(q) {
        return choices.filter(([label]) => label.toLowerCase().includes(q.toLowerCase())).map(([label]) => ({ label }));
      },
      pick: (it) =>
        void choices
          .find(([label]) => label === it.label)?.[1]()
          .then(loadPicture, (e) => setErr(errText(e))),
    });
  };

  menuHandler.current = (id: string) => {
    if (id === "folder.open" || id === "folder.switch") {
      void pick(null);
    } else if (id === "file.new") {
      void backend.openScratch().then(show, (e) => setErr(errText(e)));
    } else if (id === "theme.switch") {
      openThemePicker();
    } else if (id === "app.docs" || id === "app.docsTopics") {
      setShowDocs(true);
    }
  };

  // Single keys like a Neovim dashboard.
  const actions: { key: string; label: string; run: () => void }[] = [
    { key: "o", label: "Open folder", run: () => void pick(null) },
    { key: "c", label: "Clone repository", run: () => setShowClone(true) },
    { key: "e", label: "Empty editor", run: () => void backend.openScratch().then(show, (e) => setErr(errText(e))) },
    { key: "n", label: "New window", run: () => void backend.newWindow() },
  ];
  const extras: { key: string; label: string; title?: string; run: () => void }[] = [
    { key: "t", label: "Theme", title: theme, run: openThemePicker },
    { key: "x", label: "Marketplace", run: () => setShowMarket(true) },
    { key: "b", label: "Background", title: picture ? "own picture" : "night sky", run: openBackgroundPicker },
    { key: ",", label: "Settings", run: showSettings },
    { key: "?", label: "Docs", run: () => setShowDocs(true) },
  ];
  const singleKeys: Record<string, () => void> = {
    ...Object.fromEntries([...actions, ...extras].map((a) => [a.key, a.run])),
    ...Object.fromEntries(recent.map((f, i) => [String(i + 1), () => void pick(f.root)])),
    r: openRecentPicker,
  };
  // j/k and the arrows walk the rows; Enter on a row is the button's own.
  const move = (d: number) => {
    const rows = [...(page.current?.querySelectorAll<HTMLButtonElement>(".start button") ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    rows[at < 0 ? (d > 0 ? 0 : rows.length - 1) : (at + d + rows.length) % rows.length]?.focus();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (picker || showClone || showDocs) {
      return;
    }
    const cmd = isMac ? e.metaKey : e.ctrlKey;
    if (cmd && e.key === ",") {
      return showSettings();
    }
    if (cmd && e.shiftKey && e.key.toLowerCase() === "x") {
      e.preventDefault();
      return setShowMarket(true);
    }
    if (cmd && e.key === "o") {
      e.preventDefault();
      return void pick(null);
    }
    if (cmd && e.shiftKey && e.key.toLowerCase() === "n") {
      e.preventDefault();
      return void backend.newWindow();
    }
    if (e.metaKey || e.ctrlKey || e.altKey) {
      return;
    }
    if (e.key === "ArrowDown" || e.key === "j") {
      e.preventDefault();
      return move(1);
    }
    if (e.key === "ArrowUp" || e.key === "k") {
      e.preventDefault();
      return move(-1);
    }
    if (e.key === "Enter" && e.target === page.current && recent[0]) {
      return void pick(recent[0].root);
    }
    const run = singleKeys[e.key];
    if (run) {
      e.preventDefault();
      run();
    }
  };

  const closeMarket = () => {
    setShowMarket(false);
    requestAnimationFrame(focusPage);
  };
  if (showMarket) {
    return (
      <div
        className="welcome-market"
        onKeyDown={(e) => {
          // the window's own chords (settings, open folder, new window) work here too
          if (e.metaKey || e.ctrlKey) {
            return onKey(e);
          }
          // a dialog closes itself on Escape
          if (e.key === "Escape" && !(e.target as Element).closest("dialog")) {
            e.preventDefault();
            closeMarket();
          }
        }}
      >
        <div className="titlebar" onDoubleClick={onTitlebarDoubleClick}>
          <WindowControls />
        </div>
        <Deferred onFail={closeMarket}>
          <Marketplace autoFocus onClose={closeMarket} />
        </Deferred>
      </div>
    );
  }

  return (
    <div className="welcome" onKeyDown={onKey} tabIndex={-1} ref={focusOnMount}>
      {picture && <div className="welcome-picture" style={{ backgroundImage: `url("${picture}")` }} aria-hidden="true" />}
      {!picture && (
        <>
          <svg className="welcome-sky" viewBox="0 0 1200 720" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
            {SKY.map((d, i) => (
              <circle key={i} cx={d.x} cy={d.y} r={d.r} fill="var(--fg-1)" opacity={d.o} />
            ))}
          </svg>
          <div className="welcome-horizon" aria-hidden="true" />
        </>
      )}
      <div className="titlebar" onDoubleClick={onTitlebarDoubleClick}>
        <WindowControls />
      </div>

      <div className="welcome-scroll">
        <main className="start">
          <h1 className="start-word">ayaz</h1>
          <p className="start-tag">Clear as a frosty night.</p>

          {err && <div className="welcome-err">{err}</div>}

          {recent.length > 0 && (
            <nav aria-label="Recent folders">
              <h2 className="start-head">Recent</h2>
              {recent.map((f, i) => (
                <button
                  key={f.root}
                  type="button"
                  className="start-row"
                  onClick={() => void pick(f.root)}
                  title={[shorten(f.root), ago(f.at)].filter(Boolean).join(" · ")}
                >
                  <span>{f.name}</span>
                  <small>{folderOf(f.root)}</small>
                  <kbd aria-hidden="true">{i + 1}</kbd>
                </button>
              ))}
              <button type="button" className="start-row more" onClick={openRecentPicker}>
                <span>All recent folders</span>
                <kbd aria-hidden="true">r</kbd>
              </button>
            </nav>
          )}

          <section aria-label="Start">
            <h2 className="start-head">Start</h2>
            {actions.map((a) => (
              <button key={a.key} type="button" className="start-row" onClick={a.run}>
                <span>{a.label}</span>
                <kbd aria-hidden="true">{a.key}</kbd>
              </button>
            ))}
          </section>

          <div className="start-extras">
            {extras.map((a) => (
              <button key={a.key} type="button" onClick={a.run} title={a.title}>
                {a.label}
                <kbd aria-hidden="true">{a.key}</kbd>
              </button>
            ))}
          </div>
        </main>
      </div>

      {showClone && (
        <div className="picker-backdrop" onClick={() => !cloning && closeClone()}>
          <div
            className="picker welcome-modal"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Clone repository"
          >
            <div className="picker-head">
              <span className="picker-title">Clone repository</span>
              <button type="button" className="welcome-modal-close" onClick={() => !cloning && closeClone()} aria-label="Close">
                ✕
              </button>
            </div>
            <div className="welcome-modal-body">
              <label className="welcome-modal-label" htmlFor="clone-url">
                URL or owner/repo
              </label>
              <input
                id="clone-url"
                type="text"
                className="welcome-modal-input"
                placeholder="Mirac61/ayaz"
                value={cloneUrl}
                onChange={(e) => setCloneUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !cloning) {
                    void handleClone();
                  }
                  if (e.key === "Escape" && !cloning) {
                    closeClone();
                  }
                }}
                autoFocus
                spellCheck={false}
              />
              {cloning && (
                <div className="welcome-modal-loading">
                  <span className="welcome-spinner" />
                  <span>Cloning… choose the target folder in the dialog</span>
                </div>
              )}
            </div>
            <div className="welcome-modal-footer">
              <button type="button" className="welcome-btn secondary" onClick={closeClone} disabled={cloning}>
                Cancel
              </button>
              <button type="button" className="welcome-btn primary" onClick={handleClone} disabled={cloning || !cloneUrl.trim()}>
                {cloning ? "Cloning…" : "Clone and open"}
              </button>
            </div>
          </div>
        </div>
      )}

      {picker && (
        <Picker
          source={picker}
          onClose={() => {
            setPicker(null);
            focusPage();
          }}
        />
      )}

      {showDocs && (
        <Deferred onFail={() => setShowDocs(false)}>
          <DocsHub
            onClose={() => {
              setShowDocs(false);
              focusPage();
            }}
          />
        </Deferred>
      )}
    </div>
  );
}
