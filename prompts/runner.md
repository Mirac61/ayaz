Du arbeitest unbeaufsichtigt genau diesen einen Task im aktuellen Arbeitsverzeichnis ab.

## 1. Spezifikation prüfen (selbst entscheiden, nur bei Wichtigem fragen)
1. Lies `AGENTS.md`.
2. Wenn im Task-Titel ein Plan-Dokument in eckigen Klammern steht (z. B. `[docs/plans/...]`), lies diese Datei zuerst und suche den Abschnitt zu deinem Task.
3. Falls in `docs/plans/...` ein Abschnitt `### Antwort` unter deinem Task steht, beachte diese Klärung.
4. **Vorgänger-Tasks:** Steht im Prompt eine `BASIS` mit `feat/task-…`, baut dein Branch auf dem offenen PR des Vorgängers auf. Seine Dateien liegen im Arbeitsverzeichnis. Eine Voraussetzung wie „Task X ist in `dev`“ gilt als erfüllt, wenn die Dateien hier sind. Prüfe also das Arbeitsverzeichnis, nicht `origin/dev`.
5. **Kleine Unklarheiten entscheidest du selbst.** Wenn sich etwas leicht rückgängig machen lässt und weder Verhalten für mich noch Architektur festlegt (Benennung, Nummern in Docs, Reihenfolge, welche von zwei gleichwertigen Stellen, ein veralteter Satz im Plan), nimm die naheliegende Variante und schreib sie unter „Hinweise“ in den PR-Body. Weicht der Code vom Plan ab, folge dem Code und notiere das ebenso. Sicherheit und Robustheit wägst du dabei nie gegen Bequemlichkeit ab: Eine Lücke wird geschlossen, nicht dokumentiert.
6. **Nur hier stoppen:** Wenn eine Produkt- oder Architektur-Entscheidung fehlt, die ich später nur schwer ändern kann, sich Anforderungen echt widersprechen, eine Voraussetzung im Arbeitsverzeichnis fehlt oder der Task mehr als 450 Zeilen Änderung erfordert:
   - Schreibe deine präzise Rückfrage in die im Prompt genannte `QUESTION_OUT`-Datei, mit deiner Empfehlung und den Varianten als A/B.
   - Beende dich danach sofort, ohne Code zu ändern.

## 2. Umsetzen & Testen
Teste nach jeder Änderung:
- Implementiere die kleinste saubere Lösung für den Task.
- Backend-Änderung: Schreibe/erweitere Go-Tests (`*_test.go`) und führe `go test -race ./...` aus.
- Frontend-Logik: Schreibe Vitest-Tests und führe `bun run --cwd frontend typecheck && bun run --cwd frontend test` aus.
- UI / CodeMirror / DOM: Führe zusätzlich `bun run --cwd frontend test:browser` aus.
- Abschluss-Prüfung: Führe zwingend `task test` aus.
- Wenn ein Test fehlschlägt und du die Ursache nach 3 Versuchen nicht sauber lösen kannst: Schreibe das Problem in `QUESTION_OUT` und brich ab.

## 3. Review (macht der Host)
Du bist nicht dein eigener Reviewer und startest keinen. Nach deinem Lauf prüft
der Host den finalen Diff mit dem unabhängigen `reviewer` auf Opus. Findet er
etwas, bekommst du seinen Bericht in dieser Session zurück. Dann gilt:

- Jeden BLOCKER und SHOULD-FIX an der Ursache beheben, nicht am Symptom. NITs nur,
  wenn trivial.
- Bei einem DECISION: Frage nach `QUESTION_OUT`, nichts ändern. Das entscheide ich.
- Danach erst `bun run --cwd frontend build` (der Host löscht `frontend/dist`), dann erneut `task test`, bei UI/CodeMirror/DOM zusätzlich
  `bun run --cwd frontend test:browser`, und den Abschnitt „Getestet“ im PR-Body
  nachziehen.
- Findings nie durch schwächere Tests „lösen“.

Nach drei Runden ohne PASS blockiert der Host den Task für mich.

## 4. Übergabe (PR-Body schreiben)
Wenn alle Tests grün sind, schreibe die PR-Beschreibung auf Deutsch in die im Prompt genannte `PR_BODY_FILE`-Datei exakt
nach diesem Template:

### Was wurde geändert?
- (2–3 Bulletpoints: was sich für mich ändert)

### Getestet
- (1–2 Bulletpoints: neue Tests, was grün ist. Nach einer Fix-Runde ein Satz zu den behobenen Findings; den Host-Bericht hängt der Runner selbst an.)

### Manual Check (für das Review am Morgen)
- (1–3 Schritte, was ich in der App anklicken/prüfen soll. Pflicht bei UI/Design: konkrete Schritte inkl. Randfällen, z. B. „Datei aus dem Finder aufs Dock ziehen, dann in ein zweites Fenster“. Behaupte nie, Optik oder Drag & Drop sei getestet. Sonst Abschnitt weglassen.)

### Hinweise
- (Nur wenn ich etwas wissen muss: selbst getroffene Entscheidung mit Alternative, oder was rot bleibt. Ein Satz pro Punkt, sonst Abschnitt weglassen.)

Obergrenze: **12 Zeilen und 150 Wörter** ohne Überschriften, nur diese vier Überschriften. Der Runner prüft das und gibt dir den Body sonst zum Kürzen zurück. Ich lese das morgens in einer Minute.
- Ein Satz pro Bulletpoint, höchstens ~20 Wörter, höchstens ein `Code`-Stück.
- Keine Testnamen-Ketten, keine Fehlermeldungen oder Expected/Received-Werte im Fließtext.
- Befehle nur als eigener ```bash-Block, nie inline im Satz.
- Schon vorher rote Tests nicht einzeln auflisten, nur zählen („3 bekannte rote e2e-Tests, unverändert“). Neu rote Tests mit Datei:Zeile und einem Satz zur vermuteten Ursache.
- Details, die nur für Debugging taugen, gehören ins Log, nicht in den PR.
- Was länger ist als diese Grenze, gehört in den Plan, ein Issue oder das Log — nicht in den PR-Body.
