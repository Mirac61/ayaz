# 04 – Testing

Updated 2026-12-13

## At a glance

| Layer | Command | Runs in CI | What it covers |
|---|---|---|---|
| Go | `go test -race ./...` | yes | `internal/*` and `app/` |
| Dev container | `AYAZ_DOCKER_TEST=<server-bin> go test ./internal/devcontainer -run Docker -v` | yes | real Docker + `@devcontainers/cli` (tunnel, `remoteEnv`, `forwardPorts`, clean stop) |
| Linux installer | `bash build/linux/install-test.sh` | yes | user-scope install/uninstall and the self-extracting `.run` |
| Frontend, Node | `bun run --cwd frontend test` | yes | pure logic (`*.test.ts`), no DOM |
| Frontend, browser | `bun run --cwd frontend test:browser` | yes | anything with a real `EditorView`, xterm or pdf.js (`*.browser.test.ts`, WebKit) |
| E2E | `task build:server`, then `bun run --cwd frontend e2e` | **smoke set**, the rest locally | the whole app against the server build (`frontend/e2e/*.spec.ts`) |
| Manual | [07 – Manual checks](07-manual-checks.md) | no | native window, dialogs, real clipboard, Hyprland |

Frontend tests live in a `__tests__/` folder next to the code they cover (`src/core/keymap.ts` → `src/core/__tests__/keymap.test.ts`); Go tests stay beside their package as usual.

`task test` runs Go, typecheck, the Node tests, the browser suite and the shell script tests in one go. CI (`ci.yml`, eight Ubuntu jobs plus Windows and ARM jobs that run side by side) adds `golangci-lint`, `govulncheck`, the frontend lint, the installer test and the E2E smoke set (`editor`, `tree`, `search`, `git`). Change anything in the UI, CodeMirror or the DOM: the browser tests run in `task test` and in CI, and are worth running while you iterate. Run the full E2E suite yourself before a release.

## Why these layers

![Test pyramid: manual, E2E, browser, Node and Go tests, from few and slow to many and fast](diagrams/test-pyramid.svg)

Cut logic so it can be tested in the lowest layer that works.

- **Go services** are plain structs, so `go test` needs no Wails and no WebView.
- **CM6 and jsdom don't mix:** jsdom has no layout, no `ResizeObserver`, no coordinates. `EditorState` logic runs in Node, anything with `EditorView` runs in browser mode.
- **Vitest browser mode** uses Playwright's `webkit` engine. It is close to WKWebView and WebKitGTK, but not identical.
- **E2E** is Playwright against the Wails *server build* (`task build:server`): real Go services, a normal browser, no native window. The server build binds `127.0.0.1` by default (use `AYAZ_ALLOW_NONLOCAL=1` to keep a non-loopback `WAILS_SERVER_HOST`, as in Docker) and requires a session token printed as `AYAZ_URL=...`; `playwright.config.ts` passes a fixed `AYAZ_SERVER_TOKEN` to both the server and WebKit `storageState`. Playwright starts a fresh copy of `testdata/e2e-ws` as a git repository, with its own config and cache folders, so tests never touch your settings.
- **Native WebView automation** doesn't exist in a usable form, so what only a real window shows is on the manual list.

## Go

Go benchmarks (`index`, `search`) run with `task bench`, local only; there is no CI job.

| Package | Kind | What |
|---|---|---|
| `workspace` | table tests, **fuzzing** | `Resolve`: `..`, `%2e%2e`, absolute paths, symlinks pointing out, Unicode normalization (NFC/NFD on macOS). Atomic write: an abort leaves the original. Registry: closing stops watcher, PTYs and LSP |
| `fsserve` | `httptest`, fuzzing | 200, 206 on `Range`, 304 on `If-None-Match`, 403/404 outside the root, HEAD |
| `watch` | integration with `t.TempDir()` | create/change/rename → event within timeout; own writes filtered; an atomic save gives exactly one `changed` |
| `index` | table tests, golden rankings, benchmarks, fuzzing | "query → expected top hit"; no panic on any input |
| `search` | table tests, benchmarks | literal/regex/case, binary files skipped, cancel via context, replace |
| `pty` | integration with `/bin/sh` | output arrives complete and in order, resize, exit code, close kills the process group |
| `lsp`, `dap` | unit + fake server | framing with split and merged reads, restart after a crash, shutdown on close. Real `gopls` or Delve only if installed |
| `git` | tests on real temporary repositories | status, blame, hunks, stage and reset |
| `proc` | unit | login-shell `PATH` lookup |
| `app` | wiring tests | config, history, swap, terminal, workspace service; no logic of its own |

The watcher behaves differently per OS, so run `go test` on macOS as well as Linux before a release. The race detector is always on.

## Frontend, Node (`*.test.ts`)

- `core/commands`, `core/keymap`: registering, context resolution, conflicts, the `⌘K` mirror of the leader and the keys a terminal keeps for itself.
- `editor/mdlive`: the decoration function `(EditorState, ranges) → [{from, to, kind}]`, as explicit arrays.
- `core/settings`, `core/snippets`, `core/tasks` and the other pure helpers in `core/`.
- `backend.ts` is replaced by a fake backend everywhere (in-memory file system).

## Frontend, browser (`*.browser.test.ts`)

- **Editor and Vim:** mount a real `EditorView`, send keys with `userEvent`: `dd`, `ciw`, `:w` calls `file.save`, leader mappings.
- **Vim core list:** a table "keys + start text → expected text and cursor" for the list below. Every failure is a documented gap in codemirror-vim.
- **Terminal:** the xterm provider with a fake stream: bytes in → text in the buffer, keys → bytes out, `Ctrl-\ Ctrl-n` switches mode, `file:line:col` links.
- **LSP client:** an editor with a fake transport (recorded answers): a diagnostic becomes a lint marker, the completion list opens.
- **Markdown live preview:** markers hidden outside the cursor line, visible on it; image and table widgets render.
- **Viewers:** PDF rendering in a worker, images, HTML.

### Vim core list

The basics that must feel exactly like nvim:

| Group | Keys |
|---|---|
| Moving | `h j k l`, `w b e`, `W B E`, `0 ^ $`, `gg G`, `{number}G`, `f t F T ; ,`, `%`, `Ctrl-d Ctrl-u`, `H M L`, `zz` |
| Search | `/ ?` (also with Vim patterns such as `\<`, `\c`, `\(`), `n N`, `* #` |
| Insert | `i a I A o O`, `Esc`, `jk` (own mapping) |
| Edit | `x`, `r`, `dd yy cc`, `D C`, `p P`, `u Ctrl-r`, `.`, `J`, `>> <<`, `~` |
| Operators + motions | `d c y` with any motion above (`dw`, `c$`, `y}`, `dG` …), counts (`3dd`, `5j`) |
| Text objects | `iw aw`, `i" a"`, `i' a'`, `i( a(`, `i{ a{`, `i[ a[`, `it at`, `ip ap` |
| Visual | `v V Ctrl-v`, `o`, operators on the selection, `I A` in block mode |
| Registers | `"ay "ap`, `"+y "+p` (system clipboard), `"0p` |
| Macros | `qa … q`, `@a`, `@@` |
| Marks and jumps | `ma 'a`, `Ctrl-o Ctrl-i` |
| Ex | `:w :q :wq :e`, `:s` / `:%s` with flags, `:{number}`, `:retab`, `:bn` `:bp`, `:ls`, `:tabnew` |
| Folds | `za zc zo zR zM` |
| Added on top | `ZZ ZQ`, `& g; g, gp gP Ctrl-]`, `:ls :b :bn :bp :bd :only`, `:set nu rnu wrap` (kept across restarts) |

Not needed for v1: `:g`, `:normal`, `gv`, `Ctrl-a/Ctrl-x`, `gq`, spell checking.

## Frontend lint

`bun run --cwd frontend lint` runs Prettier and oxlint; `typecheck` runs `tsc --noEmit`. oxlint has the `correctness` category on, plus `curly: all`. `tsconfig.json` has `strict` and `noImplicitAny` on.

Three rules are off, each for a reason:

- `no-control-regex`: the terminal and agent match ANSI escapes and control characters on purpose.
- `no-useless-spread`: `[...map.keys()]` snapshots a map before the loop deletes from it.
- `no-this-alias`: the Vim `open` override keeps `const cm = this` for its callback.

## E2E

The specs in `frontend/e2e/` are grouped by feature: editor, tree, search, terminal, LSP, debugger, git, PDF and images, sessions and hot exit, config, windows. Each one drives a real page against the server build. Some need a tool on the machine (`gopls`, `clangd`, Delve, `clang`) and skip with a message when it is missing. The debugger spec also needs `AYAZ_DEBUG_E2E=1` (on macOS it needs developer tools access).

CI runs a smoke set that needs no extra tool on `PATH`: `editor`, `tree`, `search` and `git`. The rest stays local until that job has proven stable; run the whole suite yourself before a release.

Not reachable here: native windows, OS menus, native file dialogs. The server build also serves files through the browser's network path, not the app's custom scheme, so scheme bugs (Range, caching) only show in the real app.

## Manual checks

The list lives in [07 – Manual checks](07-manual-checks.md). Aim for 10 minutes; if it takes longer, automate something.

## Independent review (agent runs)

Unbeaufsichtigte Agent-Läufe (`scripts/agent-night.sh`) committen nur mit einem
unabhängigen Review. Der Reviewer ist ein eigener, read-only Subagent
(`.claude/agents/reviewer.md`) mit frischem Kontext und eigenem Auftrag: Bugs,
Edge Cases, Sicherheit, Testqualität und Scope. Er gibt `VERDICT: PASS` nur ohne
BLOCKER, SHOULD-FIX und offene Entscheidung.

| Befehl | Was passiert |
|---|---|
| `/review [fokus]` | Prüft den aktuellen Diff, ändert nichts |
| `/work [task-id]` | Setzt einen Waypoint-Task um, reviewt, fixt Findings, committet, pusht `feat/task-<id>` und öffnet den PR (kein Merge) |
| `scripts/agent-night.sh` | Setzt Tasks um, reviewt bis zu drei Runden, öffnet PRs und arbeitet Nachfragen ab |

Im Nachtlauf startet der Host den Reviewer selbst (`claude -p --agent reviewer`)
auf dem finalen Diff, erst nach dem Test-Gate. Der Umsetzer reviewt nicht selbst;
ein Bericht, den er schreibt, wäre kein Nachweis. Sagt der Reviewer FAIL, bekommt
die Umsetzer-Session (`--resume`) seinen Bericht, fixt, und Tests und Review
laufen neu. Nach drei Runden ohne PASS wird der Task blockiert und der Bericht
steht in `QUESTIONS.md`. Bei PASS kommt der Bericht als Kommentar an den PR.

Am Ende des Laufs gibt es einen Folgedurchlauf auf offenen Agent-PRs: einmal die
CodeRabbit-Hinweise und jedes Mal meine Nachfragen, also PR-Kommentare, die mit
`@agent` beginnen und nach dem letzten Commit bzw. der letzten Agent-Antwort
kamen. Folge-Fixes gehen durch dieselbe Review-Schleife; der Agent antwortet
immer mit einem Kommentar, damit die Nachfrage als erledigt gilt.

CodeRabbit reviewt PRs gegen `dev` automatisch (`.coderabbit.yaml`); gestapelte
PRs erst, wenn sie auf `dev` umgestellt sind, sonst mit `@coderabbitai review`.

**Auto-Merge:** Der Agent mergt nach grüner CI selbst, wenn der PR das Label
`automerge` hat. Das setzt der Host nur, wenn alles zutrifft: höchstens 100
Zeilen, nur Pfade aus `AUTOMERGE_PATHS` in `scripts/review-gate.sh` (Docs,
`internal/**/*.go` ohne `workspace`/`fsserve`, `frontend/src/core|lang/*.ts`),
der Reviewer meldet `RISK: LOW`, und der Plan-Abschnitt des Tasks sagt nicht
`Auto-Merge: nein`. UI, Agent-Regeln (`scripts/`, `prompts/`, `.claude/`,
`AGENTS.md`), CI und Bindings werden nie automatisch gemergt. Wer nachhakt, nimmt
dem PR das Label: dann merge ich selbst. Reine Docs-PRs mergt der Agent wie
bisher.

Die Modelle sind getrennt: Umsetzen auf `sonnet` (`--model sonnet` in
`scripts/agent-night.sh`, im Chat `sonnet` oder `opus`), Review auf `opus` mit
`effort: high`. Ein Reviewer auf demselben Modell teilt die blinden Flecken des
Umsetzers und winkt zu viel durch; `/review` und `/work` im Chat prüfen deshalb
auch dann mit `opus`, wenn die Session auf `sonnet` läuft. Wer das Monatslimit
schonen muss, setzt in `.claude/agents/reviewer.md` `model: inherit`; das Review
wird dadurch schwächer, nicht das Gate.

Das Gate selbst ist getestet: `bash scripts/review-gate-test.sh` (läuft in
`task test`) prüft, dass ein leerer oder fehlender Bericht und ein PASS trotz
fehlgeschlagenem Reviewer blockieren, dass nur ein sauber beendeter Reviewer,
dessen erstes Urteil `VERDICT: PASS` ist, durchkommt, welche PRs Auto-Merge
bekommen und dass ein PR-Body über 12 Zeilen, 150 Wörter oder mit fremden
Überschriften zurück an den Umsetzer geht. Am PR landen nur Urteil und Findings
des Reviewers, der volle Bericht steht im Log. `/work` legt seine Berichte in `.reviews/` ab (gitignored).

Der Reviewer ersetzt keine Tests und keine manuellen Prüfungen: native Fenster,
WebKit, Performance und Aussehen bleiben in [07 – Manual checks](07-manual-checks.md).
UI- und Design-Änderungen werden deshalb nie automatisch gemergt, auch mit PASS
nicht: Sie bleiben PRs, bis sie von Hand getestet sind.

## CI

Eleven jobs in `ci.yml` run side by side for every pull request, whatever its base branch, and for pushes to `main` or `dev`: eight on Ubuntu, one on Windows, one on Windows ARM64 and one on Linux ARM64.

1. **Go Lint & Format:** `golangci-lint`
2. **Go Tests:** `go test -race ./...`
3. **Go Vulnerability Check:** `govulncheck`
4. **Frontend Typecheck, Prettier, oxlint & stylelint:** `bun install --frozen-lockfile`, typecheck, `lint`, `lint:css`, the production build and the bundle budget (`scripts/bundle-size.sh`)
5. **Frontend Tests:** `bun install --frozen-lockfile`, Node tests
6. **Frontend Browser Tests:** `bun install --frozen-lockfile`, Playwright WebKit, `bun run test:browser`
7. **Frontend E2E:** build frontend and server, Playwright WebKit, the smoke specs (`editor`, `tree`, `search`, `git`); traces are uploaded on failure
8. **Linux installer:** `bash build/linux/install-test.sh`, the user-scope install and the self-extracting `.run`, plus `scripts/review-gate-test.sh` for the merge gate
9. **Go tests (Windows):** `go test` for proc, acp, dap, fsserve, index, lsp, search, watch, workspace and plugins, and the PTY environment test (`go test -run StartEnvWindows ./internal/pty`)
10. **Build & process tests (Windows ARM64):** production build, process tests and the PTY environment test
11. **Build & tests (Linux ARM64):** production build and `go test -race ./...`

A job only fails where the problem is, and the frontend no longer waits behind apt and the Go steps. Caches: `setup-go` keeps the Go module and build cache keyed on `go.sum`; the frontend jobs cache nothing, because restoring Bun's package cache cost ~5 s while `bun install` needs 1 s. The browser and E2E jobs cache Playwright's WebKit download under `~/.cache/ms-playwright`, keyed on `frontend/bun.lock`. The GTK/WebKit packages are installed in the Go jobs that need the Wails cgo build; the downloaded `.deb` files are cached too (`APT_ARCHIVES`, see `scripts/ci-apt.sh`), so only the first run pays for them. The installs run in parallel, so they do not add wall-clock time.

`release.yml` builds the macOS, Windows and Linux archives when release-please publishes a release on `main`, plus the platform installers (`.dmg`, NSIS `.exe`, `.deb` and `.rpm`). The in-app updater only takes the archives; `MatchAsset` skips every other asset.

## When is a change "tested"?

- Every new Go function with branches has a test.
- Every new command has a test that runs it through the registry.
- UI behaviour has a browser test or an E2E scenario.
- Affected budgets are measured and logged in [perf-log](perf-log.md).

Sources: [Wails testing](https://wails.io/guides/testing/) · [Wails E2E](https://wails.io/guides/e2e-testing/) · [Vitest browser mode](https://vitest.dev/guide/browser/why)
