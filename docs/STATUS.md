# Status

Kurz und von Hand pflegen: erledigt `[x]`, offen `[ ]`.

## Offen

- [ ] Screenshots der PRs mit dem WebGL-Renderer der Desktop-App wiederholen (jetzt DOM-Renderer)

## Erledigt

- [x] HTML im Browser öffnen (Tree-Aktion, Kontextmenü, `p`, `:browse`)
- [x] Branch in der Statuszeile, Titelleiste, angepinnte Sidebar, Terminal durchsichtig, Toasts (#138–#141)
- [x] Branch-Wechsel per Klick und Shortcut, Fenstertitel mit Datei und Ordner (#145)
- [x] Vim-Muster in `:s`, `:g`, `:v` (#146)
- [x] E10 Details, E5 Toasts (schweben, blenden aus), E8 Fenstertitel
- [x] Test-Runner, Launch-Konfigurationen, VS-Code-Tasks, Breadcrumb (M86–M89)
- [x] Quality of Life (8 Features, M82)
- [x] Formatter: shfmt, ruff, stylua (#188), prettier per `formatter` in den Einstellungen (#192)
- [x] C#/.NET: Roslyn, dotnet-Tasks, Debugging mit netcoredbg (#195–#198)
- [x] Zig und Gleam: Stream-Tokenizer, Farben ohne LSP (M95)

## Roadmap: geplant (docs/05-roadmap.md, Plan-Dokumente in `docs/plans/`)

- [x] Git-Historie: Seite mit Commits, Datei- und Zeilenverlauf (`#167`, `<Space>gH` `#193`, `<Space>gR` `#218`, M94)
- [x] Diff- und Merge-Ansicht: Markierungen, Index-Vergleich `<Space>gI`, Merge-Ansicht `<Space>mv` (M92)
- [ ] Embedded-Debugger (Pico: OpenOCD, GDB)
- [ ] Embedded-Basics (Pico-SDK, ESP32 später)
- [x] Agent (ACP): Client, Panel rechts, Rechte-Liste, Edits als Diff mit Annehmen/Ablehnen, Anmeldung in den Einstellungen (#211, #212); Terminals, MCP-Server und Shell-Review folgen im Agent-Ausbau; offen: echter Lauf mit OpenCode, Sessions werden nicht fortgesetzt, Pfadprüfung textuell
- [x] Vim-Treue (`:retab`)

## Roadmap: offen aus fertigen Teilen

- [ ] E4 Statuszeile: Encoding, Powerline-Formen
- [ ] E6 Scrollen: Smooth Scrolling, animierter Einrückungs-Scope
- [ ] E9 Theme folgt dem Desktop (caelestia)
- [ ] M84 Prose-Check: eigener Client, kein Wörterbuch, kein LaTeX
