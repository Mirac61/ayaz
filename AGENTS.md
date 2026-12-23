# Ayaz — Regeln für Agenten

## Commands
- Go: `go test -race ./...`
- Frontend Typecheck & Unit-Tests: `bun run --cwd frontend typecheck && bun run --cwd frontend test`
- Frontend Browser-Tests (bei UI/CodeMirror/DOM-Änderungen Pflicht): `bun run --cwd frontend test:browser`
- Frontend Build (Pflicht vor `go test`/`go build` wegen Embed): `bun run --cwd frontend build`
- Schnelles Gesamt-Gate: `task test`

## Harte Verbote
Was ich in einer interaktiven Session ausdrücklich verlange, geht diesen Regeln vor, außer bei den Verboten zu Tests und Secrets.

- Im interaktiven `/work`-Ablauf und in Cockpit-Läufen gilt: Nach bestandenem Review ist ausschließlich `git push -u origin feat/task-<id>` (bzw. `git push` auf diesen Branch) erlaubt, ohne weitere Push-Optionen (kein `-f`, `--force-with-lease`, `+refspec`, `--delete`, keine anderen Branches). Danach `gh pr create` gegen die Basis des Tasks, ohne vorher zu fragen. Basis des Tasks ist der Branch, von dem `feat/task-<id>` abgeht; bei gestapelten Tasks der Branch des Vorgängers. Sonst nur lesende `gh`-Befehle.
- Niemals mergen oder ändern (`gh pr merge`, `gh pr edit`, Labels wie `automerge`, `git merge` in `dev`/`main`), niemals nach `main`/`dev` pushen, keine Tags/Releases/Version-Bumps. Der Agent mergt nie selbst; Auto-Merge macht nur `scripts/agent-night.sh` nach den Regeln in `scripts/review-gate.sh`, alles andere merge ich.
- Night-Runner (`scripts/agent-night.sh`) ausgenommen: Dort darf der Agent weder `git commit` noch `git push` noch `gh` ausführen; Review, Commit, Push und PR übernimmt der Host. Sonst sind saubere Conventional Commits erlaubt.
- In `/work`- und Cockpit-Läufen: stoppen und fragen nur bei einer echten Rückfrage, also den Fällen aus `/work` Schritt 3, bei DECISION (Schritt 6) und beim Blockieren (Schritt 7); sonst durchlaufen bis zum offenen PR.
- Niemals bestehende Tests abschwächen, `test.fails` ergänzen oder Assertions löschen, um grün zu werden.
- Niemals `frontend/bun.lock`, `frontend/package.json`, `go.mod` oder `go.sum` ändern.
- Niemals `.waypoint.json` von Hand editieren.
- Niemals Secrets, Tokens oder `.env`-Dateien lesen oder schreiben.

## Stil & Qualität
- UI-Strings, Code-Kommentare und Commit-Subjects auf Englisch; Plan-Docs und PR-Beschreibungen dürfen Deutsch sein.
- Jede Logik-Änderung braucht einen echten Test: im Frontend im `__tests__/`-Ordner neben dem Code (`src/x/foo.ts` → `src/x/__tests__/foo.test.ts`), in Go als `*_test.go` im Paket selbst (`go test` überspringt Ordner mit `_`).
- Unbeaufsichtigte Läufe committen nur mit `VERDICT: PASS` des Reviewers (`.claude/agents/reviewer.md`); Review-Findings werden nie durch Test-Abschwächung „gelöst“.
- UI- und Design-Änderungen (Layout, Optik, Drag & Drop, Dock, Fenster) gehen nur als PR raus und werden erst nach meinem manuellen Test gemergt. Grüne Tests und ein Reviewer-PASS gelten dafür nicht als Nachweis; der PR-Body nennt konkrete Klickschritte unter „Manual Check“.
- Kleinste saubere Lösung: Keine ungefragten Refactorings oder Umbenennungen außerhalb des Tasks.
- Beschreibungen bleiben kurz: PR-Body höchstens 12 Zeilen und 150 Wörter (Template in `prompts/runner.md`, der Night-Runner prüft das), Doku und Kommentare nur so lang wie nötig, keine Wiederholung des Codes.

## Doku
- Wer einen Ordner oder ein Modul anlegt, verschiebt oder entfernt, ändert `docs/02-architecture.md` im selben PR.
- Ändern sich Befehle oder CI, passen `README.md` und `docs/04-testing.md` mit an.

## Bekannte Fallen
- `task lint` prüft Go (golangci-lint) und Frontend (prettier, oxlint mit `curly`), `task fmt` formatiert beides. Dazu `bun run --cwd frontend typecheck`. `bun run --cwd frontend lint:css` (stylelint) läuft in CI.
- Immer Klammern: `if (x) {\n  return;\n}`, nie `if (x) return;`.
- `frontend/dist` wird per `//go:embed` in Go eingebunden. Ohne vorhandenen Build schlägt `go test ./...` fehl.
