# MailVault-Plugin für Sendma

Mit dem Plugin sehen Sie das MailVault-Archiv direkt im Mailprogramm Sendma. Das Plugin ist freiwillig: Ohne Plugin ist Sendma unverändert und braucht MailVault nicht. MailVault selbst muss nicht laufen, damit das Plugin arbeitet.

## Installieren und entfernen

- In MailVault: **Verwaltung → Mailprogramme → Sendma → „Plugin installieren“**.
- Ist Sendma gerade offen, erscheint das Archiv dort nach wenigen Sekunden von selbst (die Seite lädt einmal neu). Ein offenes Schreibfenster wird nicht unterbrochen; dann erscheint ein Hinweis „Neu laden“.
- Entfernen geht an beiden Stellen: in MailVault („Plugin entfernen“) oder in Sendma unter **Einstellungen → Plugins → „Entfernen“**. Dabei werden nur das Plugin und seine Einstellungen gelöscht, nie das Archiv.
- Startet MailVault in einer neueren Version, aktualisiert es ein installiertes Plugin selbst.

## Was das Plugin in Sendma kann

| Bereich | Beschreibung |
|---|---|
| Seitenleiste | Abschnitt „MailVault-Archiv“ mit den Archivordnern (aufklappbar, mit Anzahl), „Archiv durchsuchen“ und „Archivierung“. |
| Lesen | Liste und Lesebereich wie bei normalen Mails, mit Herkunft der Mail, Anhängen (speichern oder öffnen) und Sperre für externe Bilder. |
| Suchen | Volltextsuche im ganzen Archiv: Betreff, Absender, Empfänger, Text und indizierte Anhänge. |
| Antworten, Weiterleiten | Öffnet das Sendma-Schreibfenster; beim Weiterleiten werden die Anhänge mitgenommen. |
| Zurücklegen | Sie wählen jedes Mal selbst: an den ursprünglichen Ort (wenn bekannt) oder in ein Konto und einen Ordner Ihrer Wahl. Die Mail bleibt im Archiv. |
| Archivieren aus Sendma | Rechtsklick auf Mails: „In MailVault archivieren“ oder „In MailVault archivieren und vom Server löschen“ (mit Rückfrage). |
| Automatisch archivieren | Je Konto: archivieren ab einem Alter in Tagen, wahlweise danach vom Server löschen ab einem zweiten Alter. Läuft drei Minuten nach dem Start von Sendma und dann stündlich, oder sofort mit „Jetzt ausführen“. Papierkorb, Spam und Entwürfe bleiben außen vor. |

## Schutz vor doppelten Mails und vor Verlust

- Jede Mail wird über ihren Inhalt (Prüfsumme) und ihre Herkunft (Konto, Ordner, UID) erkannt. Liegt sie schon im Archiv, wird sie weder noch einmal heruntergeladen noch doppelt abgelegt.
- Sendma-Konten bekommen dieselbe Kontokennung wie IMAP-Profile in MailVault (`benutzer@imap-server`). Archiviert MailVault dasselbe Postfach selbst, entsteht deshalb kein zweiter Eintrag; die Mails landen im Zielordner des passenden MailVault-Profils.
- Vom Server gelöscht wird nur, was nachweislich im Archiv liegt.
- Mails, die Sie aus dem Archiv zurückgelegt haben, löscht die automatische Archivierung nicht noch einmal vom Server.

## Technik

- Sendma lädt Plugins aus `~/.config/sendma/plugins/<id>/` (`plugin.json`, `server.mjs`, `client.js`, `style.css`). Daten eines Plugins liegen in `~/.config/sendma/plugin-data/<id>/`. Weicht der Einstellungsordner ab, gilt `SENDMA_CONFIG` (MailVault beachtet das ebenfalls).
- MailVault baut das Plugin bei `npm run build` mit `tools/build-sendma-plugin.mjs` nach `out/sendma-plugin/` und kopiert es beim Installieren dorthin.
- Das Plugin öffnet das Archiv (`archive.db`, `vault.key`) direkt. Beide Programme dürfen gleichzeitig schreiben: Schreibvorgänge warten bis zu 15 Sekunden aufeinander (`busy_timeout`, `BEGIN IMMEDIATE`).
- Ist das Archiv mit Kennwort geschützt, legt MailVault den Archivschlüssel beim Installieren in `plugin-data/mailvault/config.json` ab – nur verschlüsselt mit Sendmas eigenem Schlüssel (`secret.key`), Datei nur für Ihren Benutzer lesbar. Nach einem Kennwortwechsel schreibt MailVault den neuen Schlüssel beim nächsten Start bzw. Entsperren selbst nach. Das Kennwort selbst wird nirgends gespeichert.
- Wird gerade ein Kennwortwechsel geschrieben (`vault.key.new` vorhanden), wartet das Plugin, bis er fertig ist.

## Was beim nächsten Mal zu prüfen ist

- Erscheint das Archiv nicht: In Sendma unter **Einstellungen → Plugins** steht ein Ladefehler mit Grund. In MailVault zeigt **Verwaltung → Mailprogramme**, ob das Plugin installiert und aktuell ist.
- Nach einem Wiederherstellen einer Sicherung oder einem Kennwortwechsel MailVault einmal öffnen (und ggf. entsperren); dann ist die Plugin-Konfiguration wieder aktuell.
