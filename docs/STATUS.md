# Status

Kurz und von Hand pflegen: erledigt `[x]`, offen `[ ]`.

## Offene PRs (warten auf manuellen Test, dann Merge nach `dev`)

- [ ] #138 Branch in der Statuszeile, Titelleiste mit Rahmen, flache Icon-Buttons
- [ ] #139 Sidebar standardmäßig angepinnt, Toast bei Pin/Unpin
- [ ] #140 Terminal durchsichtig, kein Abdunkeln ohne Fokus
- [ ] #141 Alle Meldungen als Toasts (gestapelt auf #138)
- [ ] e2e wieder grün (dieser PR)

## Offen

- [ ] Dev-Bug-Hunt (15 Fixes), PR `dev` nach `main`, nur mit ausdrücklicher Freigabe
- [ ] Branch-Wechsel als globaler Shortcut (heute `<Space>gw`)
- [ ] Klick auf den Branch öffnet die Branch-Liste statt den Git-Viewer
- [ ] Screenshots der PRs mit dem WebGL-Renderer der Desktop-App wiederholen (jetzt DOM-Renderer)

## Erledigt

- [x] HTML im Browser öffnen (Tree-Aktion, Kontextmenü, `p`, `:browse`)

## Roadmap: geplant (docs/05-roadmap.md, Plan-Dokumente in `docs/plans/`)

- [ ] Git-Log (Verlauf von Projekt, Datei, Zeilenauswahl)
- [ ] Diff- und Merge-Ansicht (Side-by-side, Merge-Konflikte)
- [ ] Test-Runner (Test am Cursor, Datei, alle; Go zuerst)
- [ ] Launch-Konfigurationen (`launch.json`)
- [ ] VS-Code-Tasks (`.vscode/tasks.json` in `<Space>rr`)
- [ ] Embedded-Debugger (Pico: OpenOCD, GDB)
- [ ] Formatter (shfmt, ruff, stylua, prettier)
- [ ] C#/.NET
- [ ] Embedded-Basics (Pico-SDK, ESP32 später)
- [ ] Agent (ACP)
- [ ] Breadcrumb
- [ ] Vim-Treue (`:s`/`:g` mit Vim-Mustern, `:retab`)
- [ ] Quality of Life (8 kleine Features, einige schon in M82)

## Roadmap: offen aus fertigen Teilen

- [ ] E4 Statuszeile: Encoding, Powerline-Formen
- [ ] E5 Meldungen: Toasts blenden aus (läuft über #141)
- [ ] E6 Scrollen: Smooth Scrolling, animierter Einrückungs-Scope
- [ ] E8 Fenstertitel mit Ordner und Datei
- [ ] E9 Theme folgt dem Desktop (caelestia)
- [ ] E10 Details: Scrollbar, Cursorzeile, Abstände, Hover
- [ ] M84 Prose-Check: eigener Client, kein Wörterbuch, kein LaTeX
- [ ] M85 Sprachen: Zig, Elixir, Nim, Svelte, Vue, Terraform, Gleam ohne Farben
