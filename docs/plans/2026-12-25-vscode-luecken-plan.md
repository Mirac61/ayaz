# Plan: Lücken zu VS Code

Status: In Arbeit
Stand 2026-12-25. Signieren kommt erst, wenn es Nutzer gibt. SSH-Wiederverbinden ist schon auf `dev` und fällt weg.
Ein PR je Task gegen `dev`, keine neuen Abhängigkeiten.

Entschieden: Sync über einen frei gewählten Ordner (statt eigenem Git-Repo mit Konflikt- und Anmeldelogik).
Plugins bekommen Befehle und Lesezugriff (statt eigener Oberfläche, die sich später schwer ändern lässt).
Notebooks werden nur angezeigt (Ausführen bräuchte Kernel-Protokoll und Zellen-Editor).

## Task: Auto-Save

- **Ziel & betroffene Dateien:** `core/buffers.ts`, `core/settings*.ts`, `shell/Workbench.tsx`, `shell/SettingsPage.tsx`, `app/settings.default.json`
- **Akzeptanzkriterien:** `"autoSave": "off" | "delay" | "blur"`, Standard aus. Formatiert nie; neue Dateien, ungeprüfte Agent-Edits und Konflikte bleiben liegen. Unit-Test in `buffers.test.ts`.
- **Manual Check:** `"autoSave": "delay"`, tippen, 2 s warten: der Punkt im Tab verschwindet.
- **Auto-Merge: nein**

## Task: Falt-Pfeile am Rand

- **Ziel & betroffene Dateien:** `editor/editor.ts` mit `foldGutter` aus `@codemirror/language` (schon installiert).
- **Akzeptanzkriterien:** Faltbare Zeilen haben einen Pfeil, Klick faltet; Git-, Breakpoint- und Test-Spalte bleiben. Browser-Test.
- **Manual Check:** Go-Datei öffnen, Pfeil neben `func` klicken.
- **Auto-Merge: nein**

## Task: Agent-Sitzungen fortsetzen

- **Ziel & betroffene Dateien:** `agent/acp.ts`, `shell/agent.ts`, `agent/fakeAgent.ts`
- **Akzeptanzkriterien:** `session/load` nur, wenn der Agent `loadSession` meldet, sonst `session/new`; MCP-Server gehen mit. Sitzungs-ID je Ordner, außerhalb des Projekts. Unit-Tests für beide Wege und den Fehlerfall.
- **Manual Check:** Agent fragen, Ayaz neu starten, Verlauf ist wieder da.
- **Auto-Merge: nein**

## Task: Notebook-Ansicht

- **Ziel & betroffene Dateien:** `viewers/` (neuer Viewer in der Registry), vorhandener Markdown-Renderer
- **Akzeptanzkriterien:** `.ipynb` zeigt Code, Markdown, Text- und Bild-Ausgaben, nur lesend. HTML und SVG sind fremd: kein Skript darf laufen (Test mit `<script>` und `onerror`). Kaputtes JSON öffnet als Text.
- **Manual Check:** Ein Notebook mit Diagramm öffnen.
- **Auto-Merge: nein**

## Task: Settings-Sync ueber Ordner

- **Ziel & betroffene Dateien:** `app/config.go`, Settings-Seite
- **Akzeptanzkriterien:** Ein Ordnerpfad (rechnerlokal gespeichert) ersetzt den Ablageort von settings, keymap und snippets. Dateien, die dort schon liegen, gelten; die lokalen bleiben als Sicherung. Hinweis: `mcpServers` kann Tokens enthalten. Go-Tests.
- **Manual Check:** Ordner wählen, Datei dort ändern: Ayaz übernimmt es.
- **Auto-Merge: nein**

## Task: Plugin-Befehle

- **Ziel & betroffene Dateien:** `internal/plugins`, `examples/plugins`, Palette
- **Akzeptanzkriterien:** Ein Manifest neben dem `.wasm` nennt Befehle mit Titel; sie stehen in der Palette. Plugins ohne Manifest laufen wie bisher. Go- und Unit-Tests.
- **Manual Check:** Beispiel-Plugin installieren, Befehl in der Palette wählen.
- **Auto-Merge: nein**

## Task: Plugins lesen Projektdateien

- **Ziel & betroffene Dateien:** `internal/plugins`, `app/`, Rückfrage in der UI
- **Akzeptanzkriterien:** Nur lesend, nach Zustimmung je Projekt und Plugin-Hash. Symlinks führen nie aus dem Ordner (Test).
- **Manual Check:** Plugin starten, Rückfrage ablehnen und annehmen.
- **Auto-Merge: nein**

## Task: Minimap

- **Ziel & betroffene Dateien:** `editor/minimap.ts`
- **Akzeptanzkriterien:** Eigenes Canvas ohne neue Abhängigkeit, `"minimap": false` als Standard; Klick springt. Tippen in großen Dateien bleibt im Budget.
- **Manual Check:** Einschalten, große Datei scrollen.
- **Auto-Merge: nein**

## Task: Windows-Tests in CI

- **Ziel & betroffene Dateien:** `.github/workflows/ci.yml`
- **Akzeptanzkriterien:** Der Windows-Job testet alle Go-Pakete, die dort laufen; Ausnahmen stehen mit Grund im Workflow.
- **Manual Check:** CI-Lauf ansehen.
- **Auto-Merge: nein**

## Task: Dev Containers

- **Ziel & betroffene Dateien:** `internal/remote`
- **Akzeptanzkriterien:** Prüfen, ob `ssh` gegen `docker exec` getauscht werden kann; nur dann bauen. `devcontainer.json` führt Befehle erst nach Vertrauensfrage aus.
- **Manual Check:** Ordner mit `devcontainer.json` öffnen.
- **Auto-Merge: nein**

## Ergebnis Dev Containers (geprüft 2026-12-25)

Nicht gebaut. `internal/remote` braucht den Port-Tunnel von `ssh -L` (dazu `scp` und Wiederverbinden); `docker exec`
kann keine Ports weiterleiten. Ein Tausch reicht also nicht. Nötig wären: Port beim Containerstart veröffentlichen
(oder ein eigener Weiterleiter über `docker exec -i`), `docker cp` statt `scp`, `devcontainer.json` lesen und vor
dessen Befehlen nach Vertrauen fragen. Das ist ein eigener Plan mit 3 bis 4 PRs.
