# Contributing to TD-27 Editor

English and German are welcome. You can help with testing, translations, documentation or code, even without a TD-27.

1. **Find a task.** Search GitHub Issues and comment on a matching issue. To volunteer or ask for a first task, choose **Issues → New issue → Join the project / Mitmachen**. For a bug, choose **Report a bug / Fehler melden**.
2. **Make a change.** Fork the repository, clone your fork and create a branch. Keep each pull request focused. Include English and German wording for new controls.
3. **Check your work.** For code changes, use Windows x64, the .NET 10 SDK and Node.js. Run both commands from the folder containing `TD27.csproj`.

   ```sh
   dotnet build TD27.csproj
   node tests/protocol.cjs
   ```

4. **Open a pull request.** Push your branch to your fork and open a pull request against the original repository. Link the issue, summarize the change and report tests run or skipped.

**MIDI write protection** must stay on by default and after a disconnect. Only allow parameter writes after the editor verifies the TD-27 and the user explicitly enables writing. For MIDI changes, test that a locked connection blocks writes.

**Hardware tests are optional.** Start with reads. Before a write test, make an SD backup including user samples and use a spare kit slot for kit edits. Record the firmware, steps, reads or writes and results, or state that no hardware test was run.

**Issues and pull requests are public.** Coordinate on GitHub. Omit contact details, private paths, backups and samples. Check screenshots and logs before sharing.

---

## Am TD-27 Editor mitarbeiten

Du kannst auf Deutsch oder Englisch mitmachen, auch ohne TD-27. Tests, Übersetzungen, Dokumentation und Code sind willkommen.

1. **Aufgabe finden.** Suche in GitHub Issues nach deinem Thema und kommentiere ein passendes Issue. Unter **Issues → New issue → Join the project / Mitmachen** kannst du Hilfe anbieten oder nach einer ersten Aufgabe fragen. Für Fehler wähle **Report a bug / Fehler melden**.
2. **Änderung umsetzen.** Erstelle einen Fork, klone ihn und lege einen Branch an. Bearbeite pro Pull Request ein Thema. Ergänze neue Bedienelemente auf Englisch und Deutsch.
3. **Prüfen.** Für Codeänderungen benötigst du Windows x64, das .NET 10 SDK und Node.js. Führe die beiden Befehle oben im Ordner mit `TD27.csproj` aus.
4. **Pull Request öffnen.** Pushe den Branch in deinen Fork und öffne einen Pull Request im ursprünglichen Repository. Verlinke das Issue, beschreibe die Änderung und nenne durchgeführte und ausgelassene Tests.

**Der MIDI-Schreibschutz** muss beim Start und nach einer Trennung aktiv sein. Erst wenn der Editor das TD-27 erkannt und der Nutzer das Schreiben ausdrücklich freigegeben hat, darf der Editor Parameter schreiben. Prüfe bei MIDI-Änderungen, ob der Schreibschutz Schreibzugriffe blockiert.

**Hardwaretests sind freiwillig.** Beginne mit dem Auslesen. Sichere vor einem Schreibtest das Modul inklusive User-Samples auf SD-Karte. Verwende für Kit-Änderungen einen entbehrlichen Speicherplatz. Nenne Firmware, Schritte, Lese- oder Schreibzugriffe und Ergebnis oder vermerke, dass kein Hardwaretest stattfand.

**Issues und Pull Requests sind öffentlich.** Nutze GitHub für Absprachen. Lass Kontaktdaten, private Pfade, Backups und Samples weg. Prüfe Screenshots und Protokolle vor dem Teilen.
