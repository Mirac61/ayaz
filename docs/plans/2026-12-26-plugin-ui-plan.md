# Plan: Plugins mit eigener Oberfläche

Status: Umgesetzt, wartet auf Review (PR 393, ayaz-packs PR 10). Stand 2026-12-25. Baut auf `feat/plugin-commands` auf.

Entschieden: Plugin-**Skripte** laufen nie im App-Fenster (dort könnten sie jedes Wails-Binding aufrufen), sondern in
einem Rahmen mit `sandbox="allow-scripts"` ohne `allow-same-origin`. Plugin-**CSS** gilt im App-Fenster, ohne `url()`,
`@import` und Escapes. Verworfen: Skripte im App-Fenster mit Zustimmung (Zustimmung schützt dort vor nichts).

Format: `<config>/ui/<id>/` mit `plugin.json` (id, name, version, permissions, sha256 je Datei), `main.js`, `style.css`.
Zustimmung gilt für den Hash von `plugin.json`; jede Datei wird beim Laden geprüft.
Rechte: `editor:read`, `editor:write`. Ohne Rechte: Panel, Statuszeile, Befehle, Meldungen, eigener Speicher.

## Task: Format, Prüfung und Zustimmung
- **Ziel & betroffene Dateien:** `internal/uiplugins`, `app/uiplugins.go`
- **Akzeptanzkriterien:** Go-Tests: geänderte Datei, verbotenes CSS, unbekanntes Recht und Symlink werden abgelehnt.
- **Manual Check:** Beispiel in den Ordner kopieren, Ayaz fragt vor dem ersten Lauf.
- **Auto-Merge: nein**

## Task: Rahmen, API und CSS
- **Ziel & betroffene Dateien:** `frontend/src/core/uiPlugins.ts`, `shell/commands/uiPlugins.ts`, Statuszeile
- **Akzeptanzkriterien:** Browser-Test: Zugriff auf `parent`, `fetch`, Bild-Ping, eigene Navigation und `window.open`
  scheitern; API nur mit passendem Recht; Plugin-CSS ist während eines Dialogs aus.
- **Manual Check:** Panel öffnen, Esc, Dialog öffnen. Im echten macOS-Fenster wiederholen.
- **Auto-Merge: nein**

## Task: ayaz-packs
- **Ziel & betroffene Dateien:** `ayaz-packs`: `ui/`, `scripts/check.py`, CI, `CODEOWNERS`, `AGENTS.md`, Anleitung
- **Akzeptanzkriterien:** CI prüft mit dem Skript aus `main`, führt nichts Eingereichtes aus, lehnt WASM ohne Quelle ab.
- **Manual Check:** Test-PR mit `fetch` und `url()` wird rot.
- **Auto-Merge: nein**

Offen für später: Projekt lesen, Installation über die Marktplatz-Seite (kollidiert mit PR 382).
