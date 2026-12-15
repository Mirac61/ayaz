---
description: Waypoint-Task umsetzen, unabhängig reviewen, Findings fixen, PR gegen dev nur bei grünen Tests
argument-hint: "[task-id]"
---

Arbeite einen Task aus der Queue ab — mit verpflichtendem Review vor dem Commit.
Du bist der Umsetzer, der `reviewer` ist die Gegenprüfung.

1. **Task wählen.** Ohne `$ARGUMENTS`: `waypoint -p --json`, ältestes `TODO`.
   Mit ID: genau diesen Task. Gibt es keinen, sag das und stoppe.
2. **Spezifikation lesen.** `AGENTS.md`, den Plan aus `[…]` im Task-Titel und dort
   den Abschnitt zu diesem Task. `waypoint task start <id>`.
3. **Nur bei echten Entscheidungen fragen.** Frag mich höchstens 3 Dinge, wenn
   eine Produkt-/UX-/Architekturentscheidung fehlt, Anforderungen sich
   widersprechen, eine Voraussetzung fehlt oder der Task > 450 Zeilen braucht.
   Alles andere entscheidest du selbst und notierst es unter „Entscheidungen“.
   Sicherheit und Robustheit werden nie stillschweigend aufgeweicht.
4. **Umsetzen.** Kleinste saubere Lösung. Tests neben dem Code: Frontend in `__tests__/`, Go als `*_test.go` im Paket. Danach
   `task test`; bei UI/CodeMirror/DOM zusätzlich
   `bun run --cwd frontend test:browser`.
   **Test-Gate:** Jede neue Logik (Verzweigung, Schleife, Parser, Zustand,
   Sicherheit) hat mindestens einen Test, der ohne die Änderung fehlschlägt.
   Sind Tests rot oder fehlt so ein Test, gibt es keinen Commit und keinen PR.
   Tests nie abschwächen, überspringen oder löschen, um grün zu werden.
5. **Review.** Erzeuge `git status --short`, `git diff HEAD` (nicht `git diff`,
   das lässt bereits Gestagtes aus) und für jede neue Datei
   `git diff --no-index /dev/null <datei>`. Starte den `reviewer` über das
   Agent-Tool mit Task, Akzeptanzkriterien, Plan-Auszug, Diff und der
   Testausgabe; er prüft auch, ob neue Logik getestet ist. Schreibe seinen
   Bericht unverändert nach `.reviews/task-<id>.md`.
6. **Findings abarbeiten.** BLOCKER und SHOULD-FIX, die klar richtig und im Scope
   sind, behebst du. NITs nur wenn trivial. Tests danach erneut. Jede Änderung
   macht das Urteil aus Schritt 5 ungültig, auch ein NIT-Fix. Bei DECISION:
   stelle mir die Frage mit A/B und stoppe — rate nicht.
7. **Zweite Runde.** Höchstens zwei Review-Runden. Nach jedem Fix sammelst du den
   Diff neu (`git status --short`, `git diff HEAD`, neue Dateien separat), startest
   `reviewer` erneut und ersetzt den Bericht in `.reviews/task-<id>.md`. Für den
   Commit muss das letzte Review genau den finalen Stand abdecken. Wäre dafür eine
   dritte Runde nötig oder kommt kein Urteil: `waypoint task block <id>`, Bericht
   zeigen, keinen Commit.
8. **Commit, Push, PR.** Nur wenn das Test-Gate erfüllt ist und das letzte
   Review PASS sagt. Conventional Commit auf `feat/task-<id>` (von
   `origin/dev`), nie direkt auf `dev` oder `main`. Ist der Worktree schon auf
   `feat/task-<id>` ausgecheckt, bleib dort. Dann ausschließlich
   `git push -u origin feat/task-<id>`, ohne weitere Push-Optionen (kein `-f`,
   `--force-with-lease`, `+refspec`, `--delete`, keine anderen Branches), und
   `gh pr create` gegen `dev`, ohne vorher zu fragen; nennt der System-Prompt
   eine andere Basis (gestapelter Task), den PR gegen diese; bei UI mit
   Screenshot in der Beschreibung. Sonst nur lesende `gh`-Befehle: kein
   `gh pr merge`, `gh pr edit`, keine Labels wie `automerge`. Danach CI
   abwarten: wird sie rot, Fehler beheben (zählt als neue Änderung, also Review
   neu). Kein `DONE` setzen, das passiert nach dem Merge.

Berichte am Ende: Review-Runden, behobene Findings, deine Entscheidungen, was ich
manuell prüfen muss (bei UI konkrete Klickschritte), und was nicht geprüft wurde.
