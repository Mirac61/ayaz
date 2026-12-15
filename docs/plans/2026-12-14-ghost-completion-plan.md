# Plan: Ghost-Completion (Copilot, eigener Key, Ollama)

Status: teilweise fertig (Anzeige und Copilot sind auf dev; abgeglichen 2026-12-15). Offen: der eigene Key und Ollama —
davon ist nur der Go-Dienst da, das Frontend ruft ihn noch nicht auf.
Stand 2026-12-14, abgeglichen 2026-12-15 gegen `origin/dev` (Stand `808f041`). Ziel: graue Vorschläge beim Tippen wie in
VS Code, ohne dass Ayaz selbst Kosten hat. Der Nutzer bringt sein Konto oder seinen Key mit. Reihenfolge: zuerst die
Anzeige, dann Copilot, dann eigener Key und Ollama.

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

**Umgesetzt (PR #313, `9aca8a6` „grey ghost suggestions behind the cursor“, `169b9dc` „ghost hint row, asks on cursor and
insert mode“, `c0ebc1e` „keep ghost completion out of snippets and selections“).** Abweichungen vom Plan: Der Vorschlag
zeigt eine eigene Hinweiszeile („Tab accept · Esc dismiss“) unter der Cursorzeile statt eines Blocks direkt am Cursor;
gefragt wird auch beim Setzen des Cursors und beim Eintritt in den Insert-Mode, nicht nur nach dem Tippen. Der
Dev-Fake-Anbieter (`suggestFake` in `frontend/src/editor/ghost.ts`) ist nur in Dev-Builds aktiv. Tests in
`frontend/src/editor/__tests__/ghost.browser.test.ts`.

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

## Task: Copilot als Anbieter

**Umgesetzt (PR #314, `808f041` „Copilot als Anbieter für Ghost-Vorschläge“).** Abweichungen vom Plan: Der Server läuft
über einen eigenen LSP-Client (`frontend/src/editor/copilot.ts`) mit eigener Textsynchronisation, nicht über den
`LSPPlugin` des Editors. Der Sign-In nutzt `signIn` plus `workspace/executeCommand` mit dem `finishDeviceFlow`-Befehl
des Servers; der Status kommt über `didChangeStatus`. Die Statuszeile zeigt ein Textlabel
(„copilot: signed in / signed out / not installed“) in `frontend/src/shell/copilotItem.ts`, kein Icon. Der Server läuft
für alle Sprachen, aber Ayaz sendet keine Geheimnisse: Dateien nach Secret-Mustern (`frontend/src/editor/copilot.ts`,
`isPrivate`) werden nicht angefragt. Tests in `frontend/src/editor/__tests__/copilot.test.ts`,
`frontend/src/editor/__tests__/copilotClient.test.ts`.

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

## Task: Eigener API-Key und Ollama

**Teilweise umgesetzt (PR #319, `9ed6d2a` „OpenAI-compatible FIM service with a keychain key bound to its endpoint“).** Der
Go-Teil
steht: `app/ghost.go` mit `GhostService.Suggest` (Fill-in-the-Middle über HTTP, 4 000 Zeichen davor und 1 000 danach,
`max_tokens` 64, Timeout 3 s), dem Key in der Keychain unter dem Konto `openai-compatible` (Service `ayaz ghost`), gebunden
an die Origin des Endpoints, Redirects werden nicht verfolgt, und ein Fehler ergibt „kein Vorschlag“ mit höchstens einem
Hinweis pro Sitzung. Der Dienst ist in `main.go` registriert. Tests in `app/ghost_test.go`.
**Offen ist die Frontend-Seite:** Es gibt keinen `GhostProvider` für `openai-compatible`, `GHOST_PROVIDERS` in
`frontend/src/core/settings.ts` kennt nur `"copilot"`, und es gibt kein `ghost.endpoint` / `ghost.model` in den Settings
oder im Settings-Formular. Der Go-Dienst wird aus dem Frontend bisher nicht aufgerufen; ein Provider-Name
„openai-compatible“ in `settings.json` wird von der Settings-Prüfung abgelehnt.

**Ziel & betroffene Dateien:** Zweiter `GhostProvider` für Fill-in-the-Middle über HTTP. Settings: `ghost.provider:
"openai-compatible"`, `ghost.endpoint`, `ghost.model`; der Key liegt in der Keychain (vorhandener Weg aus
`app/agentkey.go`, eigener Schlüsselname), nie in `settings.json`. Vorlagen in den Settings: Ollama
(`http://localhost:11434`, ohne Key) und Mistral Codestral. Der Request geht aus Go (`app/`, ein neuer kleiner Service), nicht aus
dem Webview, damit der Key das Frontend nie erreicht. Kontext: bis 4 000 Zeichen vor und 1 000 nach dem Cursor,
`max_tokens` klein, Timeout 3 s.

**Akzeptanzkriterien:**
- Go-Test mit `httptest`: Prompt und Suffix landen im Body, der Key nur im Header, die Antwort wird zum Vorschlag.
- Go-Test: Timeout und HTTP-Fehler ergeben „kein Vorschlag“, keinen Toast pro Tastendruck (ein Hinweis pro Sitzung).
- Unit-Test: Wechsel von `ghost.provider` zur Laufzeit nimmt den neuen Anbieter ohne Neustart.

**Noch offen (Frontend):**
- Ein `GhostProvider`, der `GhostService.Suggest` über die native Brücke aufruft, plus `ghost.provider:
  "openai-compatible"` in `GHOST_PROVIDERS` (`frontend/src/core/settings.ts`) und im Settings-Formular
  (`frontend/src/core/settingsForm.ts`, `frontend/src/shell/SettingsPage.tsx`).
- Settings `ghost.endpoint` und `ghost.model` mit Vorlagen für Ollama (`http://localhost:11434`, ohne Key) und Mistral
  Codestral; in `app/settings.default.json` kommentiert.
- Der Key wird nur über den Go-Weg gesetzt und gelöscht (`GhostKeySet`, `GhostKeyClear`, `GhostKeyHas` in `app/ghost.go`);
  das Frontend darf ihn weder lesen noch speichern.
- Unit-Test: Wechsel von `ghost.provider` zur Laufzeit nimmt den neuen Anbieter ohne Neustart.

**Manual Check:** Ollama mit einem Code-Modell starten (z. B. `ollama run qwen2.5-coder:1.5b`), Provider auf Ollama
stellen: in einer Datei tippen, Pause, Vorschlag kommt. Ollama beenden: kein Fehler-Spam, höchstens ein Hinweis.
