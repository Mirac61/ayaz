import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  FilePlus,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Image as ImageIcon,
  ListChevronsDownUp,
  Search,
  Download,
  Trash2,
} from "lucide-react";
import { backend, type CatalogPack } from "../core/backend";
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
import {
  DEFAULT_THEME,
  installedThemes,
  isBuiltinTheme,
  isLight,
  resolveTheme,
  themeVars,
  type ThemeSpec,
} from "../theme/themes";
import { highlightStyle } from "../theme/cm-theme";
import { fileIcon, folderIcon } from "../theme/icons";
import {
  applyIconPack,
  iconPacks as installedIconPacks,
  installIconPacks,
  useIconPack,
  type PackIconFile,
} from "../theme/iconPacks";
import { CataloguePane } from "./CataloguePane";
import { rowKey, usePackCatalog } from "./usePackCatalog";
import { colorLines, type Span } from "./preview";
import "./themeGallery.css";

// One sample per language the tree shows, each coloured with the theme's own syntax palette through loadLanguage. The
// lines stay short: the preview pane is a third of a settings window, and code scrolls rather than wraps.
const SAMPLES: Record<string, string> = {
  ts: `type Palette = { name: string; colors: string[] };

// the editor paints these runs with the theme's syntax colours
const rgb = (hex: string) =>
  Number.parseInt(hex.slice(1), 16);

export function contrast(palette: Palette): number {
  const [bg, fg] = palette.colors;
  return Math.abs(rgb(fg) - rgb(bg));
}

const themes = ["dracula", "nord", "latte"];`,
  js: `// the editor paints these runs with the theme's colours
const rgb = (hex) =>
  Number.parseInt(hex.slice(1), 16);

export function contrast(palette) {
  const [bg, fg] = palette.colors;
  return Math.abs(rgb(fg) - rgb(bg));
}`,
  go: `package palette

// contrast is the distance between two theme colours
func contrast(p Palette) int {
	bg, fg := p.Colors[0], p.Colors[1]
	return abs(rgb(fg) - rgb(bg))
}`,
  rs: `struct Palette {
    name: String,
    colors: Vec<&'static str>,
}

// the editor paints these runs
fn contrast(p: &Palette) -> i32 {
    let bg = rgb(p.colors[0]);
    (rgb(p.colors[1]) - bg).abs()
}`,
  py: `# the editor paints these runs
def rgb(hex_color: str) -> int:
    return int(hex_color[1:], 16)


def contrast(palette) -> int:
    bg, fg = palette["colors"]
    return abs(rgb(fg) - rgb(bg))`,
  c: `/* the editor paints these runs */
static int rgb(const char *hex) {
	return (int)strtol(hex + 1, NULL, 16);
}

int contrast(struct palette p) {
	return abs(rgb(p.fg) - rgb(p.bg));
}`,
  sh: `# the editor paints these runs
rgb() {
  printf '%d' "0x\${1#\\#}"
}

contrast() {
  echo $(( $(rgb "$2") - $(rgb "$1") ))
}`,
  css: `:root {
  /* the editor paints these runs */
  --bg-0: #181616;
  --accent: #8ba4b0;
}`,
};

// The sample for a file: its extension, else TypeScript, so a preview never shows an empty editor.
const sampleText = (path: string) => SAMPLES[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? SAMPLES.ts;

// A deliberately mixed, open project tree. Its rows mirror Tree.tsx, including the fixed row height and depth guides.
const TREE_ROW = 28;
type PreviewRow = { path: string; name: string; dir: boolean; depth: number };
const TREE: PreviewRow[] = [
  { path: "src", name: "src", dir: true, depth: 0 },
  { path: "src/main.ts", name: "main.ts", dir: false, depth: 1 },
  { path: "src/components", name: "components", dir: true, depth: 1 },
  { path: "src/components/App.tsx", name: "App.tsx", dir: false, depth: 2 },
  { path: "src/components/styles.css", name: "styles.css", dir: false, depth: 2 },
  { path: "src/handler", name: "handler", dir: true, depth: 1 },
  { path: "src/handler/handler.go", name: "handler.go", dir: false, depth: 2 },
  { path: "src/models", name: "models", dir: true, depth: 1 },
  { path: "src/models/native.c", name: "native.c", dir: false, depth: 2 },
  { path: "src/repository", name: "repository", dir: true, depth: 1 },
  { path: "src/repository/repository.rs", name: "repository.rs", dir: false, depth: 2 },
  { path: "src/routes", name: "routes", dir: true, depth: 1 },
  { path: "src/routes/router.js", name: "router.js", dir: false, depth: 2 },
  { path: "src/service", name: "service", dir: true, depth: 1 },
  { path: "src/service/service.py", name: "service.py", dir: false, depth: 2 },
  { path: "tests", name: "tests", dir: true, depth: 0 },
  { path: "tests/example.cpp", name: "example.cpp", dir: false, depth: 1 },
  { path: "scripts", name: "scripts", dir: true, depth: 0 },
  { path: "scripts/build.sh", name: "build.sh", dir: false, depth: 1 },
  { path: "docs", name: "docs", dir: true, depth: 0 },
  { path: "docs/guide.md", name: "guide.md", dir: false, depth: 1 },
  { path: "README.md", name: "README.md", dir: false, depth: 0 },
  { path: "preview.png", name: "preview.png", dir: false, depth: 0 },
  { path: "package.json", name: "package.json", dir: false, depth: 0 },
];

type Sample = "code" | "md" | "img";

const INITIAL_OPEN_FILES = ["src/main.ts", "README.md", "preview.png"];
const sampleKind = (path: string): Sample => {
  if (path.endsWith(".md")) {
    return "md";
  }
  if (path.endsWith(".png")) {
    return "img";
  }
  return "code";
};

const Glyph = ({ icon: [glyph, color] }: { icon: [string, string] }) => (
  <span className="glyph tg-glyph" style={{ color }} aria-hidden>
    {glyph}
  </span>
);

function CodeSample({ path }: { path: string }) {
  const code = sampleText(path);
  const [spans, setSpans] = useState<Span[][] | null>(null);
  useEffect(() => {
    let live = true;
    setSpans(null);
    void colorLines(path, code).then((s) => live && setSpans(s));
    return () => {
      live = false;
    };
  }, [path, code]);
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
        : code}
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

// The mini app both tabs preview: its tabs, tree and status line draw the glyphs of the pack in use.
function AppPreview({
  activeFile,
  openFiles,
  collapsedFolders,
  onOpenFile,
  onToggleFolder,
  picture,
  onPictureBroken,
}: {
  activeFile: string;
  openFiles: string[];
  collapsedFolders: ReadonlySet<string>;
  onOpenFile(path: string): void;
  onToggleFolder(path: string): void;
  picture?: string; // the selected theme's stored picture; without it the preview.png tab stays empty
  onPictureBroken?(): void;
}) {
  const sampleName = TREE.find((row) => row.path === activeFile)?.name ?? activeFile;
  const sample = sampleKind(activeFile);
  const visibleRows = TREE.filter(({ path }) => {
    for (const folder of collapsedFolders) {
      if (path.startsWith(`${folder}/`)) {
        return false;
      }
    }
    return true;
  });
  const activate = (row: PreviewRow) => {
    if (row.dir) {
      onToggleFolder(row.path);
    } else {
      onOpenFile(row.path);
    }
  };
  return (
    <div className="tg-app">
      <div className="tg-titlebar">
        <span className="tg-project">~/code/ayaz</span>
        <div className="tg-tabs" role="tablist" aria-label="Preview files">
          {openFiles.map((path) => {
            const name = TREE.find((row) => row.path === path)?.name ?? path;
            return (
              <button
                key={path}
                ref={activeFile === path ? (el) => el?.scrollIntoView({ block: "nearest", inline: "nearest" }) : undefined}
                type="button"
                role="tab"
                aria-selected={activeFile === path}
                className="tg-tab"
                onClick={() => onOpenFile(path)}
              >
                <Glyph icon={fileIcon(name)} />
                {name}
              </button>
            );
          })}
        </div>
        <span className="tg-tools">
          <kbd>⌘K</kbd>
        </span>
      </div>

      <div className="tg-appbody">
        <aside className="tg-sidebar">
          <div className="tg-sidetabs" aria-hidden>
            <span className="tg-sidetab files active" title="Files">
              <FolderOpen />
            </span>
            <span className="tg-sidetab git" title="Git">
              <GitBranch />
            </span>
            <span className="tg-sidetools">
              <FilePlus />
              <FolderPlus />
              <ListChevronsDownUp />
            </span>
          </div>
          <div className="tg-tree tree" role="tree" aria-label="File tree preview">
            <div className="tree-rows" style={{ height: visibleRows.length * TREE_ROW, position: "relative" }}>
              {visibleRows.map((row, i) => {
                const { path, name, dir, depth } = row;
                const active = !dir && activeFile === path;
                const open = dir && !collapsedFolders.has(path);
                return (
                  <div
                    key={path}
                    role="treeitem"
                    aria-selected={active}
                    aria-expanded={dir ? open : undefined}
                    tabIndex={0}
                    className={active ? "tree-row cursor tg-entry active" : "tree-row tg-entry"}
                    style={{ top: i * TREE_ROW, height: TREE_ROW, paddingLeft: 8 + depth * 16, ...{ "--depth": depth } }}
                    onClick={() => activate(row)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        activate(row);
                      }
                    }}
                  >
                    <span className="tree-chevron" aria-hidden>
                      {dir ? (open ? "\uf47c" : "\uf460") : ""}
                    </span>
                    <Glyph icon={dir ? folderIcon(open, name) : fileIcon(name)} />
                    <span className={dir ? "tree-name dir" : "tree-name"}>{name}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </aside>

        <section className="tg-editor">
          <div className="tg-file">
            {sample === "code" && <CodeSample path={activeFile} />}
            {sample === "md" && <MdSample />}
            {sample === "img" && (
              <div className="tg-photo">
                {picture ? <img src={picture} alt="" onError={onPictureBroken} /> : null}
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
  );
}

// One row of the Icon packs list: the pack's id, what to call it, and what to say under the name.
type IconRow = { id: string; label: string; meta: string; problem?: string };

// Reads can finish out of order, so each list counts its own and only the newest answer lands. The count outlives a
// gallery: a read started by one that was left must not overwrite what the next one read.
const packRead = { themes: 0, icons: 0 };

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
  iconPack,
  onPickIconPack,
  onPickThemeAndIcons,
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
  iconPack: string; // the icon pack settings.json names; "" is the editor's own glyphs
  onPickIconPack(id: string): void;
  onPickThemeAndIcons(id: string, slot?: "light" | "dark"): void; // one atomic write; slot is the current System appearance
}) {
  const [kind, setKind] = useState<"themes" | "icons">("themes");
  const [scope, setScope] = useState<"all" | "installed" | "available">("all"); // installed packs, catalogue, or both
  const [pick, setPick] = useState<CatalogPack | null>(null); // the catalogue row in the list that is selected
  const cat = usePackCatalog();
  const [packs, setPacks] = useState<Awaited<ReturnType<typeof backend.themePacks>>>([]);
  const [sel, setSel] = useState(value);
  const [query, setQuery] = useState("");
  const [tone, setTone] = useState<"all" | "dark" | "light">("all");
  const [activeFile, setActiveFile] = useState(INITIAL_OPEN_FILES[0]);
  const [openFiles, setOpenFiles] = useState<string[]>(INITIAL_OPEN_FILES);
  const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState("");
  const [pending, setPending] = useState<string | null>(null); // the pack a Remove click is asking about
  // The icon packs: what the backend lists, what the list has selected, and what a Remove click is asking about.
  const [ipacks, setIpack] = useState<PackIconFile[]>([]);
  const [iproblems, setIproblems] = useState<Record<string, string>>({}); // the frontend's own verdicts, by pack id
  const [iloaded, setIloaded] = useState(false); // the listing is in, so a missing selection really is missing
  const [isel, setIsel] = useState(iconPack);
  const [ipending, setIpending] = useState<string | null>(null);
  const [ierror, setIerror] = useState("");
  const [bg, setBg] = useState(""); // the selected theme's own picture, a data URL
  const [hasStoredBg, setHasStoredBg] = useState(false);
  // With System on, one slot is being edited at a time: the list offers only themes of that tone.
  const [slot, setSlot] = useState<"light" | "dark">(systemIsDark() ? "dark" : "light");
  const panel = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const iconList = useRef<HTMLDivElement>(null);
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  const [iconFocus, setIconFocus] = useState<string | null>(null);
  // The previews draw with fileIcon/folderIcon, which read the pack in use: drawing again on a change is the point.
  const iconPackInUse = useIconPack();

  // Preview files are local to this gallery: opening one never touches the workspace or its settings.
  const openPreviewFile = (path: string) => {
    setOpenFiles((files) => (files.includes(path) ? files : [...files, path]));
    setActiveFile(path);
  };
  const togglePreviewFolder = (path: string) => {
    setCollapsedFolders((folders) => {
      const next = new Set(folders);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };

  // The Icon packs list: the editor's own glyphs first, then the installed packs in the backend's order. A pack the
  // frontend rejects is shown with that problem: Go only reads the file, so its verdict alone would look healthy.
  const iconRows: IconRow[] = [
    { id: "", label: "Default (built-in)", meta: "The editor's own glyphs" },
    ...ipacks.map((p) => ({
      id: p.id,
      label: p.name?.trim() || p.id,
      meta:
        p.description ||
        (p.author ? p.author + (p.version ? ` · v${p.version}` : "") : p.version ? `v${p.version}` : "Icon pack"),
      problem: p.problem || iproblems[p.id] || undefined,
    })),
  ];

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

  // The pack is installed but its list could not be read: the list says so and offers to read it again.
  const [unread, setUnread] = useState<Partial<Record<"themes" | "icons", { row: CatalogPack; why: string }>>>({});
  // Both lists are read here: once on mount and again after an install or a removal. Only the newest read of a list
  // lands (packRead). installIconPacks hands the packs to the glyph tables.
  const readPacks = (which: "themes" | "icons"): Promise<void> => {
    const id = ++packRead[which];
    if (which === "themes") {
      return backend.themePacks().then((p) => {
        if (packRead.themes === id) {
          setThemePacks(p);
          setPacks(p);
        }
      });
    }
    return backend.iconPacks().then((p) => {
      if (packRead.icons === id) {
        setIproblems(installIconPacks(p).problems);
        setIpack(p);
        setIloaded(true);
      }
    });
  };
  useEffect(() => {
    void readPacks("themes").catch(() => {});
    void readPacks("icons").catch(() => {});
  }, [cat.resumed]);

  // The preview follows the tab: Icon packs shows the pack the list has selected, Themes the one settings.json names,
  // so selecting a pack here never changes the themes preview. It runs again after anything else applied a pack.
  useEffect(() => {
    applyIconPack(kind === "icons" ? isel : iconPack);
  }, [kind, isel, iconPack, ipacks, iconPackInUse]);

  // Leaving the page must not leave a previewed pack in use: settings.json still names another one, and the rest of
  // the window draws with the pack in use.
  const configuredIconPack = useRef(iconPack);
  configuredIconPack.current = iconPack;
  useEffect(() => () => applyIconPack(configuredIconPack.current), []);

  // A selection whose pack is gone falls back to the applied one, or to the editor's own glyphs without it. Before
  // the listing arrives every selection counts as missing, so this waits for it.
  useEffect(() => {
    if (!iloaded) {
      return;
    }
    if (!iconRows.some((r) => r.id === isel)) {
      setIsel(iconRows.some((r) => r.id === iconPack) ? iconPack : "");
    }
  }, [iloaded, iconRows, isel, iconPack]);

  // Esc restores the applied pack and then focuses its row; the effect runs after that render. "" is the built-in
  // row, so only null means that no focus is pending.
  useEffect(() => {
    if (iconFocus === null) {
      return;
    }
    iconList.current?.querySelector<HTMLElement>(`[data-icon="${CSS.escape(iconFocus)}"]`)?.focus();
    setIconFocus(null);
  }, [iconFocus, iconRows]);

  // Derived on every render: a settings.json theme added while the page is open must reach the list without a remount.
  const entries = themeList();

  // The packs the catalogue offers that are not installed: both lists append them, under their own divider, and the
  // scope filter keeps them out. A name the folder list already has is installed and listed there instead.
  const installedIDs = useMemo(
    () => new Set(kind === "themes" ? entries.map((e) => e.id) : ["", ...ipacks.map((p) => p.id)]),
    [kind, entries, ipacks],
  );
  const available = useMemo(() => {
    const all = kind === "themes" ? cat.themes : cat.icons;
    // The search box belongs to the Themes tab; an icon pack must not vanish behind a query it cannot show or clear.
    const q = kind === "themes" ? query.trim().toLowerCase() : "";
    return all
      .filter((r) => !installedIDs.has(r.id))
      .filter((r) => !q || `${r.name} ${r.id} ${r.description ?? ""}`.toLowerCase().includes(q));
  }, [kind, cat.themes, cat.icons, installedIDs, query]);
  const pickInstalled = !!pick && installedIDs.has(pick.id);
  // The picture is only shown behind a transparent preview or in the preview.png tab; reading it on every arrow
  // key while neither is visible would be a pile of needless reads.
  const showsPicture = glass || sampleKind(activeFile) === "img";
  useEffect(() => {
    if (!showsPicture) {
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
  }, [sel, showsPicture]);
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

  // Only the panel gets the preview's variables: the rest of the window keeps the current theme. Browse paints the
  // installed pack its card points at, so a click there shows the theme itself before anything is applied.
  const previewId = kind === "icons" ? themeName() : pickInstalled && pick ? pick.id : sel;
  useEffect(() => {
    const el = panel.current;
    if (!el) {
      return;
    }
    try {
      themeVars(resolveTheme(previewId, themeSpecs()), glass, el.style);
    } catch {
      /* a name without a theme keeps the last colours */
    }
  }, [previewId, glass, packs, entries]); // packs and settings themes: a name that arrives later must still paint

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
  // on the next start), so refuse before anything is removed. A theme that is already broken cannot get worse.
  const canRemove = (id: string) => {
    const before = { ...installedThemes(packs).specs, ...settings().themes };
    const after = { ...installedThemes(packs.filter((p) => p.id !== id)).specs, ...settings().themes };
    const resolves = (name: string, seen: Record<string, ThemeSpec>) => {
      try {
        resolveTheme(name, seen);
        return true;
      } catch {
        return false;
      }
    };
    for (const name of Object.keys(settings().themes)) {
      if (!resolves(name, after) && resolves(name, before)) {
        throw new Error(name);
      }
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
      await readPacks("themes").catch(() => {}); // the folder is gone; the next start lists it anew
      listRef.current?.focus(); // the removed row is gone; the list keeps the keyboard in place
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

  // An icon pack folder is always hand-built, so the same confirmation comes first.
  const removeIconPack = async (id: string) => {
    setIpending(null);
    setIerror("");
    // A removed pack that settings.json still names would leave a dead id: write the built-ins back, the same
    // fallback a theme pack gets from the page.
    const wasInUse = iconPack === id;
    try {
      await backend.removeIconPack(id);
      const remaining = ipacks.filter((p) => p.id !== id);
      // The folder is gone: complete the local removal and hand the rest to the glyph tables before any refresh fails.
      setIproblems(installIconPacks(remaining).problems);
      setIpack(remaining);
      await readPacks("icons").catch(() => {}); // the folder is gone; the next start lists it anew
      if (wasInUse) {
        onPickIconPack("");
      }
      iconList.current?.focus();
    } catch (e) {
      setIerror(e instanceof Error ? e.message : String(e));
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
  // Built-ins and installed theme packs pair with a healthy icon pack only by their exact shared id. Never pair
  // settings-only themes; the Browse tab asks the same question for the theme it has selected.
  const pairFor = (id: string) => {
    const entry = entries.find((e) => e.id === id);
    if (!entry || entry.problem || !(isBuiltinTheme(id) || entry.pack) || iconPack === id) {
      return undefined;
    }
    return ipacks.find((p) => p.id === id && !p.problem && installedIconPacks()[p.id]);
  };
  // The same for the icon packs: a broken pack can be selected and removed, not used.
  const chosenIcon = iconRows.find((r) => r.id === isel);
  const canUseIcon = !!chosenIcon && !chosenIcon.problem;
  const useLabel = followsSystem ? `Use for ${slot}` : "Use theme";
  // In System mode the explicit action fills only the current slot; the icons remain global.
  const useWithIcons = (id: string) => {
    const icon = pairFor(id);
    if (!icon) {
      return;
    }
    setIsel(icon.id);
    if (followsSystem) {
      onPickThemeAndIcons(icon.id, slot);
    } else {
      onPickThemeAndIcons(icon.id);
    }
  };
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

  const onIconRowKey = (e: React.KeyboardEvent, r: IconRow) => {
    if (e.target !== e.currentTarget) {
      return; // the Remove button keeps its own keys
    }
    if (e.key === "Enter" && !r.problem) {
      onPickIconPack(r.id);
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setIsel(iconPack); // Esc restores the pack settings.json names
      setIconFocus(iconPack);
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
    setPick(null);
    tabs[next].focus();
  };

  // The preview panel both tabs share: the Themes list paints the theme it has selected, Browse the pack it clicked.
  // `picture` is the stored background of the theme in use, which only the Themes list loads.
  const previewFor = (
    id: string,
    picture = bg,
    head?: { title: string; sub: string; useLabel: string; onUse: () => void; canUse: boolean },
  ) => {
    const entry = entries.find((e) => e.id === id);
    // A row the filter hid may still be painted, but it must not leave Use theme armed (the list keeps the outcome).
    const listed = kind === "icons" || shown.some((e) => e.id === id);
    const usable = !!entry && !entry.problem && listed;
    const pair = pairFor(id);
    const pairName = pair?.name?.trim() || pair?.id;
    return (
      <section className="tg-main" aria-label="Selected theme">
        <header className="tg-preview-head">
          <div className="tg-preview-copy">
            <h2>{head?.title ?? entry?.label ?? "Theme preview"}</h2>
            <p>{head?.sub ?? (entry ? `${meta(entry)} · ${lightTheme(id) ? "Light" : "Dark"}` : "Select a theme")}</p>
            {!head && pair && (
              <p className="tg-icon-match">
                Matching icon pack: {pairName}
                {followsSystem ? " · used in light and dark mode" : ""}
              </p>
            )}
          </div>
          <div className="tg-preview-actions">
            {!head && pair && (
              <button
                type="button"
                className="settings-btn tg-use-pair"
                aria-label={
                  followsSystem
                    ? `Use ${entry?.label ?? "theme"} for ${slot} and ${pairName} everywhere`
                    : `Use ${entry?.label ?? "theme"} and ${pairName} everywhere`
                }
                disabled={!usable}
                onClick={() => useWithIcons(id)}
              >
                {followsSystem ? `Use for ${slot} + icons everywhere` : "Use theme + icons everywhere"}
              </button>
            )}
            {head ? (
              <button type="button" className="settings-btn save" disabled={!head.canUse} onClick={head.onUse}>
                {head.useLabel}
              </button>
            ) : (
              <button type="button" className="settings-btn save" disabled={!usable} onClick={() => use(id)}>
                {useLabel}
              </button>
            )}
          </div>
        </header>
        <div className="tg-preview" ref={panel} aria-label="Theme preview">
          {glass && picture ? <img className="tg-wallpaper" src={picture} alt="" onError={() => setBg("")} /> : null}
          <AppPreview
            activeFile={activeFile}
            openFiles={openFiles}
            collapsedFolders={collapsedFolders}
            onOpenFile={openPreviewFile}
            onToggleFolder={togglePreviewFolder}
            picture={picture}
            onPictureBroken={() => setBg("")}
          />
        </div>
      </section>
    );
  };

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // One install for the row's button and its double click: the folders are read again and the new pack is selected, so
  // the preview turns from the catalogue picture into the real theme.
  const installRow = (row: CatalogPack) => {
    if (cat.busy[rowKey(kind, row.id)]) {
      return;
    }
    cat.install(kind, row.id, () => {
      // A gallery that was left meanwhile does nothing: the one mounted now reads the lists itself.
      if (mounted.current) {
        setPick(null);
        showInstalled(kind, row);
      }
    });
  };

  // Selects the installed pack once its list is read; a failed read must not select an id the list lacks.
  const showInstalled = (which: "themes" | "icons", row: CatalogPack) => {
    setUnread((m) => ({ ...m, [which]: undefined }));
    void readPacks(which).then(
      () => (which === "themes" ? setSel(row.id) : setIsel(row.id)),
      (e: unknown) => {
        const why = `Installed ${row.name || row.id}, but the pack list could not be read: ${e instanceof Error ? e.message : String(e)}`;
        setUnread((m) => ({ ...m, [which]: { row, why } }));
      },
    );
  };

  // One catalogue row, in both lists: a click shows it (its own pane until it is installed), the download button
  // installs it and hands the folder list back, so the row turns into an installed one.
  const catalogueRow = (row: CatalogPack) => {
    const k = rowKey(kind, row.id);
    const p = cat.progress[k];
    const percent = p && p.total > 0 ? Math.min(100, Math.round((p.written / p.total) * 100)) : 0;
    const problem = cat.failed[k];
    return (
      <div
        key={row.id}
        role="option"
        aria-selected={pick?.id === row.id}
        data-catalog={row.id}
        className="tg-row tg-available"
        tabIndex={0}
        onClick={() => setPick(row)}
        onDoubleClick={() => installRow(row)}
        onFocus={() => setPick(row)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) {
            return; // the install button keeps its own keys
          }
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setPick(row);
          }
          if (e.key === "Escape") {
            e.preventDefault();
            setPick(null);
            setScope("all"); // "Available" hides the installed row the focus goes back to
            if (kind === "icons") {
              setIsel(iconPack);
              setIconFocus(iconPack);
            } else {
              setSel(applied);
              setQuery("");
              setTone("all");
              if (followsSystem) {
                setSlot(systemIsDark() ? "dark" : "light");
              }
              setFocusTarget(applied);
            }
          }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const el = e.currentTarget as HTMLElement;
            const rows = [...(el.parentElement?.querySelectorAll<HTMLElement>(".tg-row") ?? [])];
            rows[rows.indexOf(el) + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
          }
        }}
      >
        {row.preview?.url ? (
          <img className="tg-swatch tg-thumb" src={row.preview.url} alt="" loading="lazy" />
        ) : (
          <span className="tg-swatch tg-thumb" aria-hidden />
        )}
        <span className="tg-text">
          <span className="tg-name">{row.name || row.id}</span>
          <span className={problem ? "tg-problem" : "tg-meta"}>
            {problem || [row.version && `v${row.version}`, row.author, "not installed"].filter(Boolean).join(" · ")}
          </span>
          {cat.busy[k] && (
            <span
              className="pc-progress"
              role="progressbar"
              aria-label={`Downloading ${row.name || row.id}`}
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <span className="pc-progress-bar" style={{ width: `${percent}%` }} />
              <span className="pc-progress-label">{p?.total ? `${percent}%` : "…"}</span>
            </span>
          )}
        </span>
        <button
          type="button"
          className="tg-install"
          aria-label={`Install ${row.name || row.id}`}
          title="Install this pack"
          disabled={!!cat.busy[k]}
          onClick={(e) => {
            e.stopPropagation();
            installRow(row);
          }}
        >
          <Download />
        </button>
      </div>
    );
  };

  const scopeFilter = (
    <div className="tg-scope" role="group" aria-label="Show packs">
      {(
        [
          ["all", "All"],
          ["installed", "Installed"],
          ["available", "Available"],
        ] as const
      ).map(([id, label]) => (
        <button key={id} type="button" aria-pressed={scope === id} onClick={() => setScope(id)}>
          {label}
        </button>
      ))}
    </div>
  );

  // What both lists append below the installed packs: the catalogue's state, and the packs that are not in yet.
  const catalogueBlock = (
    <>
      {unread[kind] && (
        <p className="tg-catalog-error tg-unread" role="alert">
          {unread[kind].why}
          <button type="button" className="settings-btn" onClick={() => showInstalled(kind, unread[kind]!.row)}>
            Retry
          </button>
        </p>
      )}
      {cat.error && (
        <p className="tg-catalog-error" role="alert">
          Catalogue: {cat.error}
          <button type="button" className="settings-btn" onClick={cat.reload}>
            Retry
          </button>
        </p>
      )}
      {scope !== "installed" && cat.loading && (
        <>
          <div className="tg-divider">Available in ayaz-packs</div>
          {[0, 1, 2].map((i) => (
            <div key={i} className="tg-skeleton" aria-hidden>
              <span className="tg-swatch tg-skel" />
              <span className="tg-text">
                <span className="tg-skel tg-skel-line" style={{ width: `${52 - i * 8}%` }} />
                <span className="tg-skel tg-skel-line short" style={{ width: `${34 + i * 6}%` }} />
              </span>
            </div>
          ))}
        </>
      )}
      {scope !== "installed" && !cat.loading && available.length > 0 && <div className="tg-divider">Available in ayaz-packs</div>}
      {scope !== "installed" && available.map(catalogueRow)}
      {scope !== "installed" && !cat.loading && !cat.error && available.length === 0 && (
        <p className="tg-none">
          {(kind === "themes" ? cat.themes : cat.icons).every((r) => installedIDs.has(r.id))
            ? "Everything the catalogue lists is installed."
            : "No pack in the catalogue matches this search"}
        </p>
      )}
    </>
  );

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
            onClick={() => {
              setKind("themes");
              setPick(null);
            }}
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
            onClick={() => {
              setKind("icons");
              setPick(null);
            }}
            onKeyDown={onKindKey}
          >
            Icon packs
          </button>
        </div>
        {kind === "themes" && (
          <span className="tg-count">
            {entries.length} themes installed{available.length > 0 ? ` · ${available.length} available` : ""}
          </span>
        )}
        {kind === "icons" && (
          <span className="tg-count">
            {ipacks.length} icon packs installed{available.length > 0 ? ` · ${available.length} available` : ""}
          </span>
        )}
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
                      title="Remove the picture"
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

      {/* The icon packs are drawn only while their tab is open: the hidden panel would only cost rows and a preview. */}
      <div className="tg-body" role="tabpanel" id="tg-panel-icons" aria-labelledby="tg-tab-icons" hidden={kind !== "icons"}>
        {kind === "icons" && (
          <>
            <aside className="tg-side" aria-label="Installed icon packs">
              {scopeFilter}
              <div className="tg-list" role="listbox" aria-label="Icon packs" tabIndex={-1} ref={iconList}>
                {scope !== "available" &&
                  iconRows.map((r) => (
                    <div
                      key={r.id || "default"}
                      data-icon={r.id}
                      role="option"
                      aria-selected={!pick && isel === r.id}
                      tabIndex={r.id === isel || (!chosenIcon && iconRows[0] === r) ? 0 : -1}
                      className={r.problem ? "tg-row broken" : "tg-row"}
                      onFocus={() => {
                        setIsel(r.id);
                        setPick(null);
                      }}
                      onClick={() => {
                        setIsel(r.id);
                        setPick(null);
                      }}
                      onDoubleClick={() => !r.problem && onPickIconPack(r.id)}
                      onKeyDown={(e) => onIconRowKey(e, r)}
                    >
                      <span className="tg-text">
                        <span className="tg-name">{r.label}</span>
                        <span className={r.problem ? "tg-problem" : "tg-meta"}>{r.problem ?? r.meta}</span>
                      </span>
                      {r.id === iconPack && <Check className="tg-check" aria-label="In use" />}
                      {r.id !== "" && r.id !== iconPack && <Check className="tg-installed" aria-label="Installed" />}
                      {r.id !== "" && (
                        <button
                          type="button"
                          className="tg-remove"
                          aria-label={`Remove ${r.label}`}
                          title="Remove this pack"
                          onClick={(e) => {
                            e.stopPropagation();
                            setIpending(r.id); // deleting a hand-built pack is permanent, so ask first
                          }}
                        >
                          <Trash2 />
                        </button>
                      )}
                    </div>
                  ))}
                {catalogueBlock}
              </div>
              {ipending && (
                <div
                  className="tg-confirm"
                  role="alertdialog"
                  aria-label="Remove icon pack"
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      setIpending(null);
                      iconList.current?.focus();
                    }
                  }}
                >
                  <span className="tg-confirm-text">
                    Remove “{iconRows.find((r) => r.id === ipending)?.label ?? ipending}”? This deletes the pack folder for good.
                  </span>
                  <button type="button" className="settings-btn save" autoFocus onClick={() => void removeIconPack(ipending)}>
                    Remove
                  </button>
                  <button type="button" className="settings-btn" onClick={() => setIpending(null)}>
                    Cancel
                  </button>
                </div>
              )}
              {ierror && (
                <p className="tg-error" role="alert">
                  {ierror}
                </p>
              )}
              <div className="tg-list-foot">
                <span>{iconRows.length} packs</span>
                <span className="tg-key-help">
                  <kbd>↑↓</kbd> preview <kbd>↵</kbd> apply <kbd>esc</kbd> restore
                </span>
              </div>
            </aside>

            {pick && !pickInstalled && <CataloguePane row={pick} />}
            <section className="tg-main" aria-label="Selected icon pack" hidden={!!pick && !pickInstalled}>
              <header className="tg-preview-head">
                <div className="tg-preview-copy">
                  <h2>{chosenIcon?.label ?? "Icon pack preview"}</h2>
                  <p>{chosenIcon ? (chosenIcon.problem ?? chosenIcon.meta) : "Select an icon pack"}</p>
                </div>
                <button type="button" className="settings-btn save" disabled={!canUseIcon} onClick={() => onPickIconPack(isel)}>
                  Use pack
                </button>
              </header>
              <div className="tg-preview" aria-label="Icon pack preview">
                <AppPreview
                  activeFile={activeFile}
                  openFiles={openFiles}
                  collapsedFolders={collapsedFolders}
                  onOpenFile={openPreviewFile}
                  onToggleFolder={togglePreviewFolder}
                />
              </div>
            </section>
          </>
        )}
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
          {scopeFilter}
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
          <div className="tg-list" role="listbox" aria-label="Themes" tabIndex={-1} ref={listRef}>
            {scope !== "available" &&
              shown.map((t) => (
                <div
                  key={t.id}
                  data-theme={t.id}
                  role="option"
                  aria-selected={!pick && sel === t.id}
                  tabIndex={t.id === tabStop ? 0 : -1}
                  className={t.problem ? "tg-row broken" : "tg-row"}
                  onFocus={() => {
                    setSel(t.id);
                    setPick(null);
                  }}
                  onClick={() => {
                    setSel(t.id);
                    setPick(null);
                  }}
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
                  {t.pack && t.id !== applied && !(followsSystem && (t.id === light || t.id === dark)) && (
                    <Check className="tg-installed" aria-label="Installed" />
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
            {scope !== "available" && !shown.length && <p className="tg-none">No theme matches this search</p>}
            {catalogueBlock}
          </div>
          {pending && (
            <div
              className="tg-confirm"
              role="alertdialog"
              aria-label="Remove pack"
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setPending(null);
                  listRef.current?.focus();
                }
              }}
            >
              <span className="tg-confirm-text">
                Remove “{entries.find((e) => e.id === pending)?.label ?? pending}”? This deletes the pack folder for good.
              </span>
              <button type="button" className="settings-btn save" autoFocus onClick={() => void remove(pending)}>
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

        {pick && !pickInstalled ? <CataloguePane row={pick} /> : previewFor(sel)}
      </div>
    </div>
  );
}
