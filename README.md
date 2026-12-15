<img src="build/icon.png" width="72" height="72" alt="">

# MailVault

Portables E-Mail-Archiv für **Windows, Linux und macOS**, nur für den privaten Gebrauch gedacht.

![MailVault im Rundgang: Startseite, Archiv mit Ordnern, HTML-Mail, Suche mit markierten Treffern, Archivieren, Verwaltung und helles Design](docs/bilder/mailvault-rundgang.gif)

## Bilder

Alle Bilder zeigen erfundene Beispieldaten.

| | |
|---|---|
| ![Startseite, dunkel](docs/bilder/startseite-dunkel.png)<br>Startseite – dunkel | ![Startseite, hell](docs/bilder/startseite-hell.png)<br>Startseite – hell, Akzentfarbe Lila, Hintergrund Polarlicht |
| ![Archiv mit Ordnerbaum und geöffneter E-Mail](docs/bilder/archiv-lesen.png)<br>Archiv: Ordnerbaum, Liste und E-Mail mit Anhang | ![HTML-Newsletter im Archiv](docs/bilder/html-mail.png)<br>HTML-E-Mail in der Leseansicht |
| ![Detailsuche](docs/bilder/suche.png)<br>Detailsuche | ![Suchtreffer mit Markierung](docs/bilder/suchtreffer.png)<br>Suchtreffer in Liste, E-Mail und Anhangname markiert |
| ![E-Mails archivieren](docs/bilder/archivieren.png)<br>Archivieren: Konten, Mailprogramme, Dateien und Profile | ![E-Mails exportieren](docs/bilder/exportieren.png)<br>Export nach IMAP, Thunderbird, EML und MBOX |
| ![Verwaltung](docs/bilder/verwaltung.png)<br>Verwaltung: Design, Akzentfarbe, Hintergrund, Suchindex | ![Archiv im hellen Design](docs/bilder/archiv-hell.png)<br>Archiv – hell |

## Herunterladen

Die fertigen Programmdateien liegen bei den [Releases](https://github.com/noosmedia/MailVault/releases/latest). Eine Installation ist nicht nötig, siehe [Portable Nutzung](#portable-nutzung).

Technik: Electron 45 · React 19 · TypeScript · SQLite mit FTS5 (in Electron eingebaut, keine nativen Module) · AES-256-GCM.

## Funktionen

| Bereich | Umfang |
|---|---|
| Archivieren | IMAP/POP3 (automatische Servererkennung über die E-Mail-Adresse, Vorlagen für Gmail, Exchange/Microsoft 365, MDaemon, Kerio, IceWarp, GMX, WEB.DE, T-Online …), Thunderbird und SeaMonkey (Profil-Erkennung, mbox + maildir), Windows Live Mail, Outlook-PST, EML/MSG-Ordner, MBOX |
| Profile | Assistent (Einstellungen → Ordner/Filter → Name), Ordnerauswahl, Sonderordner ausschließen, „auch ungelesene", „nur älter als", IMAP: archivierte Mails auf dem Server löschen, wenn älter als N Tage (bei jedem Lauf; nur mit inhaltsgleicher Kopie im Archiv, markierte Mails bleiben), POP3: nach dem Archivieren löschen (nur Archiviertes, erst nach dem Speichern); Starten, Duplizieren, Umbenennen, Löschen, Desktop-Verknüpfung (`--run-profile=ID`) |
| Automatisierung | „Alle Postfächer aktualisieren" (IMAP, POP3, Thunderbird, SeaMonkey, Windows Live Mail; einmalige Datei-Importe ausgenommen), Warteschlange, Zeitplan je Profil (schon im Einrichtungsassistenten wählbar) und gemeinsamer Zeitplan für alle Postfächer: alle N Minuten/Stunden/Tage oder zu festen Uhrzeiten an gewählten Wochentagen; verpasste Termine werden beim nächsten Start nachgeholt, optional Weiterlaufen im Infobereich |
| Archiv | Ordnerbaum, Neuer Ordner, Umbenennen (F2), Verschieben, Löschen (Entf), Drag & Drop von Mails auf Ordner, Deduplizierung (SHA-256), Komprimierung, Verschlüsselung |
| Ansicht | Liste sortierbar nach Datum, Von/An, Betreff; HTML-Mails in einer Sandbox, externe Bilder blockiert bis zum Klick; Anhänge öffnen/speichern; Speichern unter (.eml), Drucken, Suchen in E-Mail, Kopfzeilen, Quelltext, Löschen, im Standardprogramm öffnen, an IMAP-Postfach senden |
| Darstellung | Hell, Dunkel oder wie das Betriebssystem; frei wählbare Akzentfarbe; Startseiten-Hintergrund: Standard, vier animierte Varianten in der Akzentfarbe (Farbverlauf, Wellen, Netzwerk, Polarlicht) oder ein eigenes Bild; Archivspalte per Ziehen verbreiterbar. Gespeichert in `MailVaultData/ui.json` |
| Suche | Suchbegriffe werden in Trefferliste und E-Mail farbig markiert; Schnellsuche, Detailsuche (Betreff, Absender/Empfänger, Inhalt, Anhangnamen, Anhanginhalte, Ordner, Von, An/Cc/Bcc, Datum, Archivierungsdatum, mit/ohne Anhang, Größe, Wichtigkeit), Wildcards `Auto*`, Phrasen, gespeicherte Suchordner |
| Export | IMAP (Gmail, Exchange …), Thunderbird/SeaMonkey („Lokale Ordner"), EML-Verzeichnis, MBOX; als Profil oder direkt per Rechtsklick auf einen Ordner |
| Verwaltung | Datenverzeichnis, Anhang-Indexierung (txt/csv, PDF, Office 97–2003, Office 2007+, OpenDocument, eigene Endungen), Index neu aufbauen, Speicher freigeben, Datenintegrität prüfen |
| Mailprogramme | Verwaltung → Mailprogramme: „Add-in-Datei speichern …“ für Sendma. Die Datei fügen Sie in Sendma selbst hinzu (Einstellungen → Plugins) und entfernen sie dort auch wieder. Mit dem Add-in zeigt Sendma die Archivordner, sucht, liest, antwortet, leitet weiter und legt E-Mails zurück (an den ursprünglichen Ort oder in einen gewählten Ordner). Archiviert wird nur in MailVault. MailVault muss dafür nicht laufen; bei Kennwortschutz fragt Sendma einmal nach dem Kennwort. Siehe [docs/sendma-plugin.md](docs/sendma-plugin.md) |
| Sicherheit | Kennwortschutz (scrypt + AES-256-GCM), Datensicherung auf HDD/USB und Wiederherstellung; die Oberfläche darf nur die vorgesehenen Programmfunktionen aufrufen (feste Kanalliste) |
| Ergebnisse | Protokoll jedes Laufs, Filter nach Zeitraum, Profil und Ergebnis, Aufbewahrungsdauer |

## Portable Nutzung

Alle Daten liegen im Ordner **`MailVaultData` neben der Programmdatei** (`archive.db` + `vault.key`). Zum Umziehen kopiert man beides zusammen, z. B. auf einen USB-Stick.

| System | Datei | Start |
|---|---|---|
| Windows | `MailVault-<v>-win-portable.exe` | Doppelklick. Der erste Start dauert 10–20 s, weil die Datei sich entpackt. |
| Windows | `MailVault-<v>-win-x64.zip` | Entpacken, `MailVault.exe` starten (startet sofort) |
| Linux | `MailVault-<v>-linux-x86_64.AppImage` | `chmod +x` und starten |
| Linux | `MailVault-<v>-linux-x64.tar.gz` | Entpacken, `./mailvault` starten. Falls der Chromium-Sandbox-Fehler erscheint: `./mailvault --no-sandbox` |
| macOS | `MailVault-<v>-mac-arm64.dmg` / `-x64.dmg` | Öffnen und MailVault in einen Ordner ziehen (arm64 = Apple-Chip M1 und neuer, x64 = Intel). Die App ist nicht signiert, daher beim ersten Start Rechtsklick → Öffnen. Meldet macOS „beschädigt“, im Terminal einmal `xattr -cr MailVault.app` ausführen. |
| macOS | `MailVault-<v>-mac-arm64.zip` / `-x64.zip` | Entpacken. Die App ist nicht signiert, daher beim ersten Start Rechtsklick → Öffnen (oder `xattr -cr MailVault.app`). |

Ein anderes Datenverzeichnis lässt sich über die Umgebungsvariable `MAILVAULT_DATA` setzen.

Unter Linux legt MailVault beim Start einen Anwendungseintrag an (`~/.local/share/applications/de.noos.mailvault.desktop` plus Icon unter `~/.local/share/icons`), der auf die aktuelle Programmdatei zeigt. Zeigt der Eintrag bereits auf ein anderes, noch vorhandenes MailVault in einem anderen Ordner (also mit anderem Archiv) oder läuft die App mit `MAILVAULT_DATA`, bleibt er unverändert; so leitet ein Probestart einer zweiten Kopie das Startmenü nicht auf ein leeres Archiv um. Eine neue Version im selben Ordner übernimmt den Eintrag. Erst damit zeigen GNOME und KDE das Icon in der Taskleiste. Beim Verschieben der App wird der Eintrag beim nächsten Start aktualisiert.

Zeitpläne laufen nur, solange MailVault geöffnet ist. Unter *Verwaltung → Automatisierung* (oder im Zeitplan-Dialog) lässt sich einstellen, dass MailVault beim Schließen des Fensters im Infobereich weiterläuft. Beenden dann über das Symbol im Infobereich.

## Bestehendes Archiv übernehmen

1. Im bisherigen Programm alle E-Mails als EML-Dateien in ein Verzeichnis exportieren.
2. MailVault: *E-Mails archivieren → EML- und MSG-Dateien → exportierten Ordner wählen*. Die Ordnerstruktur bleibt erhalten.

## Entwicklung

```bash
npm install
```

```bash
npm run dev
```

```bash
npm test
```

```bash
npm run dist:win
```

`dist:linux` und `dist:mac` bauen die anderen Plattformen. macOS-Pakete lassen sich nur auf einem Mac bauen. Der Workflow [.github/workflows/build.yml](.github/workflows/build.yml) baut alle drei Plattformen auf GitHub (manuell oder bei einem `v*`-Tag).

Aufbau:

```
src/main/        Electron-Hauptprozess
  store.ts       SQLite-Schema, Ordner, Nachrichten, FTS5-Suche, Profile, Ergebnisse
  crypto.ts      Schlüsselverwaltung, Kennwortschutz, Blob-Verschlüsselung
  jobs.ts        Archivierungs-/Export-Läufe mit Fortschritt und Abbruch
  queue.ts       Warteschlange, „alle aktualisieren", Zeitplan-Takt
  sources/       IMAP, POP3, Thunderbird/SeaMonkey, mbox, EML/MSG, PST
  exporters.ts   EML-, MBOX-, Thunderbird- und IMAP-Export
  viewer.ts      E-Mail-Anzeige, HTML-Entschärfung, Druck
src/renderer/    React-Oberfläche
test/            Backend-Tests (node:test)
```

## Bekannte Grenzen

* Kein direkter Outlook-Zugriff (MAPI) und kein Export nach PST/MSG. Lesen von PST und MSG funktioniert.
* Microsoft 365 / Exchange Online benötigt ein OAuth2-Zugriffstoken. Eine eigene Anmeldung bei Microsoft ist nicht eingebaut.
* Bei aktivem Kennwortschutz sind die Nachrichteninhalte (Text und Anhänge) verschlüsselt, Metadaten (Betreff, Absender, Empfänger, Datum, Anhangnamen) und die Wörter im Suchindex dagegen nicht. Ohne Kennwort liegt der Schlüssel offen in `vault.key` neben dem Archiv. Für vollständigen Schutz das Laufwerk bzw. den USB-Stick verschlüsseln (z. B. VeraCrypt, LUKS, BitLocker).
* Die Oberfläche gibt es nur auf Deutsch.

## Lizenz

MIT, siehe [LICENSE](LICENSE).
