# Plan: Remote-Entwicklung über SSH

Status: Plan, nicht begonnen
Stand 2026-12-14, abgeglichen 2026-12-15 gegen `origin/dev` (Stand `808f041`). Ziel: `ayaz remote user@host:/pfad` öffnet einen
Ordner auf einem anderen Rechner in einem nativen Ayaz-Fenster: Dateien, Suche, Git, LSP und Terminals laufen dort, die
Oberfläche lokal. Am Code ist nichts davon umgesetzt: es gibt kein `internal/remote`, kein `ayaz remote` in `app/cli.go`,
kein Token für den Server-Build und kein Fenster auf einem Tunnel.

Grundlage ist der Server-Build (`task build:server`, `-tags server`). Darin laufen die Go-Dienste ohne Fenster, und das
Frontend spricht ohne native Brücke über WebSockets mit ihnen (`frontend/src/core/backend.ts`, `nativeBridge.ts`).
Die E2E-Tests nutzen genau das.

Leitplanken: Branch von `origin/dev`, ein PR je Task gegen `dev`. `package.json`, `bun.lock`, `go.mod` und `go.sum`
bleiben unverändert: SSH läuft über das System-`ssh` per `exec`, nicht über eine Go-SSH-Bibliothek. UI-Tasks werden erst
nach Miracs Test gemergt.

**Sicherheit zuerst:** Der Server-Build öffnet Terminals. Heute prüft er nur die Origin (`app/guard.go`, `ownOrigin`).
Task 1 muss gemergt sein, bevor ein Remote-Binary irgendwo ausgeliefert wird.
Stand 2026-12-15: Der Server-Build hat weiterhin kein Token und keine 401; die Adresse kommt aus `WAILS_SERVER_HOST` und
`WAILS_SERVER_PORT` (so startet es `frontend/playwright.config.ts`). Das Docker-Image setzt `WAILS_SERVER_HOST=0.0.0.0`
(`build/docker/Dockerfile.server`), dort ist der Server also bewusst von außen erreichbar — für Task 1 heißt das: die
Bindung an `127.0.0.1` darf nicht stillschweigend gelten, wenn jemand den Server-Build im Docker benutzt.

Größtes Risiko: Task 3 (natives Wails-Fenster auf einer entfernten Adresse). Er beginnt mit einem Spike; scheitert der,
fällt der Plan auf „Systembrowser öffnen“ zurück, und Task 3 wird entsprechend umgeschrieben.

## Task: Server-Build absichern

**Ziel & betroffene Dateien:** Der Server-Build lauscht nur auf `127.0.0.1` (Port wählbar, Standard zufällig frei) und
verlangt ein zufälliges Token (32 Byte, hex), das bei jedem Start neu erzeugt und einmal auf stdout ausgegeben wird
(`AYAZ_URL=http://127.0.0.1:<port>/?token=…`). Die erste Seite tauscht das Token gegen ein HttpOnly-,
SameSite=Strict-Cookie; jede weitere Anfrage und jeder WebSocket ohne gültiges Cookie bekommt 401. Vergleich in
konstanter Zeit. Für E2E bleibt ein ausdrücklicher Schalter (`AYAZ_SERVER_TOKEN` aus der Umgebung), damit Playwright
den Wert kennt. `app/guard.go`, `app/guard_server.go`, Start in `main.go`, `frontend/e2e`-Setup.

**Akzeptanzkriterien:**
- Go-Test: ohne Cookie → 401 für HTTP und WebSocket-Upgrade; mit Token-URL → Cookie gesetzt, Redirect ohne Token.
- Go-Test: falsches Token → 401; das Token steht nicht in Logs außer der einen Startzeile.
- Go-Test: Adresse ist `127.0.0.1`, auch wenn eine Umgebungsvariable `0.0.0.0` will (ausdrücklicher Override nur mit
  Warnung, oder gar nicht).
- E2E-Smoke-Set läuft mit dem Token weiter grün.

**Manual Check:** `task build:server`, Binary starten: die ausgegebene URL im Browser öffnen, Ayaz lädt. Dieselbe Adresse
ohne `?token` in einem privaten Fenster öffnen: 401.

## Task: Befehl `ayaz remote`

**Ziel & betroffene Dateien:** `ayaz remote user@host:/pfad` (CLI in `app/cli.go`):
1. `ssh host uname -sm` ermittelt Betriebssystem und Architektur; unterstützt sind zunächst Linux amd64 und arm64.
2. Prüft `~/.cache/ayaz/server-<version>` auf dem Host; fehlt es, wird das passende Server-Binary aus dem Release
   (neues Artefakt `ayaz-server-linux-<arch>.tar.gz` mit sha256) lokal geladen und per `scp` kopiert, ohne dass der Host
   selbst aus dem Netz lädt.
3. Startet es per `ssh -L <lokaler Port>:127.0.0.1:<remote Port> host …/server-<version> --workspace /pfad` und liest die
   `AYAZ_URL`-Zeile.
4. Gibt die lokale URL mit Token zurück; der SSH-Prozess lebt, solange die Sitzung lebt, und wird beim Beenden gestoppt.
Nutzt die `~/.ssh/config` des Nutzers (Hosts, Keys, Jump-Hosts) unverändert. Release-Workflow bekommt das neue
Artefakt. `app/cli.go`, neues `internal/remote` (ssh-Aufrufe, Versionspfad, Ausgabe parsen), `.github/workflows` (Release).

**Akzeptanzkriterien:**
- Go-Test mit einem Fake-`ssh` im PATH (Shell-Skript): die Befehlsfolge stimmt; ein vorhandenes Binary wird nicht
  erneut kopiert.
- Go-Test: `AYAZ_URL`-Parsing, Fehlermeldung bei unbekannter Architektur, bei SSH-Fehler (Exit ≠ 0, stderr wird gezeigt).
- Go-Test: sha256-Prüfung des geladenen Artefakts; falscher Hash bricht ab.
- `docs/02-architecture.md` nennt `internal/remote`.

**Manual Check:** Gegen einen Linux-Rechner oder eine VM, die per SSH erreichbar ist: `ayaz remote vm:~/code/projekt` gibt
eine URL aus; im Browser geöffnet zeigt sie den Baum des entfernten Ordners, und das Terminal hat den Hostnamen der VM.

## Task: Natives Fenster auf den Tunnel

**Ziel & betroffene Dateien:** Zuerst ein Spike (Ergebnis kurz unter diesem Abschnitt festhalten): Lädt ein Wails-v3-Fenster
`http://127.0.0.1:<port>` sauber, und erkennt das Frontend dort „keine native Brücke“, sodass es die WebSocket-Streams
nutzt statt der lokalen Bindings? Wenn ja: `ayaz remote` öffnet statt des Browsers ein neues Ayaz-Fenster mit dieser URL,
Titel `<host>: <ordner>`, eigener Farbmarkierung in der Statuszeile („SSH <host>“). Native Datei-Dialoge sind im
Remote-Fenster aus; „Open…“ nutzt den eigenen Picker gegen den entfernten Baum. Lokale Menüs, die nur lokal Sinn ergeben
(„Open folder…“, „Reveal in Finder“), sind ausgegraut. Schließen des Fensters beendet den SSH-Prozess. Der Start-Hub
listet zuletzt genutzte Remote-Ordner. `app/` (Fenster-Erzeugung), `frontend/src/core/nativeBridge.ts`,
`frontend/src/shell/WelcomePage.tsx`, Statuszeile.

**Akzeptanzkriterien:**
- Spike-Ergebnis steht im Plan; bei „nein“ wird der Task auf Browser umgeschrieben, bevor Code entsteht.
- Unit-Test: im Remote-Modus meldet die Brücke „remote“, native Dialoge werden nicht aufgerufen.
- Go-Test: Fenster schließen stoppt den SSH-Prozess (Fake-Prozess).
- Unit-Test: der Start-Hub speichert und zeigt Remote-Einträge getrennt von lokalen.

**Manual Check:** `ayaz remote vm:~/code/projekt`: ein Ayaz-Fenster öffnet sich mit „SSH vm“ in der Statuszeile. Datei
öffnen, ändern, `:w`: die Datei ist auf der VM geändert. Fenster schließen: `ps` lokal zeigt keinen `ssh -L` mehr.

**Auto-Merge: nein**

## Task: Wiederverbinden nach Abbrüchen

**Ziel & betroffene Dateien:** Fällt der Tunnel kurz weg (WLAN-Wechsel, Laptop zu), baut Ayaz ihn bis zu 60 s lang mit
wachsendem Abstand neu auf und verbindet die Streams wieder. Der Server auf dem Host lebt in der Zeit weiter (startet
mit `nohup` bzw. `setsid`, beendet sich erst nach 10 min ohne Client). Ungespeicherte Buffer bleiben im Fenster;
Terminals hängen sich an ihre PTY wieder an, statt neu zu starten. Während der Pause: Banner „Reconnecting to <host>…“,
Schreiben ist gesperrt (kein Datenverlust durch Schreiben ins Leere). Nach 60 s: Banner mit „Reconnect“ und „Close“.
`internal/remote`, Server-Seite für Leerlauf-Timeout, `frontend/src/core/backend.ts` (Stream-Neuaufbau).

**Akzeptanzkriterien:**
- Go-Test: Server beendet sich nach Leerlauf-Timeout ohne Client, bleibt mit Client am Leben.
- Unit-Test: Stream-Abbruch → Status „reconnecting“, Schreibbefehle sind gesperrt; nach Erfolg werden sie wieder frei.
- Unit-Test: ein Terminal-Stream hängt sich an dieselbe PTY-ID an, ohne Neustart der Shell.
- E2E mit Server-Build: Server-Verbindung kurz kappen (Proxy schließen), danach geht Tippen und Speichern weiter.

**Manual Check:** Remote-Fenster offen, im Terminal `top` laufen lassen, WLAN 10 s aus: Banner erscheint, danach läuft `top`
weiter, eine vorher ungespeicherte Änderung lässt sich mit `:w` speichern.

**Auto-Merge: nein**
