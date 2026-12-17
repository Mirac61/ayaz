# Plan: Agent mit MCP, Terminal und Review von Shell-Änderungen

Status: fertig (MCP, Terminals und Shell-Review sind auf dev; abgeglichen 2026-12-15). Ausnahmen: MCP-Server gehen nur bei `session/new` mit, Sessions werden nicht geladen (`session/load` fehlt); die Claude-Login-Frage unten ist nicht geklärt.
Stand 2026-12-14, abgeglichen 2026-12-15 gegen `origin/dev` (Stand `808f041`). Grundlage ist der offene Punkt „Agent (M93)“ in
`docs/05-roadmap.md`: Ayaz prüft nur Dateien, die der Agent über `fs/write_text_file` schreibt; die Terminal-Fähigkeit ist
aus, und MCP-Server werden nicht weitergegeben.

Leitplanken: Branch von `origin/dev`, ein PR je Task gegen `dev`. `package.json`, `bun.lock`, `go.mod` und `go.sum`
bleiben unverändert. UI-Tasks werden erst nach Miracs Test gemergt. Getestet wird mit `frontend/src/agent/fakeAgent.ts`.

Ausgangsstand im Code (vor der Umsetzung): `frontend/src/agent/acp.ts` meldete `clientCapabilities: { fs: …, terminal: false }`
und `session/new` mit `mcpServers: []`. Stand 2026-12-15: `terminal` ist jetzt an den Host gebunden
(`terminal: this.host.terminal !== undefined`, `frontend/src/agent/acp.ts` Z. 218), und `session/new` schickt die Server aus
den Settings (`mcpServers: mcp.servers`, Z. 268).

Bitte vorab prüfen (kein Task): Settings > Agent bietet für Claude einen „eigenen Login“ an. Anthropic erlaubt die
Anmeldung mit Pro- oder Max-Konten seit 2026 nur in Claude Code und Anthropics eigenen Apps, nicht in Produkten auf
Basis des Agent SDK. Klären, ob `claude-agent-acp` mit Login darunter fällt; sonst den Login-Weg im UI als „API key“
führen.

## Task: MCP-Server an den Agent weitergeben

**Umgesetzt (PR #305, `6b9305d` „hand the MCP servers of settings.json to the agent“, `fbdea1d` „MCP env values and args
must be strings, malformed servers are skipped“, `60e6eb6` „name unsupported MCP server types and skip non-string env
values“).** Abweichungen vom Plan: Das Laden einer Session gibt es nicht (`session/load` fehlt), die Server gehen daher
nur bei `session/new` mit. Ein Nebenturn für den Titel (die Sitzung mit dem Agenten-Titel) bekommt die Server nicht, sonst
startet jeder Turn die MCP-Server neu (`openSession(cwd, withMcp)`, `frontend/src/agent/acp.ts`). Umsetzung in
`frontend/src/agent/acp.ts` (`acpMcpServers`), Settings in `frontend/src/core/settings.ts` (`agent.mcpServers`) und
`app/settings.default.json`.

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

**Umgesetzt (PR #306, `b708a6b` „run the agent's commands in Ayaz terminals“, `e7920ed` „terminal output without the exit
notice and trailing blank rows“).** Umsetzung in `frontend/src/agent/terminals.ts` (`AgentTerminals`, `TerminalHost`) und
`frontend/src/agent/acp.ts` (die `terminal/*`-Methoden); der Host kommt aus `frontend/src/shell/terminals.ts`.
`outputByteLimit` kürzt vom Ende her (der Code behält die letzten N Bytes, weil das Ende eines Builds zählt), nicht vom
Anfang wie im Plan.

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

**Umgesetzt (PR #307, `5118c66` „review the files the agent's shell commands changed“).** Abweichungen vom Plan: Der Stand wird
nicht mit `git stash create` gemerkt, sondern mit einer Kopie des Index (`git add -A` in einem `GIT_INDEX_FILE`), daraus ein
Tree-Objekt (`internal/git/snapshot.go`, `Snapshot`, `ChangedSince`, `RestoreFile`); Index und Stash-Liste bleiben dabei
unberührt. Die Liste zeigt „M“/„A“/„D“ pro Datei mit „Keep“ und „Undo“ (`frontend/src/shell/AgentPanel.tsx`,
`frontend/src/shell/agent.ts`). Ohne Git-Repo kommt der Hinweis „Shell changes cannot be reviewed outside a git
repository“.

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
