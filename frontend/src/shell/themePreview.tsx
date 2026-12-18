import { FilePlus, FolderOpen, FolderPlus, GitBranch, ListChevronsDownUp } from "lucide-react";
import { useEffect, useState } from "react";
import { fileIcon, folderIcon } from "../theme/icons";
import { colorLines, type Span } from "./preview";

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

export const INITIAL_OPEN_FILES = ["src/main.ts", "README.md", "preview.png"];
export const sampleKind = (path: string): Sample => {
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
export function AppPreview({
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
