# Ideen

Vorschläge aus dem Feature-Scout (Bedienung und UX, 2026-12-21), die nicht umgesetzt wurden.

## Abgelehnt

- **Autosave** (Wunsch aus der Helix-Community): widerspricht dem Ziel „explizit speichern“ in `docs/00-vision.md`.

## Offen (nicht ausgewählt)

- **Suche in den Einstellungen:** rund 30 Optionen in 7 Bereichen, kein Filterfeld (`SettingsPage.tsx`).
- **Mehrfachauswahl im Dateibaum:** `selected()` kennt nur eine Zeile (`Tree.tsx`), mehrere Dateien gehen nur einzeln.
- **Reihenfolge in der Befehlspalette:** „spilt“ zeigt „Agent: undo its edits“ vor „Split pane right“.
- **Undo über Neustart:** wie Vims `undofile`; heute nur im Speicher für die letzten geschlossenen Puffer (`editors.ts`).
- **Bug:** Die Startseite bleibt über getipptem Text stehen, solange der leere Puffer eine Zeile hat und der Cursor auf Spalte 1 steht (`workbenchParts.tsx`, `WhenBlank`).
