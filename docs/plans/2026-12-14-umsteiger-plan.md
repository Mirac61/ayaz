# Plan: Umsteiger in der ersten Minute halten

Status: fertig (Erststart, VS-Code-Tasten, LSP-Installation; abgeglichen 2026-12-15).
Stand 2026-12-14, abgeglichen 2026-12-15 gegen `origin/dev` (Stand `808f041`). Ziel: Wer von VS Code kommt und Ayaz zum
ersten Mal öffnet, soll nicht an Vim, an ungewohnten Tasten oder einem fehlenden Language Server scheitern.

Leitplanken: Branch von `origin/dev`, ein PR je Task gegen `dev`. `package.json`, `bun.lock`, `go.mod` und `go.sum`
bleiben unverändert. UI-Tasks werden erst nach Miracs Test gemergt.

Was es schon gibt:
- `"vim": true` in `app/settings.default.json`; Vim lässt sich abschalten.
- Startseite (M28): `frontend/src/shell/WelcomePage.tsx`, `startPage.ts`.
- Keymap: `app/keymap.default.json`, Laden über `ConfigService.Keymap()` und `frontend/src/core/keymap.ts`.
- Installbefehle je Server und Plattform: `INSTALL_TABLE` in `frontend/src/editor/lsp.ts`, Status „missing“ über das
  Event `lsp:status` (`app/lsp.go`), Hinweis einmal pro Sprache (`frontend/src/shell/lspMissing.ts`).

Von Hand, kein Agent-Task: **Demo-GIF im README.** 15–20 s aufnehmen (Markdown tippen mit Vorschau, PDF daneben,
Lazygit unten), mit `ffmpeg` unter 5 MB bringen und über `docs/screenshot.png` im README setzen.
Stand 2026-12-15: erledigt, das GIF liegt unter `docs/media/demo.gif` und wird im README eingebunden.

## Task: Erster Start fragt nach Vim

**Umgesetzt (PR #297, `2787231` „ask for Vim or standard keys on the first start“; danach PR #300, `b9257e6` „setup page
with theme, keys, editor and agent rows“ und `0ba8601` „full-window first-start page with three keyboard tiles“).**
Abweichungen vom Plan: Die Frage steht nicht als Karte oben auf der Startseite, sondern auf einer eigenen Seite über das
ganze Fenster (`frontend/src/shell/OnboardingPage.tsx`, eingebunden in `frontend/src/shell/Workbench.tsx`); das Schreiben
der Antwort liegt in `frontend/src/shell/onboarding.ts`. „Vim keys“ / „Standard keys“ gibt es als Auswahl der Tasten, und
die Seite bietet zusätzlich Theme, Editor und Agent. Das Flag heißt `onboarded` (`frontend/src/core/settings.ts`).

**Ziel & betroffene Dateien:** Beim allerersten Start (es gibt noch keine `settings.json` des Nutzers, oder ein neues
Flag `"onboarded"` fehlt) zeigt die Startseite oben eine Karte mit zwei Knöpfen: „Vim keys“ und „Standard keys“. Die Wahl
schreibt `vim` (und mit Task 2 `keymapPreset`) sowie `"onboarded": true` in `settings.json`; danach erscheint die Karte
nie wieder. Mit Esc oder „Later“ bleibt Vim an, und die Karte kommt beim nächsten Start wieder. `WelcomePage.tsx`,
`welcomePage.css`, Schreiben über den vorhandenen Settings-Weg (`writeSettings` in `frontend/src/core`).

**Akzeptanzkriterien:**
- Browser-Test: ohne `onboarded` ist die Karte sichtbar; Klick auf „Standard keys“ schreibt `vim: false` und
  `onboarded: true`, die Karte verschwindet, ein offener Editor ist nicht mehr im Vim-Modus.
- Browser-Test: mit `onboarded: true` gibt es keine Karte.
- Unit-Test für die Funktion, die aus den Settings entscheidet, ob die Karte gezeigt wird.
- Kommentare in `settings.json` bleiben beim Schreiben erhalten (vorhandenen Weg nutzen, Test falls neu).

**Manual Check:** Config-Ordner kurz umbenennen, Ayaz starten: Karte erscheint. „Standard keys“ klicken, Datei öffnen,
`i` tippt ein „i“. Ayaz neu starten: Karte ist weg. Config-Ordner zurückbenennen.

**Auto-Merge: nein**

## Task: Tastenbelegung im VS-Code-Stil

**Umgesetzt (PR #298, `f897ff4` „add a VS Code keymap preset“).** Die Preset-Datei liegt wie geplant in
`frontend/src/core/keymap.vscode.json`; das Setting `keymapPreset` (`"default"` | `"vscode"`) in
`frontend/src/core/settings.ts`, das Laden in `frontend/src/core/keymap.ts` (`baseKeymap`).

**Ziel & betroffene Dateien:** Neues Setting `"keymapPreset": "default" | "vscode"`. `vscode` legt eine mitgelieferte
`frontend/src/core/keymap.vscode.json` (im Frontend gebündelt, nicht in Go eingebettet) zwischen die Defaults und die `keymap.json` des Nutzers (die Nutzerdatei gewinnt immer).
Inhalt: die gängigen VS-Code-Kürzel auf vorhandene Command-IDs, mindestens `Cmd/Ctrl+P` Dateien, `Cmd/Ctrl+Shift+P`
Commands, `Cmd/Ctrl+Shift+F` Suche, `Cmd/Ctrl+B` Seitenleiste, `` Ctrl+` `` Terminal, `Cmd/Ctrl+D` nächstes
Vorkommen, `F2` Umbenennen, `F12` Definition, `Cmd/Ctrl+/` Kommentar, `Cmd/Ctrl+W` Tab schließen. Ein Kürzel, für
das es keinen Command gibt, bleibt weg (nicht neu bauen); F2 und F12 gibt es nativ im Editor, Cmd+D und Cmd+/ ebenfalls, daher stehen sie nicht im Preset. Die Karte aus Task 1 setzt bei „Standard keys“ zusätzlich
`keymapPreset: "vscode"`. `frontend/src/core/keymap.ts`, `app/settings.default.json` (kommentierter Eintrag).

**Akzeptanzkriterien:**
- Unit-Test: jede Command-ID in `keymap.vscode.json` existiert in der Command-Liste.
- Unit-Test: Reihenfolge Default < Preset < Nutzer-Keymap; ein Nutzereintrag überschreibt das Preset.
- Unit-Test: `keymapPreset: "default"` oder fehlend ändert nichts gegenüber heute.
- Unit-Test: die Preset-Datei ist gültiges JSON (sie wird beim Laden mit `parseUserKeymap` geprüft).

**Manual Check:** In `settings.json` `"keymapPreset": "vscode"` setzen und speichern: `Cmd+P` öffnet den Dateifinder,
`Cmd+Shift+F` die Suche, `F12` springt zur Definition in einer Go-Datei.

## Task: Language Server per Klick installieren

**Umgesetzt (PR #299, `5ae6046` „install a missing language server from its warning“; danach PR #317,
`755302b` „choose the package manager and run package.json scripts“).** Der Knopf „Install“ steht im Hinweis
(`frontend/src/shell/lspMissing.ts`), die Tabelle `INSTALL_TABLE` und die Hilfsfunktionen in `frontend/src/editor/lsp.ts`
(`installableServers`); Copilot steht mit `npm i -g @github/copilot-language-server` in derselben Tabelle.

**Ziel & betroffene Dateien:** Der Hinweis „Server fehlt“ bekommt einen Knopf „Install“, wenn `INSTALL_TABLE` für die
Plattform einen ausführbaren Befehl hat (kein Freitext wie „download … and put it in PATH“: dafür ein Feld oder eine
Kennzeichnung je Eintrag ergänzen). Der Knopf öffnet einen Terminal-Split im Projektordner und führt den Befehl dort
sichtbar aus, ohne ihn heimlich im Hintergrund zu starten. Endet er mit Exit 0, wird `missing` für diese Sprache gelöscht und der
Server neu verbunden; sonst bleibt der Hinweis, und die Ausgabe steht im Terminal. Ein Befehl, dessen Werkzeug fehlt
(`go`, `npm`, `rustup` nicht im PATH), zeigt das vorher als Text statt eines Knopfes. Betroffen: `frontend/src/editor/lsp.ts`
(Tabelle, `missing`), `frontend/src/shell/lspMissing.ts` bzw. die Toast-Stelle, `frontend/src/shell/terminals.ts`.

**Akzeptanzkriterien:**
- Unit-Test: für jeden Eintrag von `INSTALL_TABLE` ist klar, ob er per Knopf läuft; Freitext-Einträge bekommen keinen Knopf.
- Unit-Test: nach erfolgreichem Lauf ist `ws:server` nicht mehr in `missing`, und ein neuer Verbindungsversuch startet.
- Browser-Test: der Hinweis zeigt den Knopf; Klick öffnet einen Terminal mit genau dem Befehl (Fake-Terminal).
- Der Befehl kommt nur aus der Tabelle im Code, nie aus Settings oder einem Netzwerk-Download.

**Manual Check:** `gopls` kurz aus dem PATH nehmen (umbenennen), eine Go-Datei öffnen: Hinweis mit „Install“. Klicken:
Terminal zeigt `go install …`; danach zeigt Hover (`K`) wieder Typinfos.

**Auto-Merge: nein**
