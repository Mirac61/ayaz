# Plan: Ghost-Completion (Copilot, eigener Key, Ollama)

Status: fertig (Tasks 179 „Graue Vorschläge“, 180 „Copilot als Anbieter“ und 181 „Eigener API-Key und Ollama“ sind fertig; abgeglichen 2026-12-15).
Stand 2026-12-15. Ziel: graue Vorschläge beim Tippen wie in VS Code, ohne dass Ayaz selbst Kosten hat. Der Nutzer bringt
sein Konto oder seinen Key mit. Reihenfolge: zuerst die Anzeige, dann Copilot, dann eigener Key und Ollama.

Leitplanken: Branch von `origin/dev`, ein PR je Task gegen `dev`. `package.json`, `bun.lock`, `go.mod` und `go.sum`
bleiben unverändert; nötig ist nichts Neues (CodeMirror-Decorations, vorhandener LSP-Stream, `fetch`). UI-Tasks werden
erst nach Miracs Test gemergt. Budget K4 (Tippen ≤ 16 ms p95) darf nicht leiden: Anfragen nur nach Pause, alte abbrechen.

Fakten:
- GitHub bietet `@github/copilot-language-server` offiziell für fremde Editoren an (Neovim, Emacs, Zed nutzen ihn).
  Anmeldung per Device-Flow (`signIn`, Code im Browser, `finishDeviceFlow`), Vorschläge über
  `textDocument/inlineCompletion`. Copilot Free reicht. Ayaz bündelt den Server nicht; der Nutzer installiert ihn
  (`npm i -g @github/copilot-language-server`), später auch über „Language Server per Klick“.
- Claude-Login (Pro/Max) ist in fremden Apps nicht erlaubt; Claude geht nur per API-Key.

## Task: Graue Vorschläge im Editor

**Ziel & betroffene Dateien:** Eine CodeMirror-Extension, die einen Vorschlag als graues Widget hinter dem Cursor zeigt
(mehrzeilig als Block-Widget). `Tab` übernimmt ganz, `Cmd/Ctrl+→` übernimmt ein Wort, `Esc` und jedes andere Tippen,
das nicht zum Vorschlag passt, verwirft ihn. Passt das Getippte zum Anfang des Vorschlags, schrumpft er mit, statt neu
anzufragen. Mit Vim nur im Insert-Mode. `Tab` hat Vorrang nur, solange ein Vorschlag sichtbar ist; Snippets und die
Completion-Liste behalten sonst ihr `Tab`. Die Quelle ist eine Schnittstelle `GhostProvider { suggest(doc, pos, signal) }`;
in diesem Task gibt es nur einen Fake-Anbieter für Tests. Settings: `ghost.enabled` (Standard `false`), `ghost.delayMs`
(Standard 300). Neues `frontend/src/editor/ghost.ts`, Einbindung in `frontend/src/editor/editor.ts`.

**Akzeptanzkriterien:**
- Browser-Test: nach der Pause erscheint der Fake-Vorschlag; `Tab` fügt ihn ein, der Cursor steht am Ende.
- Browser-Test: passendes Weitertippen kürzt den Vorschlag ohne neue Anfrage; unpassendes verwirft ihn.
- Browser-Test: im Vim-Normal-Mode wird nie angefragt; `Tab` ohne Vorschlag verhält sich wie vorher.
- Unit-Test: eine neue Eingabe bricht die laufende Anfrage ab (`AbortSignal`), eine späte Antwort wird ignoriert.

**Manual Check:** `ghost.enabled: true` mit dem Fake-Anbieter (Dev-Schalter oder Test-Seite): in einer Go-Datei tippen,
Pause, grauer Text erscheint, `Tab` übernimmt, `Esc` verwirft.

**Auto-Merge: nein**

**Stand 2026-12-15: erledigt.** `frontend/src/editor/ghost.ts` (mit `ghostSource` und `GhostProvider`), Anbindung in
`frontend/src/editor/editor.ts`, Settings `ghost.enabled`/`ghost.delayMs` in `frontend/src/core/settings.ts` und
`app/settings.default.json`. Tests in `frontend/src/editor/__tests__/ghost.browser.test.ts`.

## Task: Copilot als Anbieter

**Ziel & betroffene Dateien:** `copilot-language-server --stdio` als eigener Server-Eintrag über den vorhandenen
LSP-Weg (`app/lsp.go`, gilt für alle Sprachen, ein Prozess pro Workspace). Ein `GhostProvider`, der
`textDocument/inlineCompletion` anfragt und Annehmen über die vom Server erwartete Meldung zurückgibt. Commands
„Copilot: Sign In“ und „Copilot: Sign Out“: Sign In ruft `signIn`, zeigt den Code mit Kopierknopf, öffnet die URL im
Browser und schließt mit `finishDeviceFlow` ab; ein zweites Sign In ist gesperrt, solange einer läuft. Die Statuszeile
zeigt ein kleines Copilot-Symbol mit „signed in / signed out / not installed“. Fehlt der Server, kommt der normale
Missing-Hinweis mit dem npm-Befehl in `INSTALL_TABLE`. Settings: `ghost.provider: "copilot"`.

**Akzeptanzkriterien:**
- Go-Test: der Server-Eintrag startet den Befehl unabhängig von der Dateisprache genau einmal pro Workspace.
- Unit-Test mit Fake-LSP: eine `inlineCompletion`-Antwort wird zum Ghost-Vorschlag; `range` wird beachtet.
- Unit-Test: Sign-In-Ablauf (Code anzeigen, `finishDeviceFlow`, Status „signed in“) und Sperre gegen zweites Sign In.
- Unit-Test: fehlender Server setzt Status „not installed“ und fragt nicht weiter an.

**Manual Check:** `npm i -g @github/copilot-language-server`, `ghost.enabled: true`, „Copilot: Sign In“ ausführen und im
Browser bestätigen: Statuszeile zeigt „signed in“. In einer Go-Datei `func add(a, b int) int {` tippen: grauer Vorschlag.

**Stand 2026-12-15: erledigt.** `frontend/src/editor/copilot.ts` (Device-Flow über `signIn`/`finishDeviceFlow`/`signOut`,
`textDocument/inlineCompletion`), der Server-Eintrag „copilot“ in `app/lsp.go`, der Install-Hint in
`frontend/src/editor/lsp.ts`, die Statuszeile in `frontend/src/shell/Statusline.tsx` mit `frontend/src/shell/copilotItem.tsx`.
Tests in `frontend/src/editor/__tests__/copilot.test.ts` und `copilotClient.test.ts`.

## Task: Eigener API-Key und Ollama

**Ziel & betroffene Dateien:** Zweiter `GhostProvider` für Fill-in-the-Middle über HTTP. Settings: `ghost.provider:
"openai-compatible"`, `ghost.endpoint`, `ghost.model`; der Key liegt in der Keychain (vorhandener Weg aus
`app/agentkey.go`, eigener Schlüsselname), nie in `settings.json`. Vorlagen in den Settings: Ollama
(`http://localhost:11434`, ohne Key) und Mistral Codestral. Der Request geht aus Go (`app/`, ein neuer kleiner Service), nicht aus
dem Webview, damit der Key das Frontend nie erreicht. Kontext: bis 4 000 Zeichen vor und 1 000 nach dem Cursor,
`max_tokens` klein, Timeout 3 s.

**Stand 2026-12-15 (gegen den Code geprüft):** Die Go-Hälfte ist fertig und gemergt (`app/ghost.go`, `app/ghost_test.go`,
als Wails-Service in `main.go` registriert). `GhostService.Suggest` schickt `prompt` (die letzten 4 000 Zeichen) und
`suffix` (die ersten 1 000), `max_tokens` 64, Timeout 3 s; der Key kommt als `Authorization`-Header, nie in den Body.
Der Key liegt in der Keychain (`ayaz ghost` / `openai-compatible`) und ist an den Origin des Endpoints gebunden: er geht
nur an `https` und nur an den Host, für den er gespeichert wurde (`GhostKeySet`, `GhostKeyHas`, `GhostKeyClear`).
Fehler ergeben „kein Vorschlag“ mit höchstens einem Hinweis pro Sitzung.

**Stand 2026-12-15: erledigt (beide Hälften).** Der Go-Dienst steht (`app/ghost.go`, `app/ghost_test.go`, als
Wails-Service in `main.go` registriert). `GhostService.Suggest` schickt `prompt` (die letzten 4 000 Zeichen) und
`suffix` (die ersten 1 000), `max_tokens` 64, Timeout 3 s; der Key kommt als `Authorization`-Header, nie in den Body.
Der Key liegt in der Keychain (`ayaz ghost` / `openai-compatible`) und ist an den Origin des Endpoints gebunden: er geht
nur an `https` und nur an den Host, für den er gespeichert wurde (`GhostKeySet`, `GhostKeyHas`, `GhostKeyClear`).
Fehler ergeben „kein Vorschlag“ mit höchstens einem Hinweis pro Sitzung.

Das Frontend fragt den Dienst jetzt an: `frontend/src/editor/ghostFim.ts` (der `GhostProvider` für Fill-in-the-Middle,
er liest Endpoint und Modell bei jeder Anfrage, ein Provider-Wechsel wirkt sofort), `ghost.provider:
"openai-compatible"` mit `ghost.endpoint` und `ghost.model` in `frontend/src/core/settings.ts` und
`frontend/src/core/settingsForm.ts`, der Go-Dienst in `frontend/src/core/backend.ts` (`ghostSuggest`, `ghostKeySet`,
`ghostKeyHas`, `ghostKeyClear`) und die Felder für Endpunkt, Modell, Vorlagen (Ollama, Codestral) und Key in
`frontend/src/shell/SettingsPage.tsx`. Die Bindings wurden neu erzeugt (`frontend/bindings/.../ghostservice.ts`).
Tests in `frontend/src/editor/__tests__/ghostFim.test.ts` und `frontend/src/shell/__tests__/SettingsPage.browser.test.ts`.

**Akzeptanzkriterien:**
- Go-Test mit `httptest`: Prompt und Suffix landen im Body, der Key nur im Header, die Antwort wird zum Vorschlag. **(erfüllt)**
- Go-Test: Timeout und HTTP-Fehler ergeben „kein Vorschlag“, keinen Toast pro Tastendruck (ein Hinweis pro Sitzung). **(erfüllt)**
- Unit-Test: Wechsel von `ghost.provider` zur Laufzeit nimmt den neuen Anbieter ohne Neustart. **(erfüllt)**

**Manual Check:** Ollama mit einem Code-Modell starten (z. B. `ollama run qwen2.5-coder:1.5b`), in den Einstellungen
(„Editing“) den Provider auf „Ollama / Codestral“ stellen, den Vorlagen-Knopf „Ollama“ anklicken, „Ghost completion“
einschalten, dann in einer Datei tippen, Pause, Vorschlag kommt. Ollama beenden: kein Fehler-Spam, höchstens ein
Hinweis. Ein Key (für Codestral) gehört in das Keychain-Feld, nicht in `settings.json`.
