# Review: Ayaz, uncommitted Änderungen + E2E-Lauf – 2026-11-24

Stand: Branch `feat/agent-review-gate`, 16 geänderte + 7 neue Dateien. `go vet`/`go test ./...`, `tsc`, `vitest` (470), prettier und oxlint grün. Playwright (WebKit, frisch gebautes `bin/ayaz-server`) gegen Arbeitsbaum und gegen sauberes `HEAD` verglichen.

## Top 3 zuerst
1. Statuszeilen-Label geändert (`Workbench.tsx`), E2E-Tests nicht nachgezogen: 4 Tests neu rot (`layout`, `preview` ×2, `terminal:97`).
2. 10 E2E-Tests sind schon auf `HEAD` rot (F1/Docs, Palette, PDF, Terminal, Session) und blockieren das Gate unbemerkt.
3. Uncommitted Diff enthält Arbeit, die schon in eigenen Worktrees/Branches liegt (`md-links`, `glass-appearance`, `trash-title`): Merge-Konflikt- und Doppel-PR-Risiko.

## Status
Nach den Fixes: E2E 90 grün, 2 flaky (`editor:9`, `pdf:115` retina; beide grün im Retry). #1–#5 erledigt, #6–#12 offen.

## Findings
| # | Schwere | Kategorie | Ort | Problem | Fix |
|---|---------|-----------|-----|---------|-----|
| 1 | Hoch | Bug (Regression) | `frontend/src/shell/Workbench.tsx:1552-1559` | `modeLabels` entfernt: DOM-Text jetzt `terminal`/`normal`/`read` (Anzeige per CSS-Uppercase `TERMINAL`). Tests erwarten `TERM`/`NORMAL`/`READ` | Tests auf neuen Text umstellen (`layout.spec:33`, `preview.spec:17,59`, `terminal.spec:14,102`) oder Label bewusst zurück |
| 2 | Hoch | Test fehlt/stale | `e2e/docs.spec.ts:8,25` | F1 öffnet jetzt Modal `Ayaz Docs` (`DocsHub.tsx`), Test erwartet Tab `docs://index.md`. Schon auf `HEAD` rot | Test auf Docs-Hub umschreiben |
| 3 | Hoch | Test stale | `e2e/keyboard.spec.ts:36`, `e2e/terminal.spec.ts:146` | Erwartet Dialog `Commands` nach F1 bzw. `:`; F1 = Docs, `:` = Cmdline. Schon auf `HEAD` rot | Palette-Taste im Test prüfen/anpassen |
| 4 | Hoch | Bug (behoben) | `frontend/src/viewers/pdfRender.worker.ts:10` | Seit pdfjs-dist 6.5 (Dependabot-Bump) braucht die Canvas-Factory `getNoAlphaContext`; ohne sie wirft jeder Render, PDFs bleiben leer | Methode ergänzt (`alpha: false`) |
| 5 | Hoch | Bug (behoben) | `frontend/src/shell/Cmdline.tsx` (`submit`) | `:terminal` + Enter führte die erste passende Palette-Aktion aus (Terminal-Panel) statt des Ex-Befehls (Split). Gilt für jeden Ex-Befehl, dessen Name in einem Command-Titel vorkommt | Ex-Zeile läuft wie getippt, außer der Nutzer wählte per Pfeiltasten oder der Text ist kein Ex-Befehl |
| 6 | Niedrig | Edge Case | `editor/mdlinks.ts:11-12,42` | Dateinamen mit `(`, `)`, `#`, `%` werden nicht kodiert (nur Leerzeichen): Link bricht | `encodeURI`-artig kodieren |
| 7 | Niedrig | Edge Case | `editor/mdlinks.ts:6` | `TRIGGER` stoppt bei `)`: Pfad mit Klammer löst nach der Klammer keine Vorschläge mehr aus | In Kombination mit #6 lösen |
| 8 | Niedrig | Edge Case | `editor/mdlinks.ts:43` | `[[`-Wikilinks bekommen `./datei.md`; Marksman erwartet Namen ohne `./` und `.md` | Für `[[` nur Dateinamen einsetzen |
| 9 | Niedrig | Aufgebläht | `core/settings.ts:352` | `setAppearance` wird bei jedem `paintTheme()` gesendet, auch ohne Wechsel hell/dunkel | Letzten Wert merken, nur bei Änderung senden |
| 10 | Niedrig | Unnötig | `shell/Workbench.tsx:1555` | `modeTip` zeigt jetzt Kleinbuchstaben (`Vim mode: terminal`), vorher Klartext-Label | Mit #1 mitentscheiden |
| 11 | Verdacht | Prozess | `git status` | Diff teilt Inhalte mit Branches in `ayaz-agent-worktrees/{md-links,glass-appearance,trash-title,ui-polish}`; `frontend/pnpm-lock.yaml` und zwei `.gitignore` untracked | Prüfen, was in welchen PR gehört, bevor committet wird |
| 12 | Verdacht | Flaky | `editor.spec:9,41`, `git.spec:94` | Rot nur bei paralleler Last, einzeln grün | Kein Fix nötig, ggf. `--workers` im Gate begrenzen |

## Tests
| Bereich | Vorhanden | Fehlt | Priorität |
|---------|-----------|-------|-----------|
| `editor/mdlinks.ts` | `mdlinks.test.ts` (neu) | Sonderzeichen im Pfad, `[[`, Bild-Filter, Deckel `POOL` | Mittel |
| `SetAppearance` (Go/TS) | `lsp.test.ts` nur Marksman-Mapping | Test, dass Wechsel hell/dunkel genau einen Aufruf auslöst | Niedrig |
| Statuszeilen-Label | E2E (veraltet) | Unit-Test für Label-Mapping | Hoch |
| Docs-Hub (F1) | `docsHub.test.ts`, E2E veraltet | E2E auf Modal | Hoch |
| PDF/Terminal/Session | E2E vorhanden, rot | Ursachenklärung | Mittel |

## Kürzungen
Keine sinnvolle Kürzung gefunden; die neuen Dateien sind knapp.

## Nicht geprüft
- Playwright-MCP-Browser: Chrome nicht installiert; stattdessen Playwright/WebKit aus `frontend/node_modules`.
- Native macOS-Teile (`appearance_darwin.go`, Glass-Backdrop) nur gelesen und kompiliert, nicht in der echten App gesehen.
- Projekte `debug`/`clangd`/`lsp` E2E nur im Gesamtlauf (grün), nicht einzeln.
- Kein Coverage-Lauf; Go-Pakete außerhalb der Änderungen nur über `go test` abgedeckt.
