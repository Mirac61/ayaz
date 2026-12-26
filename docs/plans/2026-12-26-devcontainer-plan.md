# Plan: Dev Containers

Status: Umgesetzt, wartet auf Review. Stand 2026-12-26.

Abweichungen vom Plan: Kopiert wird über `docker exec -i` als `remoteUser` (nicht `docker cp`), gestartet über
`devcontainer exec` (damit `remoteEnv` gilt). „Neu bauen“ gibt es nur im lokalen Fenster und verlangt, dass das
Container-Fenster zu ist. Für einen gestoppten Container gilt das vorhandene Wiederverbinden-Banner.

Ziel: `ayaz container <ordner>` (und ein Befehl in der Palette) startet den Container aus
`.devcontainer/devcontainer.json` und öffnet ein Ayaz-Fenster, in dem Dateien, Git, LSP, Debugger und Terminals **im
Container** laufen.

## Entscheidungen

- **Aufbau wie bei SSH.** Der vorhandene Server-Build (`ayaz-server-linux-<arch>`, statisch, mit sha256 aus dem Release)
  wird per `docker cp` in den Container kopiert, gestartet und in einem eigenen Fenster geöffnet.
- **Tunnel über `docker exec -i`.** Ayaz lauscht lokal auf `127.0.0.1`; je Verbindung startet
  `docker exec -i <id> ayaz-server proxy <port>` und reicht stdin/stdout an den Server im Container weiter. Keine
  veröffentlichten Ports, der Server bleibt auf `127.0.0.1`, das Image braucht weder `socat` noch `ssh`.
- **`devcontainer.json` liest die offizielle CLI** (`@devcontainers/cli`, vom Nutzer installiert, wie `ssh` bei Remote).
  `devcontainer up` kann Images, Dockerfiles, Compose, Features und Lifecycle-Befehle und antwortet mit
  `containerId`, `remoteUser` und `remoteWorkspaceFolder`. Verworfen: selbst parsen (viel Code, weicht vom Standard ab).
- **Vertrauen vor dem Start.** `initializeCommand` läuft auf dem Rechner selbst, Mounts und `privileged` öffnen ihn.
  Ohne Zustimmung wird nichts ausgeführt, auch nicht `devcontainer up`.

Nicht enthalten: Container auf einem SSH-Rechner, Verwaltung von Containern (stoppen, löschen, Logs), Dotfiles,
VS-Code-Erweiterungen aus `customizations`.

Grenzen: Docker und die CLI müssen installiert sein; im Container braucht Git und jeder Sprachserver eine eigene
Installation (über das Image oder Features); Entwickler-Builds ohne Release haben kein Server-Binary.

## Task: Vertrauen und Start des Containers
- **Ziel & betroffene Dateien:** `internal/devcontainer` (neu), `app/`
- Konfiguration finden, `initializeCommand`, Mounts, `runArgs`/`privileged` und Compose-Dateien anzeigen. Zustimmung
  gilt für den Hash aller Dateien in `.devcontainer/` samt verwiesener Compose-Dateien.
- Fehlt Docker oder die CLI: Meldung mit dem Installationsbefehl.
- **Akzeptanzkriterien:** Go-Tests mit gefälschten `docker`/`devcontainer` im PATH: ohne Zustimmung kein Aufruf von `up`;
  geänderte Datei fragt erneut; JSON-Ausgabe und Fehlerfälle.
- **Manual Check:** Ordner mit `initializeCommand` öffnen: der Befehl steht in der Frage.
- **Auto-Merge: nein**

## Task: Server, Tunnel und Fenster
- **Ziel & betroffene Dateien:** `internal/remote` (Download und Prüfung wiederverwenden), `internal/devcontainer`,
  `main.go` (`container`, `proxy`), `app/remote_window.go`, Palette
- Architektur per `docker exec uname -sm`, `docker cp`, Start mit `--workspace` als `remoteUser`, Fenstertitel
  „Container: <ordner>“, Fenster schließen beendet Server und Tunnel. Der Container läuft weiter.
- **Akzeptanzkriterien:** Go-Test: Proxy reicht HTTP und WebSocket durch; Test gegen echtes Docker in der Linux-CI
  (Baum, Speichern, Terminal zeigt den Container-Hostnamen).
- **Manual Check:** Beispielprojekt mit Go-Image: Datei ändern, Terminal, LSP.
- **Auto-Merge: nein**

## Task: `forwardPorts` und Neubauen
- **Ziel & betroffene Dateien:** `internal/devcontainer`, Palette
- Ports aus `forwardPorts` über denselben Tunnel lokal öffnen; Befehl „Container neu bauen“; Banner, wenn der Container
  gestoppt wurde.
- **Akzeptanzkriterien:** Go-Test für die Port-Weiterleitung; belegter lokaler Port ergibt eine klare Meldung.
- **Manual Check:** Dev-Server im Container starten, im lokalen Browser öffnen.
- **Auto-Merge: nein**
