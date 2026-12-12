import { useEffect, useRef, useState } from "react";
import { Check, Files, GitBranch, Image as ImageIcon, Search, Trash2 } from "lucide-react";
import { backend } from "../core/backend";
import {
  availableThemes,
  setThemePacks,
  settings,
  systemIsDark,
  themeList,
  themeName,
  themeSpecs,
  type ThemeEntry,
} from "../core/settings";
import { DEFAULT_THEME, installedThemes, isBuiltinTheme, isLight, resolveTheme, themeVars } from "../theme/themes";
import { highlightStyle } from "../theme/cm-theme";
import { fileIcon, folderIcon } from "../theme/icons";
import { colorLines, type Span } from "./preview";
import "./themeGallery.css";

// A piece of TypeScript whose runs the editor's own highlight style colours, so the preview shows real code colours.
const CODE = `type Palette = { name: string; colors: string[] };

// the editor paints these runs with the theme's syntax colours
const rgb = (hex: string) =>
  Number.parseInt(hex.slice(1), 16);

export function contrast(palette: Palette): number {
  const [bg, fg] = palette.colors;
  return Math.abs(rgb(fg) - rgb(bg));
}

const themes = ["dracula", "nord", "latte"];`;

const TREE = ["src", "main.ts", "README.md", "preview.png"];

type Sample = "ts" | "md" | "img";

const SAMPLES: [Sample, string][] = [
  ["ts", "main.ts"],
  ["md", "README.md"],
  ["img", "preview.png"],
];

const Glyph = ({ icon: [glyph, color] }: { icon: [string, string] }) => (
  <span className="tg-glyph" style={{ color }} aria-hidden>
    {glyph}
  </span>
);

function CodeSample() {
  const [spans, setSpans] = useState<Span[][] | null>(null);
  useEffect(() => {
    let live = true;
    void colorLines("code.ts", CODE).then((s) => live && setSpans(s));
    return () => {
      live = false;
    };
  }, []);
  return (
    <pre className="tg-code">
      {spans
        ? spans.map((line, i) => (
            <div key={i}>
              {line.map(([text, cls], j) => (
                <span key={j} className={cls || undefined}>
                  {text}
                </span>
              ))}
              {!line.length && " "}
            </div>
          ))
        : CODE}
    </pre>
  );
}

function MdSample() {
  return (
    <div className="tg-md">
      <h2>A theme, seen through the app</h2>
      <p>The preview uses the same chrome, tree and editor colours as the window you work in.</p>
      <ul>
        <li>headings, lists and quotes</li>
        <li>
          <code>inline code</code> and <strong>strong</strong>
        </li>
      </ul>
      <blockquote>One theme for chrome, syntax and terminal.</blockquote>
      <pre>
        <code>ayaz ~/code/project</code>
      </pre>
    </div>
  );
}

// The picture behind a transparent window: a quiet horizon drawn from the theme's own colours, so every theme gets one
// without shipping artwork (Kanagawa gets its wave, Dracula a violet night).
function Wallpaper({ id = "tg-sky" }: { id?: string }) {
  return (
    <svg className="tg-wallpaper" viewBox="0 0 640 400" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--accent)" stopOpacity="0.22" />
          <stop offset="0.65" stopColor="var(--bg-0)" stopOpacity="0.4" />
          <stop offset="1" stopColor="var(--bg-1)" stopOpacity="0.9" />
        </linearGradient>
      </defs>
      <rect width="640" height="400" fill={`url(#${id})`} />
      <circle cx="512" cy="96" r="22" fill="var(--syn-keyword)" opacity="0.35" />
      <path
        d="M0 300 C 90 282, 150 314, 240 300 S 400 276, 480 296 S 600 312, 640 300 L640 400 L0 400 Z"
        fill="var(--accent)"
        opacity="0.18"
      />
      <path
        d="M0 330 C 100 312, 180 344, 270 330 S 420 308, 500 326 S 600 340, 640 330 L640 400 L0 400 Z"
        fill="var(--syn-keyword)"
        opacity="0.14"
      />
      <path
        d="M0 360 C 120 344, 200 376, 300 362 S 460 340, 540 358 S 620 368, 640 362 L640 400 L0 400 Z"
        fill="var(--bg-2)"
        opacity="0.55"
      />
    </svg>
  );
}

export function ThemeGallery({
  value,
  glass,
  followsSystem,
  light,
  dark,
  onPick,
  onGlass,
  onFollow,
  onLight,
  onDark,
  onRemove,
  onRemoved,
}: {
  value: string; // the theme settings.json would write (with System on: the one for the current appearance)
  glass: boolean; // the transparency the preview shows
  followsSystem: boolean;
  light: string; // the theme while the system is light
  dark: string; // the theme while the system is dark
  onPick(id: string): void;
  onGlass(on: boolean): void;
  onFollow(on: boolean): void;
  onLight(id: string): void;
  onDark(id: string): void;
  onRemove(id: string): Promise<boolean>; // false: the page refused (an unsaved raw file); nothing was deleted
  onRemoved(id: string): void | Promise<void>; // the pack folder is gone; the caller fixes the draft if it named it
}) {
  const [kind, setKind] = useState<"themes" | "icons">("themes");
  const [packs, setPacks] = useState<Awaited<ReturnType<typeof backend.themePacks>>>([]);
  const [sel, setSel] = useState(value);
  const [query, setQuery] = useState("");
  const [tone, setTone] = useState<"all" | "dark" | "light">("all");
  const [sample, setSample] = useState<Sample>("ts");
  const [error, setError] = useState("");
  const [pending, setPending] = useState<string | null>(null); // the pack a Remove click is asking about
  const [bg, setBg] = useState(""); // the selected theme's own picture, a data URL
  const [hasStoredBg, setHasStoredBg] = useState(false);
  // With System on, one slot is being edited at a time: the list offers only themes of that tone.
  const [slot, setSlot] = useState<"light" | "dark">(systemIsDark() ? "dark" : "light");
  const panel = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [focusTarget, setFocusTarget] = useState<string | null>(null);

  // The editor's highlight style reaches the page only once an EditorView exists. The settings window may never show
  // one (the JSON page can stay closed), so the code sample mounts its rules itself.
  useEffect(() => {
    const rules = highlightStyle.module?.getRules();
    if (!rules) {
      return;
    }
    const style = document.createElement("style");
    style.textContent = rules;
    style.dataset.ayaz = "theme-preview-syntax";
    document.head.append(style);
    return () => style.remove();
  }, []);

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

  // Derived on every render: a settings.json theme added while the page is open must reach the list without a remount.
  const entries = themeList();
  useEffect(() => {
    // The picture is only shown behind a transparent preview or in the preview.png tab; reading it on every arrow
    // key while neither is visible would be a pile of needless reads.
    if (!glass && sample !== "img") {
      setBg("");
      setHasStoredBg(false);
      return;
    }
    setBg("");
    setHasStoredBg(false);
    let live = true;
    void backend.themeBackground(sel).then(
      (u) => {
        if (live) {
          setBg(u);
          setHasStoredBg(u !== "");
        }
      },
      () => {
        if (live) {
          setBg("");
          setHasStoredBg(false);
        }
      },
    );
    return () => {
      live = false;
    };
  }, [sel, glass, sample]);
  useEffect(() => {
    setSel(value);
  }, [value]);
  // Turning System on edits the slot of the current desktop, and a desktop switch moves with it; switching slots
  // previews the theme that fills the new one.
  useEffect(() => {
    if (!followsSystem || typeof window.matchMedia !== "function") {
      return;
    }
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onSystem = () => setSlot(media.matches ? "dark" : "light");
    onSystem();
    media.addEventListener("change", onSystem);
    return () => media.removeEventListener("change", onSystem);
  }, [followsSystem]);
  useEffect(() => {
    if (followsSystem) {
      setSel(slot === "light" ? light : dark);
    }
  }, [slot, followsSystem, light, dark]);
  useEffect(() => {
    if (!entries.some((e) => e.id === sel)) {
      setSel(value);
    }
  }, [entries, sel, value]);
  useEffect(() => {
    if (pending && !entries.some((e) => e.id === pending)) {
      setPending(null); // the pack is already gone; nothing left to ask about
    }
  }, [entries, pending]);

  // Only the panel gets the preview's variables: the rest of the window keeps the current theme.
  useEffect(() => {
    const el = panel.current;
    if (!el) {
      return;
    }
    try {
      themeVars(resolveTheme(sel, themeSpecs()), glass, el.style);
    } catch {
      /* a name without a theme keeps the last colours */
    }
  }, [sel, glass, packs, entries]); // packs and settings themes: a name that arrives later must still paint

  // Esc reveals the applied row (clearing the filters) and then focuses it; the effect runs after that render.
  useEffect(() => {
    if (!focusTarget) {
      return;
    }
    listRef.current?.querySelector<HTMLElement>(`[data-theme="${CSS.escape(focusTarget)}"]`)?.focus();
    setFocusTarget(null);
  }, [focusTarget, entries]);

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
    if (t.pack) {
      const p = packs.find((x) => x.id === t.id);
      return p?.author ? `${p.author} · v${p.version ?? "?"}` : "Pack";
    }
    // A theme from settings.json's "themes" is not a built-in, even though it is not a pack either.
    return isBuiltinTheme(t.id) ? "Built-in" : "settings.json";
  };
  const lightTheme = (id: string) => {
    try {
      return isLight(resolveTheme(id, themeSpecs()).ui.bg1);
    } catch {
      return false;
    }
  };

  // A saved settings theme may extend the pack; deleting the folder would break that theme (and the settings file
  // on the next start), so refuse before anything is removed.
  const canRemove = (id: string) => {
    const { specs } = installedThemes(packs.filter((p) => p.id !== id));
    const known = { ...specs, ...settings().themes };
    for (const name of Object.keys(settings().themes)) {
      resolveTheme(name, known);
    }
  };

  const remove = async (id: string) => {
    setPending(null);
    setError("");
    try {
      canRemove(id);
    } catch {
      setError(`Can't remove "${id}": a theme in settings.json still extends it.`);
      return;
    }
    try {
      if (!(await onRemove(id))) {
        return; // the page refused (an unsaved raw file); nothing was deleted
      }
      const remaining = packs.filter((p) => p.id !== id);
      // The folder is gone: complete the local removal and tell Settings before any refresh can fail.
      setThemePacks(remaining);
      setPacks(remaining);
      const still = availableThemes();
      if (!still.includes(sel)) {
        setSel(still.includes(value) ? value : DEFAULT_THEME);
      }
      await onRemoved(id);
      try {
        const next = await backend.themePacks();
        setThemePacks(next);
        setPacks(next);
      } catch {
        /* the folder is gone; the next start lists it anew */
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const pickBackground = async () => {
    try {
      if (await backend.chooseThemeBackground(sel)) {
        const image = await backend.themeBackground(sel);
        setBg(image);
        setHasStoredBg(image !== "");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const clearBackground = async () => {
    try {
      await backend.removeThemeBackground(sel);
      setBg("");
      setHasStoredBg(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  // With System on, the button fills the slot being edited; "Use" always writes the setting too.
  const use = (id: string) => {
    if (followsSystem) {
      (slot === "light" ? onLight : onDark)(id);
    } else {
      onPick(id);
    }
  };

  const toneOf = (id: string) => (lightTheme(id) ? "light" : "dark");
  const slotTheme = slot === "light" ? light : dark;
  const shown = entries.filter((e) => {
    if (!`${e.label} ${e.id}`.toLowerCase().includes(query.trim().toLowerCase())) {
      return false;
    }
    // A broken pack has no tone, and the slot's own theme may not fit it either: both stay, so Remove and the
    // keyboard entry into the list never disappear.
    if (e.problem || (followsSystem && e.id === slotTheme)) {
      return true;
    }
    return followsSystem ? toneOf(e.id) === slot : tone === "all" || toneOf(e.id) === tone;
  });
  // A slot keeps its current theme in the list even when the tone does not fit, so the choice never shows blank.
  const optionsFor = (slotTone: "light" | "dark", current: string) => {
    const list = entries.filter((e) => !e.problem && toneOf(e.id) === slotTone);
    const own = entries.find((e) => e.id === current);
    return own && !list.includes(own) ? [own, ...list] : list;
  };
  // Only a row the filters still show can be used; a filtered-out selection must not leave *Use theme* armed.
  const chosen = shown.find((e) => e.id === sel);
  const sampleName = SAMPLES.find(([id]) => id === sample)![1];
  const canUse = !!chosen && !chosen.problem;
  const useLabel = followsSystem ? `Use for ${slot}` : "Use theme";
  // When the selection is filtered out, the first visible row keeps the list in the tab order.
  const tabStop = chosen ? sel : shown[0]?.id;
  const applied = themeName(); // the check marks the theme in use, not the draft the form is holding
  // With System on both slots carry a check; say which appearance each one serves, so the two are distinguishable.
  const checkLabel = (id: string) =>
    id === applied ? "In use" : followsSystem && id === light ? "In use when light" : "In use when dark";

  const onRowKey = (e: React.KeyboardEvent, t: ThemeEntry) => {
    if (e.target !== e.currentTarget) {
      return; // the Remove button keeps its own keys
    }
    if (e.key === "Enter" && !t.problem) {
      use(t.id);
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setSel(applied); // Esc restores the applied theme, so the panel shows it again
      setQuery(""); // reveal it first: the search or tone filter may have hidden the applied row
      setTone("all");
      if (followsSystem) {
        // The desktop's slot, not the applied theme's tone: a light theme may sit in the dark slot.
        setSlot(systemIsDark() ? "dark" : "light");
      }
      setFocusTarget(applied);
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const el = e.currentTarget as HTMLElement;
      const rows = [...(el.parentElement?.querySelectorAll<HTMLElement>(".tg-row") ?? [])];
      rows[rows.indexOf(el) + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
    }
  };

  // The Themes/Icon packs tabs are a real tablist: arrows move the focus, Home/End reach the ends.
  const kinds = ["themes", "icons"] as const;
  const onKindKey = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const tabs = [...(e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])];
    const i = tabs.indexOf(e.currentTarget);
    let next = -1;
    if (e.key === "ArrowRight") {
      next = (i + 1) % tabs.length;
    } else if (e.key === "ArrowLeft") {
      next = (i - 1 + tabs.length) % tabs.length;
    } else if (e.key === "Home") {
      next = 0;
    } else if (e.key === "End") {
      next = tabs.length - 1;
    }
    if (next < 0) {
      return;
    }
    e.preventDefault();
    setKind(kinds[next]);
    tabs[next].focus();
  };

  return (
    <div className="tg">
      <div className="tg-head">
        <div className="tg-kind" role="tablist" aria-label="Packs">
          <button
            type="button"
            role="tab"
            id="tg-tab-themes"
            aria-controls="tg-panel-themes"
            aria-selected={kind === "themes"}
            tabIndex={kind === "themes" ? 0 : -1}
            onClick={() => setKind("themes")}
            onKeyDown={onKindKey}
          >
            Themes
          </button>
          <button
            type="button"
            role="tab"
            id="tg-tab-icons"
            aria-controls="tg-panel-icons"
            aria-selected={kind === "icons"}
            tabIndex={kind === "icons" ? 0 : -1}
            onClick={() => setKind("icons")}
            onKeyDown={onKindKey}
          >
            Icon packs
          </button>
        </div>
        {kind === "themes" && <span className="tg-count">{entries.length} themes installed</span>}
      </div>

      {kind === "themes" && (
        <div className="tg-options settings-group" aria-label="Appearance">
          <div className="set-row">
            <div className="set-copy">
              <div className="set-label">Follow system</div>
              <div className="set-hint">Switch between two themes with the desktop appearance.</div>
            </div>
            <div className="set-control tg-appearance-control">
              {followsSystem && (
                <div className="tg-slots">
                  <label className="tg-slot">
                    <span className="tg-slot-label">Light</span>
                    <select aria-label="Theme for a light desktop" value={light} onChange={(e) => onLight(e.target.value)}>
                      {optionsFor("light", light).map((t) => (
                        <option key={t.id} value={t.id} disabled={!!t.problem}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="tg-slot">
                    <span className="tg-slot-label">Dark</span>
                    <select aria-label="Theme for a dark desktop" value={dark} onChange={(e) => onDark(e.target.value)}>
                      {optionsFor("dark", dark).map((t) => (
                        <option key={t.id} value={t.id} disabled={!!t.problem}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
              <span className="tg-switch">
                <button
                  type="button"
                  role="switch"
                  aria-checked={followsSystem}
                  aria-label="Follow the system appearance"
                  className="set-switch"
                  onClick={() => onFollow(!followsSystem)}
                >
                  <span />
                </button>
              </span>
            </div>
          </div>
          <div className="set-row">
            <div className="set-copy">
              <div className="set-label">Transparent window</div>
              <div className="set-hint">Translucent chrome, with an optional picture for this theme's preview.</div>
            </div>
            <div className="set-control tg-appearance-control">
              {glass && (
                <span className="tg-bg">
                  <button
                    type="button"
                    className="settings-btn tg-picture"
                    onClick={() => void pickBackground()}
                    title={`Pick a preview picture for ${chosen?.label ?? "this theme"}`}
                  >
                    <ImageIcon aria-hidden />
                    Picture…
                  </button>
                  {hasStoredBg && (
                    <button
                      type="button"
                      className="tg-icon-btn"
                      aria-label="Remove the picture"
                      title="Use the drawn horizon instead"
                      onClick={() => void clearBackground()}
                    >
                      <Trash2 />
                    </button>
                  )}
                </span>
              )}
              <span className="tg-switch">
                <button
                  type="button"
                  role="switch"
                  aria-checked={glass}
                  aria-label="Transparent window"
                  className="set-switch"
                  onClick={() => onGlass(!glass)}
                >
                  <span />
                </button>
              </span>
            </div>
          </div>
        </div>
      )}

      <div className="tg-empty" role="tabpanel" id="tg-panel-icons" aria-labelledby="tg-tab-icons" hidden={kind !== "icons"}>
        <p>Icon packs are not here yet.</p>
        <p>The page, the preview and the pack folder are ready for them; the next step adds the glyph sets.</p>
      </div>
      <div className="tg-body" role="tabpanel" id="tg-panel-themes" aria-labelledby="tg-tab-themes" hidden={kind !== "themes"}>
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
          {/* With System on these choose the slot, so a light slot never lists dark themes and the reverse. */}
          <div className="tg-filter" role="group" aria-label={followsSystem ? "Slot to edit" : "Filter by appearance"}>
            {followsSystem ? (
              <>
                {(["light", "dark"] as const).map((id) => (
                  <button key={id} type="button" aria-pressed={slot === id} onClick={() => setSlot(id)}>
                    {id === "light" ? "Light" : "Dark"}
                  </button>
                ))}
              </>
            ) : (
              <>
                {(
                  [
                    ["all", "All"],
                    ["dark", "Dark"],
                    ["light", "Light"],
                  ] as const
                ).map(([id, label]) => (
                  <button key={id} type="button" aria-pressed={tone === id} onClick={() => setTone(id)}>
                    {label}
                  </button>
                ))}
              </>
            )}
          </div>
          <div className="tg-list" role="listbox" aria-label="Themes" ref={listRef}>
            {shown.map((t) => (
              <div
                key={t.id}
                data-theme={t.id}
                role="option"
                aria-selected={sel === t.id}
                tabIndex={t.id === tabStop ? 0 : -1}
                className={t.problem ? "tg-row broken" : "tg-row"}
                onFocus={() => setSel(t.id)}
                onClick={() => setSel(t.id)}
                onDoubleClick={() => !t.problem && use(t.id)}
                onKeyDown={(e) => onRowKey(e, t)}
              >
                <span className="tg-swatch" style={strip(t.id)} aria-hidden />
                <span className="tg-text">
                  <span className="tg-name">{t.label}</span>
                  <span className={t.problem ? "tg-problem" : t.note ? "tg-note" : "tg-meta"}>
                    {t.problem ?? t.note ?? meta(t)}
                  </span>
                </span>
                {(t.id === applied || (followsSystem && (t.id === light || t.id === dark))) && (
                  <Check className="tg-check" aria-label={checkLabel(t.id)} />
                )}
                {t.pack && (
                  <button
                    type="button"
                    className="tg-remove"
                    aria-label={`Remove ${t.label}`}
                    title="Remove this pack"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPending(t.id); // deleting a hand-built pack is permanent, so ask first
                    }}
                  >
                    <Trash2 />
                  </button>
                )}
              </div>
            ))}
            {!shown.length && <p className="tg-none">No theme matches this search</p>}
          </div>
          {pending && (
            <div className="tg-confirm" role="alertdialog" aria-label="Remove pack">
              <span className="tg-confirm-text">
                Remove “{entries.find((e) => e.id === pending)?.label ?? pending}”? This deletes the pack folder for good.
              </span>
              <button type="button" className="settings-btn save" onClick={() => void remove(pending)}>
                Remove
              </button>
              <button type="button" className="settings-btn" onClick={() => setPending(null)}>
                Cancel
              </button>
            </div>
          )}
          {error && (
            <p className="tg-error" role="alert">
              {error}
            </p>
          )}
          <div className="tg-list-foot">
            <span>
              {shown.length} of {entries.length}
            </span>
            <span className="tg-key-help">
              <kbd>↑↓</kbd> preview <kbd>↵</kbd> apply <kbd>esc</kbd> restore
            </span>
          </div>
        </aside>

        <section className="tg-main" aria-label="Selected theme">
          <header className="tg-preview-head">
            <div className="tg-preview-copy">
              <h2>{chosen?.label ?? "Theme preview"}</h2>
              <p>{chosen ? `${meta(chosen)} · ${lightTheme(chosen.id) ? "Light" : "Dark"}` : "Select a theme"}</p>
            </div>
            <button type="button" className="settings-btn save" disabled={!canUse} onClick={() => use(sel)}>
              {useLabel}
            </button>
          </header>
          <div className="tg-preview" ref={panel} aria-label="Theme preview">
            {glass && (bg ? <img className="tg-wallpaper" src={bg} alt="" onError={() => setBg("")} /> : <Wallpaper />)}
            <div className="tg-app">
              <div className="tg-titlebar">
                <span className="tg-project">~/code/ayaz</span>
                <div className="tg-tabs" role="tablist" aria-label="Preview files">
                  {SAMPLES.map(([id, name]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={sample === id}
                      className="tg-tab"
                      onClick={() => setSample(id)}
                    >
                      <Glyph icon={fileIcon(name)} />
                      {name}
                    </button>
                  ))}
                </div>
                <span className="tg-tools">
                  <kbd>⌘K</kbd>
                </span>
              </div>

              <div className="tg-appbody">
                <aside className="tg-sidebar">
                  <div className="tg-sidetabs">
                    <span className="tg-sidetab files active" title="Files">
                      <Files aria-hidden />
                    </span>
                    <span className="tg-sidetab git" title="Git">
                      <GitBranch aria-hidden />
                    </span>
                  </div>
                  <div className="tg-tree" aria-hidden>
                    {TREE.map((name, i) => (
                      <div
                        key={name}
                        className={name === sampleName ? "tg-entry active" : "tg-entry"}
                        style={{ paddingLeft: 8 + (i > 0 ? 16 : 0) }}
                      >
                        <Glyph icon={i === 0 ? folderIcon(true, name) : fileIcon(name)} />
                        {name}
                      </div>
                    ))}
                  </div>
                </aside>

                <section className="tg-editor">
                  <div className="tg-file">
                    {sample === "ts" && <CodeSample />}
                    {sample === "md" && <MdSample />}
                    {sample === "img" && (
                      <div className="tg-photo">
                        {bg ? <img src={bg} alt="" onError={() => setBg("")} /> : <Wallpaper id="tg-photo-sky" />}
                        <span>PNG</span>
                      </div>
                    )}
                  </div>
                </section>
              </div>

              <div className="tg-statusbar">
                <span className="tg-mode">normal</span>
                <span>{sampleName}</span>
                <span className="tg-status-right">
                  <span className="tg-branch">main ↑1</span>
                </span>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
