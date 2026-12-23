// What a marketplace card shows of a pack, and the dialog that tries it: an installed theme or icon pack is drawn in a
// small working copy of the app, an installed plugin runs on sample text, anything else only has the catalogue's picture.
import DOMPurify from "dompurify";
import MarkdownIt from "markdown-it";
import { ChevronLeft, ChevronRight, Moon, Puzzle, Sun } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { backend } from "../core/backend";
import { loadSettings, settings, systemIsDark, themeSpecs } from "../core/settings";
import { writeSettings } from "../core/settingsJsonc";
import { highlightStyle } from "../theme/cm-theme";
import { applyIconPack, iconPacks, useIconPack } from "../theme/iconPacks";
import { isLight, resolveTheme, themeVars, type Theme } from "../theme/themes";
import { errText } from "./commands/context";
import { AppPreview, INITIAL_OPEN_FILES } from "./themePreview";
import "./themeGallery.css";

export interface Look {
  kind: "themes" | "icons" | "plugins";
  id: string;
  name: string;
  installed: boolean; // and usable: a broken pack cannot be drawn
  picture?: string; // the catalogue's
  description?: string;
  readme?: boolean; // the catalogue has one for this plugin
}

const SAMPLE_NAMES = ["ts", "tsx", "js", "go", "rs", "py", "json", "md", "css", "html", "sh", "png"];

const themeOf = (id: string): Theme | null => {
  try {
    return resolveTheme(id, themeSpecs());
  } catch {
    return null;
  }
};

export function LookThumb({ look }: { look: Look }) {
  if (look.kind === "plugins") {
    return (
      <span className="mk-thumb mk-tile" aria-hidden>
        <Puzzle />
      </span>
    );
  }
  const pack = look.kind === "icons" && look.installed ? iconPacks()[look.id] : undefined;
  if (pack) {
    const named = SAMPLE_NAMES.flatMap((n) => (pack.file[n] ? [pack.file[n]] : []));
    const glyphs = (named.length ? named : [...Object.values(pack.file), ...Object.values(pack.folder)]).slice(0, 12);
    return (
      <span className="mk-thumb mk-glyphs" aria-hidden>
        {glyphs.map(([glyph, color], i) => (
          <span key={i} className="glyph" style={{ color }}>
            {glyph}
          </span>
        ))}
      </span>
    );
  }
  if (look.picture) {
    return <img className="mk-thumb" src={look.picture} alt="" loading="lazy" />;
  }
  const theme = look.kind === "themes" && look.installed ? themeOf(look.id) : null;
  return (
    <span className="mk-thumb mk-strip" aria-hidden>
      {theme &&
        [theme.ui.bg0, theme.ui.bg1, theme.ui.fg1, theme.ui.accent, theme.syntax.keyword, theme.syntax.string].map((c, i) => (
          <span key={i} style={{ background: c }} />
        ))}
    </span>
  );
}

function Swatches({ theme }: { theme: Theme }) {
  return (
    <div className="mk-palette">
      {(["ui", "syntax"] as const).map((group) => (
        <section key={group}>
          <h3>{group === "ui" ? "Interface" : "Syntax"}</h3>
          <ul>
            {Object.entries(theme[group]).map(([name, color]) => (
              <li key={name}>
                <span className="mk-swatch" style={{ background: color }} />
                <span>{name}</span>
                <code>{color}</code>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function App({ theme }: { theme: Theme | null }) {
  useIconPack(); // draw again once the pack to try is in use
  const panel = useRef<HTMLDivElement>(null);
  const [activeFile, setActiveFile] = useState("src/main.ts");
  const [openFiles, setOpenFiles] = useState(INITIAL_OPEN_FILES);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (theme) {
      themeVars(theme, false, panel.current!.style);
    }
  }, [theme]);
  return (
    <div className="tg-preview" ref={panel}>
      <AppPreview
        activeFile={activeFile}
        openFiles={openFiles}
        collapsedFolders={collapsed}
        onOpenFile={(path) => {
          setActiveFile(path);
          setOpenFiles((open) => (open.includes(path) ? open : [...open, path]));
        }}
        onToggleFolder={(path) =>
          setCollapsed((was) => {
            const next = new Set(was);
            if (!next.delete(path)) {
              next.add(path);
            }
            return next;
          })
        }
      />
    </div>
  );
}

// The setting a look goes into: with Follow system the theme of the side the desktop is on.
const settingFor = (kind: "themes" | "icons") =>
  kind === "icons" ? "iconPack" : settings().themeFollowsSystem ? (systemIsDark() ? "themeDark" : "themeLight") : "theme";

const SAMPLE = "pear\napple\ncherry\nbanana\napple\n\nThe quick brown fox jumps over the lazy dog.";

// The plugin itself on text the reader may change: it gets no files and no network, so running it shows what it does.
function PluginTry({ id }: { id: string }) {
  const [input, setInput] = useState(SAMPLE);
  const [result, setResult] = useState<{ text: string; replace: boolean } | null>(null);
  const [error, setError] = useState("");
  const run = async (text: string) => {
    setError("");
    try {
      setResult(await backend.runPlugin(id, text));
    } catch (e) {
      setResult(null);
      setError(errText(e));
    }
  };
  useEffect(() => void run(SAMPLE), []);
  return (
    <div className="mk-try">
      <label>
        Input
        <textarea value={input} spellCheck={false} onChange={(e) => setInput(e.target.value)} />
      </label>
      <label>
        {result && !result.replace ? "Message" : "Output"}
        <textarea readOnly value={result?.text ?? ""} />
      </label>
      {error && (
        <div className="mk-banner" role="alert">
          {error}
        </div>
      )}
      <button type="button" className="mk-btn" onClick={() => void run(input)}>
        Run
      </button>
    </div>
  );
}

// A readme is text from the network: no raw HTML, no pictures that would load from elsewhere.
const markdown = new MarkdownIt({ html: false, linkify: true }).disable("image");

function Readme({ id }: { id: string }) {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    backend.pluginReadme(id).then(
      (text) => setHtml(DOMPurify.sanitize(markdown.render(text))),
      (e: unknown) => setError(errText(e)),
    );
  }, [id]);
  if (error) {
    return (
      <div className="mk-banner" role="alert">
        Readme: {error}
      </div>
    );
  }
  if (html === null) {
    return <p className="mk-note">Loading the readme…</p>;
  }
  return (
    <div
      className="mk-readme"
      tabIndex={0}
      aria-label="Readme"
      dangerouslySetInnerHTML={{ __html: html }}
      // a link would replace the app: it opens in the system browser instead
      onClick={(e) => {
        const link = (e.target as Element).closest("a");
        if (link) {
          e.preventDefault();
          const url = link.getAttribute("href") ?? "";
          if (/^https?:/i.test(url)) {
            void backend.openURL(url);
          }
        }
      }}
    />
  );
}

export function LookDialog({ look, onStep, onClose }: { look: Look; onStep(delta: 1 | -1): void; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [colors, setColors] = useState(false);
  const [reading, setReading] = useState(true); // an installed plugin with a readme shows it first
  const theme = useMemo(
    () => (look.kind === "themes" && look.installed ? themeOf(look.id) : null),
    [look.id, look.kind, look.installed],
  );
  const inUse = look.kind !== "plugins" && settings()[settingFor(look.kind)] === look.id;
  // where the press began: a drag that ends outside (selecting a colour) must not close
  const pressedOutside = useRef(false);
  const outside = (e: React.MouseEvent) => {
    const box = ref.current!.getBoundingClientRect();
    return e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom;
  };
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.focus(); // showModal picks the first button, which then looks selected
    return () => dialog.close();
  }, []);
  // The editor's highlight style reaches the page only once an EditorView exists; the start page has none.
  useEffect(() => {
    const style = document.createElement("style");
    style.textContent = highlightStyle.module?.getRules() ?? "";
    document.head.append(style);
    return () => style.remove();
  }, []);
  // Trying an icon pack puts it in use; closing goes back to the one settings.json names.
  useEffect(() => {
    if (look.kind !== "icons" || !look.installed) {
      return;
    }
    applyIconPack(look.id);
    return () => applyIconPack(settings().iconPack);
  }, [look]);

  const use = async () => {
    if (look.kind === "plugins") {
      return;
    }
    try {
      const text = await backend.settings();
      const next = writeSettings(text, { [settingFor(look.kind)]: look.id });
      await backend.saveSettings(text, next);
      loadSettings(next);
      onClose();
    } catch (e) {
      setError(errText(e));
    }
  };

  return (
    <dialog
      ref={ref}
      className="mk-dialog mk-look"
      tabIndex={-1}
      aria-label={`Preview ${look.name}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => (pressedOutside.current = outside(e))}
      onClick={(e) => {
        // a key press on a button clicks at 0,0: only a real press that began outside counts
        if (pressedOutside.current && e.detail > 0 && outside(e)) {
          onClose();
        }
      }}
      onKeyDown={(e) => {
        const typing = (e.target as Element).closest("textarea"); // the arrows move the caret there
        if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          onStep(e.key === "ArrowLeft" ? -1 : 1);
        }
      }}
    >
      <header className="mk-look-head">
        <button type="button" className="mk-btn mk-step" aria-label="Previous" title="Previous (←)" onClick={() => onStep(-1)}>
          <ChevronLeft aria-hidden />
        </button>
        <button type="button" className="mk-btn mk-step" aria-label="Next" title="Next (→)" onClick={() => onStep(1)}>
          <ChevronRight aria-hidden />
        </button>
        <div className="mk-look-title">
          <h2>{look.name}</h2>
          <p className="mk-meta">
            {theme && (
              <span className="mk-chip">
                {isLight(theme.ui.bg1) ? <Sun aria-hidden /> : <Moon aria-hidden />}
                {isLight(theme.ui.bg1) ? "Light" : "Dark"}
              </span>
            )}
            {look.description}
          </p>
        </div>
        {theme && (
          <div className="mk-kinds" role="group" aria-label="View">
            <button type="button" aria-pressed={!colors} onClick={() => setColors(false)}>
              Code
            </button>
            <button type="button" aria-pressed={colors} onClick={() => setColors(true)}>
              Colors
            </button>
          </div>
        )}
        {look.installed && look.readme && (
          <div className="mk-kinds" role="group" aria-label="View">
            <button type="button" aria-pressed={reading} onClick={() => setReading(true)}>
              Readme
            </button>
            <button type="button" aria-pressed={!reading} onClick={() => setReading(false)}>
              Try
            </button>
          </div>
        )}
        <button type="button" className="mk-btn" onClick={onClose}>
          Close
        </button>
        {look.installed && look.kind !== "plugins" && (
          <button type="button" className="mk-btn primary" disabled={inUse} onClick={() => void use()}>
            {inUse ? "In use" : "Use"}
          </button>
        )}
      </header>
      {error && (
        <div className="mk-banner" role="alert">
          {error}
        </div>
      )}
      {theme && colors ? (
        <Swatches theme={theme} />
      ) : look.readme && (reading || !look.installed) ? (
        <Readme key={look.id} id={look.id} />
      ) : look.installed ? (
        look.kind === "plugins" ? (
          <PluginTry key={look.id} id={look.id} />
        ) : (
          <App theme={theme} />
        )
      ) : (
        <>
          {look.picture && <img className="mk-picture" src={look.picture} alt="" />}
          <p className="mk-note">Install it to try it here.</p>
        </>
      )}
    </dialog>
  );
}
