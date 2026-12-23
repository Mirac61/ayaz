import type { LucideIcon } from "lucide-react";
import { DOCS } from "../core/buffers";
import { Compass, Key, Code, FileText, Terminal, GitBranch, Bug, Cpu, Layers, CheckCircle, Map, Sliders } from "lucide-react";

export interface DocItem {
  id: string;
  title: string;
  category: "Getting Started" | "Editor & Navigation" | "Development & Tools" | "Architecture & Specs";
  icon: LucideIcon;
  content: string;
}

// Vite raw glob import of existing markdown files in docs/ and README.md
const rawDocs = import.meta.glob<string>("../../../docs/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

const rawReadme = import.meta.glob<string>("../../../README.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

const COMMANDS_DOC = `# Ayaz Keymap & Commands Reference

Ayaz is a keyboard-first code editor. Every action is a registered command and can be bound to key combinations.

## Essential Shortcuts

| Shortcut | Command | Description |
|---|---|---|
| \`<Space>ff\` / \`Cmd+P\` | \`find.files\` | Fast fuzzy file picker across workspace |
| \`<Space>fw\` / \`Cmd+Shift+F\` | \`find.grep\` | Full-text grep search across project files |
| tree menu on a folder | \`find.grepFolder\` | Search only that folder; in any search, \`text -g *.go -g !*_test.go\` narrows the files |
| \`<Space>fo\` | \`find.recent\` | Recently opened files |
| \`<Space>fb\` | \`find.buffers\` | List open editor buffers |
| \`<Space>fp\` | \`folder.switch\` | Switch project: recent folders, or open another one |
| \`Cmd+O\` / \`Ctrl+Shift+O\` | \`folder.open\` | Open folder: the folder dialog right away |
| \`<Space>e\` | \`tree.focus\` | File drawer: \`j\`/\`k\` previews, \`Enter\` opens, \`Esc\` goes back, \`P\` pins |
| \`Cmd+B\` | \`view.sidebar\` | Pin the file tree beside the code, or put it away |
| \`<C-g>\` | \`file.info\` | File info: position, language, indentation, line endings, server, words |
| \`<Space>t\` / \`Cmd+J\` | \`term.panel\` | Toggle integrated terminal bottom panel |
| \`Cmd+Shift+X\`, \`Space x\`, \`Cmd+K x\` | \`extensions.open\` | Marketplace: themes, icon packs, language packs, plugins |
| \`<Space>tf\` | \`term.float\` | Toggle floating scratchpad terminal |
| \`<Space>tt\` | \`term.tab\` | Open terminal in current pane tab |
| \`<Space>uz\` / \`:zen\` | \`view.zen\` | Toggle distraction-free Zen mode |
| \`<Space>up\` | \`prose.toggle\` | Toggle prose spelling and grammar check (\`harper-ls\`) for this session |
| \`<Space>ub\` | \`git.toggleInlineBlame\` | Toggle ghost line Git blame |
| \`<Space>uv\` (Vim mode) / \`Cmd+Shift+M\` | \`editor.toggleVim\` | Toggle modal Vim vs. modeless Standard editing |
| \`<F1>\` / \`:help\` / \`:docs\` | \`app.docs\` | Open this interactive Docs Hub |

---

## Splits & Window Management

| Shortcut | Command | Action |
|---|---|---|
| \`<C-w>s\` / \`:split\` | \`pane.splitDown\` | Split current pane horizontally |
| \`<C-w>v\` / \`:vsplit\` | \`pane.splitRight\` | Split current pane vertically |
| \`<C-w>c\` / \`:q\` | \`pane.close\` | Close active pane (or exit if last) |
| \`<C-w>w\` | \`pane.next\` | Go to the next pane |
| \`<C-w>o\` / \`:only\` | \`pane.only\` | Close all other panes |
| \`ZZ\` / \`ZQ\` | \`file.saveClose\` / \`pane.close\` | Save and close / close without saving |
| \`:ls\` \`:b name\` \`:bn\` \`:bp\` \`:bd\` | \`find.buffers\`, \`buffer.open\`, \`tab.*\` | List, switch and close buffers |
| \`<C-^>\` | \`tab.alternate\` | Back to the alternate file |
| \`:set nu\` \`rnu\` \`wrap\` | \`view.*\` | Line numbers and wrap (\`nonu\`, \`nowrap\` turn off) |
| \`<C-w>=\` | \`pane.equal\` | Equalize split pane proportions |
| \`Cmd+1\` … \`Cmd+5\` (Linux/Windows \`Ctrl\`) | \`workspace.goto1\` … \`5\` | Switch workspace: each has its own panes, buffers are shared |
| \`Cmd+Alt+1\` … \`5\` (Linux/Windows \`Ctrl+Shift\`) | \`workspace.move1\` … \`5\` | Move the pane to that workspace |
| \`<C-w>+\` / \`<C-w>-\` | \`pane.taller\` / \`shorter\` | Adjust split heights |
| \`<C-w>>\` / \`<C-w><\` | \`pane.wider\` / \`narrower\` | Adjust split widths |
| \`<C-w>z\` | \`term.maximize\` | Maximize terminal panel |

---

## Git Remote Suite

| Command | Ex Alias | Action |
|---|---|---|
| \`<Space>gp\` | \`:Gpush\` / \`:Gp\` | Git push local commits to upstream remote |
| \`<Space>gl\` | \`:Gpull\` / \`:Gpul\` | Git pull latest commits from remote |
| \`<Space>gf\` | \`:Gfetch\` / \`:Gf\` | Git fetch remote references |
| \`<Space>grb\` | \`:Grebase\` / \`:Greb\` | Git rebase current branch on upstream |
| \`<Space>gw\` | \`:Gbranch\` / \`:Gbr\` | Git switch branch (local, or remote-only as a new tracking branch) |
| \`<Space>ga\` | \`:Gwrite\` / \`:Gw\` | Stage current active file |
| \`<Space>gu\` | \`git.unstageFile\` | Unstage current active file |
| \`<Space>gA\` | \`git.stageAll\` | Stage all changes in workspace |
| \`<Space>gU\` | \`git.unstageAll\` | Unstage all changes in workspace |
| \`<Space>gc\` | \`:Gcommit\` / \`:Gc\` | Commit staged changes |
| \`<Space>gD\` | \`:Gvdiffsplit\` | Split diff view against HEAD |
| \`<Space>gI\` | \`:Gdiffindex\` / \`:Gdiffi\` | Split diff view against the index (what is staged) |
| \`<Space>mv\` | \`:Gmerge\` / \`:Gm\` | Merge view in a conflict: ours, the file, theirs |
| \`<Space>gg\` | \`term.lazygit\` | Open Lazygit terminal interface |

The Git tab has three pages under the branch row: **Changes** (staging and commit), **Stash** and **History** (the latest commits with their branch lanes). \`H\` switches between Changes and History, \`S\` between Changes and Stash, \`j\`/\`k\` move, \`A\` switches between the current branch with its upstream and all branches (also **All branches** above the list). \`Enter\` or a click on a commit lists its files; on a file it shows that commit's change side by side, read-only. The \`⋯\` button turns the graph lines off or hides the history. It stays hidden until you turn **Git history** on again under Settings, Window (or run **Show or hide git history**). On **Stash**, **Stash changes** puts everything away, new files included, with an optional note; each entry can be brought back and removed (\`p\`), applied and kept (\`a\`) or deleted after a question (\`x\`).

---

## Tests and Debug Configurations

| Command | Ex Alias | Action |
|---|---|---|
| \`<Space>rn\` | \`:TestNearest\` | Run the test at the cursor |
| \`<Space>rf\` | \`:TestFile\` | Run the tests of this file |
| \`<Space>ra\` | \`:TestAll\` | Run all tests |
| \`<Space>rt\` | \`test.last\` | Run the last test again |
| \`<Space>rd\` | \`:DebugTest\` | Debug the Go test at the cursor |
| \`<Space>dD\` | \`:DebugConfig\` | Choose a launch configuration |

Launch configurations come from \`.ayaz/launch.json\` or \`.vscode/launch.json\` in VS Code's format; \`<Space>dd\` repeats the last choice.
The \`tests\` key in \`settings.json\` replaces a runner's command per adapter (\`go\`, \`js\`, \`py\`) with \`\${file}\`, \`\${dir}\` and \`\${name}\`.
A command with \`\${name}\` is used for \`<Space>rn\` only, one without it for \`<Space>rf\` only (\`<Space>rn\` then says there is no \`\${name}\`); \`<Space>ra\` always runs the built-in command.
`;

const VIM_DOC = `# Neovim Motions & Text Objects in Ayaz

Ayaz embeds \`@replit/codemirror-vim\` with its own extensions (structural text objects, surround, more \`:\` commands) for daily Neovim muscle memory. It is an emulation, not Neovim: there is no Vimscript, no Lua config, no plugins, and it is not 100 % compatible with Vim.

## Core Motions & Operators

- Standard normal motions: \`h\`, \`j\`, \`k\`, \`l\`, \`w\`, \`b\`, \`e\`, \`0\`, \`$\`, \`gg\`, \`G\`.
- Screen line motions: \`gj\`, \`gk\` navigate wrapped rows smoothly.
- Operators: \`d\` (delete), \`c\` (change), \`y\` (yank), \`p\` (paste), \`>\` / \`<\` (indent), \`gcc\` (comment line), \`gc{motion}\`.

## Surround Commands
Like \`nvim-surround\`:
- \`ys{motion}{char}\`: Surround motion with delimiter (e.g. \`ysiw"\` surrounds word with quotes).
- \`ds{char}\`: Delete surrounding delimiter (e.g. \`ds(\` removes parentheses).
- \`cs{old}{new}\`: Change surrounding delimiter (e.g. \`cs"'\` changes double to single quotes).

## Structural Text Objects
- \`af\` / \`if\`: Outer/inner function or method.
- \`ac\` / \`ic\`: Outer/inner class, struct, interface or type.
- \`aa\` / \`ia\`: Outer/inner parameter or argument.
- \`]\` / \`[\` jumps: \`]f\` / \`[f\` jump to next/previous function start; \`]d\` / \`[d\` jump between LSP diagnostics; \`]c\` / \`[c\` jump between git change hunks.

## Modal Vim vs. Modeless Standard Mode
Ayaz supports both modal Vim editing and modeless standard editing:
- **Toggle Mode (\`Cmd+Shift+M\`, Ctrl+Shift+M on Linux/Windows):** Instantly switch between Vim mode and Standard mode. \`<Space>uv\` does the same, but only from Vim's normal mode, since Standard mode types the space.
- **Configurable in \`settings.json\`:**
  - \`"vim": true\` — Enables modal Vim editing with relative line numbers.
  - \`"vim": false\` — Modeless standard editing (direct typing, caret navigation, absolute line numbers).
`;

const SETTINGS_DOC = `# Ayaz Configuration & settings.json Reference

Ayaz is configured through a single JSON/JSONC file located at \`~/.config/ayaz/settings.json\`. Saving the file applies changes immediately without restart.

\`Cmd+,\` opens the same file as a settings window: categories in the left sidebar (Editor, Language server, Window, Themes, Markdown, Editing) and the raw files under **Keymaps** (\`keymap.json\`) and **JSON file** (\`settings.json\`), both in the editor. Saving the form rewrites only the changed keys, so comments stay.

## Core Options

| Setting | Type | Default | Description |
|---|---|---|---|
| \`vim\` | \`boolean\` | \`true\` | Enable modal Vim editing. Set to \`false\` for modeless standard editing. |
| \`theme\` | \`string\` | \`"frostnacht"\` | Color theme (\`"frostnacht"\`, \`"graphite"\`, \`"kanagawa"\`, \`"tokyo-night"\`, \`"catppuccin-mocha"\`, \`"gruvbox-dark"\`). |
| \`sidebar\` | \`"left" \\| "right"\` | \`"left"\` | Side of the file tree, pinned or as a drawer. |
| \`fontSize\` | \`number\` | \`13\` | Editor and terminal font size in px (6–48). |
| \`ligatures\` | \`boolean\` | \`true\` | Font ligatures in the editor (\`!=\`, \`:=\`, \`>=\`). The terminal is not affected. |
| \`font\` | \`string\` | \`""\` | Monospace editor font family. Fallbacks include Nerd Font symbols. |
| \`tabWidth\` | \`number\` | \`4\` | Tab / indentation width in spaces (1–16). |
| \`tabs\` | \`boolean\` | \`false\` | Indent with tabs instead of spaces. |
| \`formatOnSave\` | \`boolean\` | \`false\` | Run language formatter automatically on file save. |
| \`whichKey\` | \`"line" \\| "bar" \\| "column"\` | \`"line"\` | Where the keys after \`<Space>\` show: one line over the status line, a bar above it, or a column at the side. |
| \`stickyScroll\` | \`boolean\` | \`true\` | Stick enclosing function / class headers to editor top. |
| \`breadcrumb\` | \`boolean\` | \`true\` | Path and enclosing functions above the editor; every part is clickable. |
| \`gitHistory\` | \`boolean\` | \`true\` | The History page of the Git tab, with the commit graph. |
| \`newPane\` | \`string\` | \`"right"\` | Where a pane goes that no command gave a direction: \`right\`, \`down\` or \`auto\` (longer side). |
| \`paneGap\` | \`number\` | \`0\` | Space between panes in px (0 to 24). |
| \`workspaceLayouts\` | \`string[]\` | \`[]\` | How workspace 1 to 5 starts: \`editor\`, \`terminal-below\`, \`terminal-right\`. |
| \`inlineBlame\` | \`boolean\` | \`false\` | Who last changed the cursor line, faded after its end (hidden while selecting or typing). \`<Space>ub\` toggles it. |
| \`packageManager\` | \`"npm" \\| "pnpm" \\| "bun"\` | \`"npm"\` | What the “Install” button uses for language servers from the npm registry, and what runs \`package.json\` scripts in a project without a lockfile. |
| \`prose\` | \`boolean\` | \`false\` | Spelling and grammar check in Markdown, Typst and plain text via \`harper-ls\`. |
| \`breadcrumb\` | \`boolean\` | \`true\` | Show file path and enclosing scopes above the editor. |
| \`inlayHints\` | \`boolean\` | \`false\` | Display inline parameter names and type hints from LSP. |
| \`semanticTokens\`| \`boolean\` | \`true\` | Semantic syntax highlighting from language servers. |
| \`glass\` | \`boolean\` | \`false\` | Enable translucent frosted glass surfaces and blur. |
| \`glassOpacity\` | \`number\` | \`1.0\` | Glass surface opacity (0.3 to 1.0). |
| \`servers\` | \`object\` | \`{}\` | Custom or overridden LSP servers keyed by server name (\`command\`, \`extensions\`, optional \`languageId\`). |

---

## Mode and Count Colors (\`statusColors\`)

Override the colors of the mode name and the counts in the bottom corners with hex strings:

\`\`\`jsonc
"statusColors": {
  "normal": "#7e9cd8",    // Normal mode (Sapphire Blue)
  "insert": "#98bb6c",    // Insert mode (Jade Green)
  "visual": "#957fb8",    // Visual mode (Amethyst Purple)
  "replace": "#e46876",   // Replace mode (Coral Red)
  "standard": "#7aa2f7",  // Standard non-Vim mode (Sky Cyan)
  "terminal": "#c0a36e",  // Terminal pane mode (Warm Ochre)
  "read": "#7aa89f",      // Read-only / Markdown preview mode (Sage Teal)
  "view": "#9cabca",      // Custom viewer mode (Slate Blue)
  "warning": "#dca561",   // Warning counts (Warm Amber / Orange)
  "error": "#e46876"      // Error counts & error messages (Coral Red)
}
\`\`\`

---

## Language-Specific Overrides (\`languages\`)

Customize behavior per language:

\`\`\`jsonc
"languages": {
  "go": { "tabs": true, "formatOnSave": true },
  "md": { "wrap": true },
  "typ": { "wrap": true, "formatOnSave": true },
  "tex": { "wrap": true }
}
\`\`\`

---

## Custom Language Servers (\`servers\`)

Connect any stdio language server from \`PATH\` (or override a built-in one) in the global \`settings.json\`:

\`\`\`jsonc
"servers": {
  "zls": { "command": "zls", "extensions": ["zig"], "languageId": "zig" },
  "ruby-lsp": { "command": "ruby-lsp", "extensions": ["rb"] }
}
\`\`\`
`;

const LSP_DEBUG_DOC = `# LSP & DAP Debugger

Ayaz provides complete Language Server Protocol (LSP) and Debug Adapter Protocol (DAP) integration.

## Language Server (LSP) Features
- **Hover (\`K\`):** Displays type signature and documentation tooltip.
- **Go to Definition (\`gd\`):** Jumps to symbol definition across workspace files and standard library.
- **References (\`gr\`):** Populates quickfix list with all symbol references across the project.
- **Rename (\`<Space>cr\`):** Project-wide symbol rename with live preview.
- **Code Actions (\`<Space>ca\`):** Contextual code fixes and imports.
- **Format on Save:** Automatically formats Go and configured languages on save.

## Interactive Debugger (DAP)
- **Toggle Breakpoint (\`<Space>db\`):** Sets/clears breakpoint on current line or via gutter click.
- **Conditional / Logpoints (\`<Space>dB\`):** Sets conditional expressions or log message points.
- **Start / Continue (\`<Space>dc\`):** Starts debug session or continues paused execution.
- **Step Over (\`<Space>dn\`), Step Into (\`<Space>ds\`), Step Out (\`<Space>do\`):** Standard stepping controls.
- **Callstack (\`<Space>dk\`):** Inspects callstack frames and switches evaluation scope.
- **Watch Expressions (\`<Space>dw\`):** Evaluates variables dynamically at breakpoints.
`;

const readmeContent = rawReadme["../../../README.md"] || "";
const visionContent = rawDocs["../../../docs/00-vision.md"] || "";
const archContent = rawDocs["../../../docs/02-architecture.md"] || "";
const perfContent = rawDocs["../../../docs/03-performance.md"] || "";
const testContent = rawDocs["../../../docs/04-testing.md"] || "";
const roadmapContent = rawDocs["../../../docs/05-roadmap.md"] || "";

const ITEMS: DocItem[] = [
  // 1. Getting Started
  {
    id: "getting-started",
    category: "Getting Started",
    icon: Compass,
    title: "Getting Started & Overview",
    content: readmeContent || visionContent,
  },
  {
    id: "keymap-commands",
    category: "Getting Started",
    icon: Key,
    title: "Keymap & Command Cheatsheet",
    content: COMMANDS_DOC,
  },
  {
    id: "configuration-settings",
    category: "Getting Started",
    icon: Sliders,
    title: "Settings & Configuration (settings.json)",
    content: SETTINGS_DOC,
  },

  // 2. Editor & Navigation
  {
    id: "neovim-vim",
    category: "Editor & Navigation",
    icon: Code,
    title: "Vim Navigation & Motions",
    content: VIM_DOC,
  },
  {
    id: "markdown-viewers",
    category: "Editor & Navigation",
    icon: FileText,
    title: "Markdown, Reading Mode & Previews",
    content: `# Native Markdown, PDFs and Real Terminals

Ayaz renders rich documents natively alongside code without heavy Electron overhead.

## Markdown Reading View & Split Preview
- **Reading View (\`<Space>mr\`):** Hides raw markdown formatting tokens for clean reading while maintaining Neovim motions.
- **Toggle Split Preview (\`<Space>mp\`):** Opens a live rendered preview of the active Markdown document in an adjacent pane.
- **Skins (\`<Space>ms\`):** Picks the look of the reading view: \`github\`, \`kairo\`, \`document\` (serif, for long reads), \`compact\` (dense, for notes and tables) or \`wide\` (full width). The cursor previews a skin, the pick is kept across restarts until \`"markdownSkin"\` in \`settings.json\` changes.
- **Outline (\`<Space>mh\`):** Lists the document's headings and jumps to one, in the editor and in the reading view. It opens on the heading you are under.
- **Smart Reading Mode:** Automatically opens older or existing documents in reading view, while newly created or edited files, and files with Git changes, stay in edit mode (configurable in \`settings.json\`). Turning on a diff (\`<Space>gd\`) leaves the reading view.
- **Export & Build Support:** Directly compiles Typst, LaTeX and Markdown documents into live PDF views.
`,
  },
  {
    id: "terminals",
    category: "Editor & Navigation",
    icon: Terminal,
    title: "Built-in PTY Terminal & Lazygit",
    content: `# Built-In PTY Terminal & Lazygit

Ayaz provides a full xterm.js terminal connected directly to your system shell.

## Terminal Features
- **Bottom Panel (\`<Space>t\` / \`Cmd+J\`):** Full interactive terminal panel at the bottom of the window.
- **Floating Scratchpad (\`<Space>tf\`):** Fast pop-over terminal for quick commands.
- **Terminal as Split Pane (\`<Space>tt\`):** Opens a terminal buffer in any editor pane.
- **Send Line/Selection (\`<Space>ts\` / \`<C-CR>\`):** Sends current line or visual selection directly into the terminal.
- **Lazygit (\`<Space>gg\`):** Launches lazygit directly in an editor tab.
`,
  },

  // 3. Development & Tools
  {
    id: "git-suite",
    category: "Development & Tools",
    icon: GitBranch,
    title: "Git Suite & Remote Operations",
    content: `# Git Remote Suite in Ayaz

Ayaz features a complete, zero-terminal Git suite directly built into the editor and sidebar.

## Key Capabilities

1. **Remote Operations Toolbar:**
   - **Push (\`⇡ Push\` / \`<Space>gp\` / \`:Gpush\`):** Push local commits directly to the remote tracking branch.
   - **Pull (\`⇣ Pull\` / \`<Space>gl\` / \`:Gpull\`):** Pull remote changes with live progress state.
   - **Fetch (\`⟳ Fetch\` / \`<Space>gf\` / \`:Gfetch\`):** Fetch upstream refs without modifying the working tree.
   - **Switch branch (click the branch name / \`<Space>gw\` / \`:Gbranch\`):** The branch name opens the list in the panel; pick a local or remote branch there. \`<Space>gw\` and \`:Gbranch\` also let you type a new name to create one.
   - **Rebase (\`<Space>grb\` / \`:Grebase\`):** Rebase the current branch smoothly onto upstream.

2. **Sidebar File Operations:**
   - **Staged Changes vs. Changes:** Separate sections with single-click \`+\` (Stage), \`-\` (Unstage), and \`↺\` (Discard).
   - **Direct Commit Box:** Enter commit messages directly in the sidebar with \`Ctrl+Enter\`.
   - **Diff Splitting:** Press \`D\` on any changed item to inspect a side-by-side diff against HEAD.
   - **Inline Blame:** Off by default; \`<Space>ub\` or \`"inlineBlame"\` in \`settings.json\` turns it on. View blame on current line with \`<Space>gb\`.
   - **File history:** \`<Space>gH\` lists the commits that touched the file; Enter diffs the buffer against that commit.
   - **Line history:** \`<Space>gR\` does the same for the cursor line or the selected lines (the file must match the last commit). In both lists \`<C-y>\` copies the hash and \`<C-o>\` opens the commit on origin; on the History page the keys are \`y\` and \`o\`.
`,
  },
  {
    id: "lsp-debugging",
    category: "Development & Tools",
    icon: Bug,
    title: "LSP & DAP Debugger",
    content: LSP_DEBUG_DOC,
  },

  // 4. Architecture & Specs
  {
    id: "architecture",
    category: "Architecture & Specs",
    icon: Cpu,
    title: "Architecture & Low Memory Design",
    content: archContent || visionContent,
  },
  {
    id: "performance",
    category: "Architecture & Specs",
    icon: Layers,
    title: "Performance Budgets & RAM",
    content: perfContent,
  },
  {
    id: "testing",
    category: "Architecture & Specs",
    icon: CheckCircle,
    title: "Testing Strategy & Quality",
    content: testContent,
  },
  {
    id: "roadmap",
    category: "Architecture & Specs",
    icon: Map,
    title: "Milestones & Roadmap",
    content: roadmapContent,
  },
];

// Images and badges point at files beside the repo's Markdown that the app doesn't ship: they would show broken.
const noImages = (md: string) => md.replace(/^\[?!\[[^\]]*\]\([^)]*\)(\]\([^)]*\))?[ \t]*\n/gm, "");

export const DOC_ITEMS: DocItem[] = ITEMS.map((d) => ({ ...d, content: noImages(d.content) }));

export { DOCS };
export const DOCS_INDEX = `${DOCS}index.md`;
export const docPath = (id: string) => `${DOCS}${id}.md`;

const INDEX = `# Ayaz Docs

\`<F1>\` or \`:help\` opens the documentation hub.
Use the sidebar or search bar to browse through all topics:

${DOC_ITEMS.map((d) => `- [${d.title}](${d.id}.md) *(${d.category})*`).join("\n")}
`;

// The text of a docs:// path; an unknown topic says so instead of failing.
export function docText(path: string): string {
  const id = path.slice(DOCS.length).replace(/\.md$/, "");
  if (id === "index") {
    return INDEX;
  }
  return (
    DOC_ITEMS.find((d) => d.id === id)?.content ?? `# Not found\n\nThere is no docs topic "${id}". See [the index](index.md).\n`
  );
}

// Predicate to match doc items against a search query across title, category, and content.
export function matchDoc(doc: DocItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) {
    return true;
  }
  return doc.title.toLowerCase().includes(q) || doc.category.toLowerCase().includes(q) || doc.content.toLowerCase().includes(q);
}

// Looks up a topic in the given list of doc items: exact id, then partial id, then title.
export function findDocIn(items: DocItem[], topic: string): DocItem | undefined {
  const q = topic.trim().toLowerCase();
  return (
    items.find((d) => d.id === q) ?? items.find((d) => d.id.includes(q)) ?? items.find((d) => d.title.toLowerCase().includes(q))
  );
}

// :help <topic>: an exact id, then the first id containing words, then title.
export function findDoc(topic: string): DocItem | undefined {
  return findDocIn(DOC_ITEMS, topic);
}

// What the start page's docs folder holds: one file per topic plus the index.
export const docFiles = (): Record<string, string> =>
  Object.fromEntries([["index.md", INDEX], ...DOC_ITEMS.map((d) => [`${d.id}.md`, d.content])]);
