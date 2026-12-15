# Plan: Agent mit MCP, Terminal und Review von Shell-Änderungen

Status: fertig (MCP, Terminals und Shell-Review sind auf dev; abgeglichen 2026-12-15). Ausnahmen: MCP-Server gehen nur bei `session/new` mit, Sessions werden nicht geladen (`session/load` fehlt); die Claude-Login-Frage unten ist nicht geklärt.
Stand 2026-12-14. Grundlage ist der offene Punkt „Agent (M93)“ in `docs/05-roadmap.md`: Ayaz prüft nur Dateien, die der
Agent über `fs/write_text_file` schreibt; die Terminal-Fähigkeit ist aus, und MCP-Server werden nicht weitergegeben.

Leitplanken: Branch von `origin/dev`, ein PR je Task gegen `dev`. `package.json`, `bun.lock`, `go.mod` und `go.sum`
bleiben unverändert. UI-Tasks werden erst nach Miracs Test gemergt. Getestet wird mit `frontend/src/agent/fakeAgent.ts`.

Ausgangsstand im Code: `frontend/src/agent/acp.ts` meldet `clientCapabilities: { fs: …, terminal: false }` (Z. 158)
und `session/new` mit `mcpServers: []` (Z. 195).

Bitte vorab prüfen (kein Task): Settings > Agent bietet für Claude einen „eigenen Login“ an. Anthropic erlaubt die
Anmeldung mit Pro- oder Max-Konten seit 2026 nur in Claude Code und Anthropics eigenen Apps, nicht in Produkten auf
Basis des Agent SDK. Klären, ob `claude-agent-acp` mit Login darunter fällt; sonst den Login-Weg im UI als „API key“
führen.

## Task: MCP-Server an den Agent weitergeben

**Ziel & betroffene Dateien:** Neuer Settings-Block `agent.mcpServers`, eine Liste aus `{ name, command, args, env }`
(stdio), optional `{ name, type: "http", url, headers }`, wenn der Agent `mcpCapabilities.http` meldet. Der Block wird
bei `session/new` (und beim Laden einer Session) als `mcpServers` mitgeschickt. Einträge, die der Agent laut
`initialize`-Antwort nicht kann, werden ausgelassen und einmal als Hinweis gemeldet. `frontend/src/agent/acp.ts`,
Settings-Typ in `frontend/src/core`, `app/settings.default.json` (kommentiertes Beispiel).

**Akzeptanzkriterien:**
- Unit-Test mit Fake-Agent: `session/new` enthält die Server aus den Settings in ACP-Form (`env` als Liste `{name, value}`).
- Unit-Test: ohne Block bleibt es `mcpServers: []`.
- Unit-Test: ein HTTP-Server wird ausgelassen, wenn der Agent kein `http` meldet.
- Settings-Validierung: Eintrag ohne `name` oder `command` wird mit Hinweis übersprungen, nicht gesendet.

**Manual Check:** In `settings.json` einen MCP-Server eintragen (z. B. `npx -y @modelcontextprotocol/server-filesystem .`),
Agent-Panel öffnen (`<Space>It`), `/` tippen: die Tools des Servers sind in der Liste bzw. der Agent nennt sie auf Nachfrage.

## Task: Agent-Befehle laufen in Ayaz-Terminals

**Ziel & betroffene Dateien:** `terminal: true` melden und die ACP-Methoden `terminal/create`, `terminal/output`,
`terminal/wait_for_exit`, `terminal/kill` und `terminal/release` auf die vorhandenen PTY-Sessions legen. Jeder
Agent-Befehl öffnet einen Terminal-Split mit dem Titel „Agent: <Befehl>“, damit sichtbar ist, was läuft. `cwd` muss im
Workspace liegen (gleicher Pfad-Check wie beim Schreiben). `outputByteLimit` kürzt vom Anfang her. Im Modus „Ask“
fragt Ayaz vor jedem Befehl über die vorhandene Rechte-Liste. `frontend/src/agent/acp.ts`, neues
`frontend/src/agent/terminals.ts`, `frontend/src/shell/terminals.ts`.

**Akzeptanzkriterien:**
- Unit-Test mit Fake-Agent: `terminal/create` → `terminal/output` liefert die Ausgabe, `wait_for_exit` den Exit-Code.
- Unit-Test: `outputByteLimit` kürzt und setzt `truncated: true`.
- Unit-Test: `cwd` außerhalb des Workspace wird mit Fehler abgelehnt.
- Unit-Test: `release` beendet den Prozess und gibt die PTY frei; `kill` lässt die Ausgabe lesbar.

**Manual Check:** Agent mit Claude starten, „run `go test ./internal/git`“ schicken: ein Terminal-Split „Agent: go test …“
erscheint mit der Ausgabe, und der Agent fasst das Ergebnis zusammen.

## Task: Shell-Änderungen des Agents prüfen

**Ziel & betroffene Dateien:** Vor jedem Prompt-Turn merkt sich Ayaz den Stand des Arbeitsbaums: `git stash create`
plus eine Liste der unversionierten Dateien, ohne den Arbeitsbaum zu verändern. Nach dem Turn vergleicht Ayaz und
zeigt alle Dateien, die nicht über `fs/write_text_file` liefen, als Liste „Changed by the agent“ im Agent-Panel. Ein
Klick öffnet den Diff in der Diff-Ansicht aus M92; pro Datei „Keep“ oder „Undo“ (Undo stellt den gemerkten Stand her
bzw. löscht eine neue Datei nach Rückfrage). Ohne Git-Repo: Hinweis „Shell changes cannot be reviewed outside a git
repository“, keine Liste. Go: neue Funktion in `internal/git` (Snapshot, Vergleich, Wiederherstellen einer Datei),
Service in `app/`, UI in `frontend/src/shell/AgentPanel.tsx`.

**Akzeptanzkriterien:**
- Go-Test: Snapshot, dann Datei ändern, neue Datei anlegen, Datei löschen → Vergleich liefert genau diese drei.
- Go-Test: Wiederherstellen setzt Inhalt und Löschung zurück; Snapshot verändert weder Index noch Stash-Liste.
- Unit-Test: Dateien, die über `fs/write_text_file` liefen, stehen nicht doppelt in der Liste.
- Browser-Test: die Liste erscheint nach dem Turn; „Undo“ stellt den alten Inhalt im offenen Buffer her.

**Manual Check:** Agent bitten, per Shell `echo x >> README.md` auszuführen: unter dem Turn steht „Changed by the agent:
README.md“, Klick zeigt den Diff, „Undo“ entfernt die Zeile.

**Auto-Merge: nein**
