# 07 – Manual checks

Updated 2026-12-12

What no automated test reaches: the native window, system dialogs, the real clipboard, other shells and servers, and the Hyprland machine. Tick them off here; a finding goes to the milestone's "Still open" in `05-roadmap.md`.

## macOS app (`task darwin:package`, then `bin/ayaz.app`)

| Check | From |
|---|---|
| `ayaz file:12` from a terminal while the app runs: opens in the window with that folder, a second folder gets its own window | M53 |
| `EDITOR="ayaz --wait" git commit` blocks until `:q` on the message, and the commit goes through | M53 |
| A new terminal split opens in the folder the focused shell is in (needs OSC 7 from the shell: `precmd` hook, or mysh) | M53 |
| Semantic colours on a real Go, C, TypeScript and Java file; typing stays smooth in a 5,000-line file | M54 |
| `+` / `-` grow and shrink the selection in Go and TypeScript; `vaf`, `dia`, `]f` feel right in real code | M55 |
| Sticky rows while scrolling a long function; a click on one jumps there | M57 |
| `<Space>ci` / `<Space>co` on a function with real callers (gopls, clangd, TypeScript) | M58 |
| Auto-import through completion in Go and TypeScript; `snippets.json` edited in the settings window applies at once | M59 |
| `<Space>gb`, `<Space>hs` / `<Space>hu` in a repository with real history; lazygit shows the same index | M60, M61 |
| A real `git merge` with conflicts: colours, `]x`, `<Space>mo` / `mt` / `mb`, then `git add` | M62 |
| `"+y` and `"+p` with the system clipboard (headless WebKit denies it) | M63 |
| Trash puts files in `~/.Trash`; zoom with xterm and PDF open; fS latency in a big project; wrap in Markdown | M15–M31 |
| The picker preview (`<Space>ff`, `<Space>fw`) in the real window: scrolling the list with `<C-n>` held stays smooth; colors follow the theme | M65 |
| Right click on a tree row and on a tab, middle click on a tab, dragging the sidebar edge in the native window (WebKit in the app, not only headless) | M65 |
| Settings > Themes: `Dracula` (a pack in `~/Library/Application Support/ayaz/themes/dracula/`) appears next to the built-ins; the `All`/`Dark`/`Light` filter below Search narrows the list, choosing a row changes only the right panel while the settings window keeps its theme, Esc restores the applied theme. Enter, *Use theme*, the switches and the slot dropdowns write settings.json at once (no Save) and survive a restart; an unsaved draft on the JSON page blocks them until it is saved or reverted. With `Follow system` on, the `Light`/`Dark` chips pick the slot; list and dropdowns offer that slot's tone, while its current theme and broken packs stay visible, and switching the desktop repaints at once. `Transparent window` leaves the preview empty until `Picture…` stores a picture for the selected theme behind the preview and its `preview.png` tab; the trash removes that picture again. The wheel over the list stops at its end instead of scrolling the page. Remove asks before it deletes the pack and saves the fallback; an unsaved draft on the JSON page refuses the removal instead. With Kanagawa Dragon and its same-id icon pack installed, *Use theme + icons everywhere* writes both at once; with Follow system, *Use for dark + icons everywhere* changes only that slot and the icons apply in both modes. Ordinary theme actions leave icons alone; the mini tree shows real sidebar chevrons, depth guides and selection. | M79 |
| Settings > Themes > Icon packs: the tab lists the built-in glyphs and the installed packs; picking one changes the tree's glyphs in the mini preview and writes `iconPack` in `settings.json` at once (no Save); a pack with a broken `icons.json` or another `id` is listed with its problem; *Remove* asks and deletes the pack folder; a draft on the JSON page blocks the pick until it is saved or reverted | M79 |
| Settings > Themes: below the installed packs each list shows "Available in ayaz-packs"; a click on such a row shows its picture (the real theme once installed); *Install* shows a progress bar and the row then joins the installed packs; `All`/`Installed`/`Available` filter either side; with the network off the list names the reason and *Retry* reads it again | M84 |
| Diagnostic text after the line (`<Space>ud`) while typing in a Go file with errors: no stutter; hex color swatches in `themes.ts` | M65 |
| lazygit commit from the terminal split; btop and tables render | M5, M6 |
| Hot exit: kill the app while typing, start again, restore offered per file | M49 |
| Tasks: `<Space>rr` runs one from `settings.json`, errors fill the quickfix list | M52 |
| A file with one 30,000-character line (`python3 -c "print('x'*30000)" > long.json`): the status bar shows `plain text` with a tooltip; a normal `.go` file does not | M83 |
| In the tree, `c` on a file, change the name, Enter: the copy appears and is selected; the same name again says "already exists"; a folder says only files work | M83 |
| Click the empty space below the tree's last row: the new-file prompt opens next to the cursor row's folder; a row click still only opens the row; a scrollbar click opens nothing | M15 |
| Right-click the empty space below the tree's rows: New file, New folder and Collapse all folders open; a row keeps its own menu; on Windows the row menu says "Reveal in Explorer", `r` on a file selects its name (not the folder), and Glass at 1 stays readable instead of showing the raw wallpaper | M15 |
| Linux: Glass at 1 with a bright wallpaper: the editor stays dark and readable, the desktop is only faintly visible (no native blur; 96–97 % surfaces); at 0.3 it is strongly see-through | M15 |
| Open the `Computerarchitektur` course folder (with `.vscode/tasks.json` and no root `CMakeLists.txt`) and press `<Space>rr`: `lab1a: build`, `lab1b: build`, `sim: qemu starten` and `sim: qemu beenden` appear in the list (after any `settings.json`, Makefile or Taskfile tasks) | M88 |
| Pick `lab1a: build` in `<Space>rr`: a terminal split runs `cmake --build Labor1_Template/lab1a/build`; introduce a syntax error in `main.S`, run again and check the quickfix list (`:copen`, `]q` / `:cn`; note whether columnless GNU assembler lines `main.S:12: Error: …` enter quickfix) | M88 |
| Pick `sim: qemu starten` in `<Space>rr`: it runs in the terminal split (not hidden in the background) and prints `QEMU_READY`; pick `sim: qemu beenden` and verify QEMU stops | M88 |
| Open a folder without `.vscode/tasks.json` and press `<Space>rr`: existing `settings.json`, Makefile and Taskfile tasks work unchanged with no error | M88 |
| Tasks with `${file}`, `${dir}`, `${line}` in `settings.json`: `<Space>rr` on an open Go file prints path and line; with no editor open, `<Space>rl` says the task needs an open file | M82 |
| `<Space>fT` lists TODO, FIXME and HACK comments without typing, Enter jumps there, `<C-q>` fills the quickfix list | M82 |
| `<Space>fh` on a file saved twice: Cmd+Enter on the older version restores it as unsaved changes (tab shows `[+]`, disk keeps the new text), `u` undoes it | M82 |
| `<Space>fw`, type "func", Esc, then `<Space>f.`: the same picker opens with "func" and its results | M82 |
| In the terminal, `echo "main.go:3:1: x"`: the path is underlined on hover and a click opens `main.go` at line 3 in the editor pane next to it; an `https://` URL still opens the browser | M82 |
| `<Space>go` in a file of a repo with a GitHub remote opens the browser on the current branch at the cursor line; `<Space>gy` copies a permalink with the commit SHA and `#L<line>` | M82 |
| Prose check (`brew install harper`, `"prose": true` in `settings.json`): a Markdown file with `This sentense has a erors.` underlines the two words and shifts marks while typing; `.go` has no prose marks and `.typ` keeps `tinymist` hover/diagnostics (with the Typst language pack) alongside prose marks; removing `harper-ls` from `PATH` shows the install hint without breaking the editor; `"prose": false` clears marks live | M84 |
| Prose toggle and hover: `<Space>up` in a Markdown file toggles `Prose check on` / `off` and shows `prose <count>` (or `prose: not installed` without `harper-ls`) in the status bar; hovering an underlined word shows the message and replacement buttons, clicking one replaces the word and `u` undoes it | M84 |
| Fallback highlighting: open `hello.rb`, `hello.kt`, `hello.hs`, `Gemfile`, `CMakeLists.txt` and `notes.md` with a ```` ```ruby ```` block — keywords and strings are coloured, the source files say "No language server for this file type" in the status line, and `.go` still uses `gopls` | M89 |
| Zig and Gleam: open a `.zig` and a `.gleam` file — comments, strings, numbers, keywords and types are coloured; a quote inside `//` does not colour the rest as a string | M95 |
| Custom LSP servers in `settings.json` (`Cmd+,`): `"fake": { "command": "definitely-not-installed", "extensions": ["zig"] }` on `x.zig` names `definitely-not-installed` and `PATH`; an installed server (`ruby-lsp` or `yaml-language-server --stdio`) connects and shows hover (`K`) on reopen without restarting; `"extensions": "zig"` names `servers.<name>` while keeping font and theme; a `settings.json` inside a workspace folder is ignored | M89 |
| Test runner: in a Go test file `<Space>rn` runs the test at the cursor, `rf` the file, `ra` all, `rt` the last one from another file; a failure fills the quickfix list (Enter opens the failing file and line for `rn`/`rf`, also in a subfolder; for `ra` a bare name still lands at the root); the gutter shows ✓/✗, fades while typing, and a click on a marker runs that test | M86 |
| A syntax error in a Go test file, `<Space>rf`: "Tests did not build" and the line in the quickfix list; a large test file types without stutter and has markers at the bottom too | M86 |
| A Go module in a subfolder (a `go.mod` below the workspace root): open a test file in it, `<Space>rn` runs the test at the cursor and `<Space>ra` the whole module; a failure fills the quickfix list, and Enter opens the failing file | M86 |
| `<Space>rd` in a Go test with a breakpoint stops there; on a `.ts` file it says debugging a test works for Go only | M86 |
| `.ayaz/launch.json` (example in `docs/02-architecture.md`): `<Space>dD` lists the names, a pick starts with its arguments, `<Space>dd` starts the same one again; as `.vscode/launch.json` it works the same; `${env:HOME}` in `args` names the variable and starts nothing | M87 |
| `"envFile": "${workspaceFolder}/debug.env"` with `DEBUG=1`: the program sees it (check Go, Python and lldb); a misspelt path is named and nothing starts | M87 |
| `"preLaunchTask": "build"` with `"tasks": { "build": "go build ./..." }`: the build output is in `<Space>dl`, then the debugger starts; with a syntax error it does not start and picking the entry in `:copen` jumps to the line; try it in `wails3 dev` too | M87 |
| A `preLaunchTask` of `sleep 30`: `<Space>dd` again says it is still running; switching the folder or quitting leaves no `sleep` process and no message | M87 |
| Breadcrumb panel: 1. Open a Go and a TS file, cursor in a method: top line shows `path › Type › method`, `j`/`k` follows without flicker. 2. Click on the type: cursor jumps to its declaration. 3. Scroll in a long function: sticky scroll appears below the breadcrumb. 4. `"breadcrumb": false` in `settings.json` hides it immediately, `true` brings it back. 5. Markdown file shows only the path; `head://` diff window shows no panel and no error. | M89 |
| Agent (ACP), with `@agentclientprotocol/claude-agent-acp` (needs Node and `claude /login`; start Ayaz from a normal terminal, not from inside a Claude Code session, which the adapter refuses): 1. `<Space>It` opens the panel on the right; model, mode and effort show in the foot and the `/` list shows the commands and skills. 2. Ask to rename a function: the permission list appears, pick "Allow once". The file shows the change as a diff and `git status` in a terminal shows nothing changed yet. 3. Click undo on one block and keep on another, then `:w`: only the kept part is in the file. 4. Ask for another edit, press `<Space>Il`: the file is as before. 5. Pick Plan in the mode list and ask for a change: nothing is edited. 6. Pick Auto: no permission question, edits still wait. 7. The conversation gets a title of a few words after the first answer; `<Space>Ih` lists it. 8. Drag the panel's left edge; a double click resets it. | M90 |
| Agent answer and question media: 1. Ask for a Mermaid diagram: after a short pause the picture stands in the answer; a broken one keeps its source with the message under it. 2. Ask for a table: header and rows draw, a wide table scrolls sideways instead of squeezing. 3. Paste a screenshot into the question field: a thumbnail chip appears, the question goes out with the image, the turn shows it and a click opens it large (Esc closes). 4. Drop a PDF from Finder on the panel: the bottom band rings while hovering, a chip with the name appears and nothing is copied; drop a PNG: it becomes a thumbnail, not a chip. | M93 |
| Agent, `opencode acp` picked with `<Space>Ia`: start, a question, an edit through the diff, model and mode in the foot (not checked yet). | M90 |
| Agent Markdown answer: prompt "Answer with only Markdown: a `## Steps` heading, `1. Install` and `2. Run` separated by a blank line, a `- ` bullet with a nested `  - ` sub-bullet, `> note`, `---`, **bold**, *italic*, [a link](https://example.com) and a fenced code block": the heading stands above the text, the list counts 1. and 2. with no extra gap, the sub-bullet is indented, the quote has a line, bold, italic and link render (the link opens in the system browser), code block and Copy button stay below | M93 |
| Settings > Agent: "API key", type a key, Save: macOS asks nothing and the hint says "in the system keychain"; Remove deletes it. On Windows and on Linux without `secret-tool` the hint says "in a file in the config folder that only you can read", and `agent-key` in the config folder is the file (on Linux `ls -l` shows `-rw-------`). With "Login" the agent ignores a `ANTHROPIC_API_KEY` set in the shell. | M90 |

## Hyprland (Arch, Intel UHD)

| Check | From |
|---|---|
| App starts, scroll test with 10,000 rows holds frame rate (S1) | M0 |
| Terminal renderer: DOM versus WebGL on this GPU (S6) | M5 |
| PDF scrolling at 120 Hz, memory with `big.pdf` (K8) | M10 |
| Everything in the macOS list that doesn't depend on macOS (clipboard, trash through `gio`, packaging through the PKGBUILD) | all |

## Line history

1. In a file with history, select a function with `V`, then `<Space>gR`: only the commits that changed those lines.
2. `<C-y>` copies the full hash, `<C-o>` opens the commit on origin.
3. Edit and save without committing, `<Space>gR`: "Commit your changes first", no list.
4. `V`, `j` onto an empty line, `<Space>gR`: the list title names both lines.

## Diff and merge view

Throwaway repository: commit a file with three lines, change the first line, stage it, then change the second line too.

1. `<Space>gD`: HEAD on the left (`HEAD` only), `WORKING <file>` on the right, no `+` in either; changed lines are marked on both sides and scrolling one side moves the other.
2. `<Space>gI`: the HEAD side is replaced by `INDEX`; one comparison is open at a time. Stage another line (`<Space>ga`): the index side reads again and the cursor stays.
3. `:Gdiff` opens the HEAD comparison, `:Gdiffi` the one against the index. The same key again closes it.
4. Merge conflict (branch `a` and `main` change line 2 differently, `git merge a`): `<Space>mv` shows `OURS`, `RESULT <file>` with the conflict markers, `THEIRS`; the lines that differ are marked; scrolling any of the three moves the others.
5. Above each conflict block there are the buttons `Accept ours`, `Accept theirs` and `Accept both`: a click resolves that block only, the cursor stays in the editor, undo brings it back. On the first block of a file with several conflicts `Accept all ours` and `Accept all theirs` resolve every block in one undo step. Then `:w`, `<Space>gA`; `<Space>mv` again closes both sides. In a file without a conflict `<Space>mv` says `No merge conflict in <path>` and opens nothing.
6. `<Space>gD`, then `<Space>mv` on a conflicted file: the HEAD pane is replaced, no empty pane.

## Commit files and diff

1. Git tab, `H`: `Enter` on a commit lists its files, `Enter` again closes it.
2. `Enter` on a changed file: parent on the left, commit on the right, changed lines marked, both scroll together, neither accepts typing.
3. An added file has an empty left side; a renamed one shows the old name on the left.

## Before a release

- [ ] `task test` and `bun run --cwd frontend test:browser` are green, and the full `bun run --cwd frontend e2e` against `task build:server` is green (CI runs the browser suite and the E2E smoke set; the full E2E run is still manual).
- [ ] CI is green on the release pull request.
- [ ] The two lists above are ticked off.
