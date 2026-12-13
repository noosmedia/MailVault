# Schnittstelle für Mailprogramme (Version 1)

MailVault bietet Mailprogrammen (zuerst Sendma) eine lokale Schnittstelle an: im Archiv suchen, archivierte E-Mails lesen, zurücklegen und „Jetzt archivieren“.

## Verbinden

In MailVault unter **Verwaltung → Mailprogramme → Verbinden**. MailVault startet dann die Schnittstelle und legt im Einstellungsordner des Mailprogramms die Datei `mailvault.json` ab (Rechte 0600):

| Feld | Bedeutung |
|---|---|
| `url` | z. B. `http://127.0.0.1:7797/api/v1` (Anschluss 7797, bei Belegung der nächste freie bis 7806) |
| `token` | Zugangsschlüssel, bei jeder Anfrage als `Authorization: Bearer <token>` |
| `launcher` | Pfad zum MailVault-Programm (zum Starten, wenn MailVault nicht läuft) |
| `apiVersion`, `version`, `dataDir`, `updatedAt` | Angaben zu MailVault |

Sendma: `~/.config/sendma/mailvault.json` (bzw. `$SENDMA_CONFIG/mailvault.json`).

Beim Programmstart schreibt MailVault die Datei neu (Anschluss oder Programmpfad können sich geändert haben). **Trennen** löscht die Datei und erneuert den Schlüssel; **Zugangsschlüssel erneuern** schreibt den neuen Schlüssel in die Datei.

## Sicherheit

- Nur auf `127.0.0.1`, nur mit Schlüssel (Vergleich in konstanter Zeit).
- Der `Host`-Kopf muss `127.0.0.1:<port>` oder `localhost:<port>` sein (Schutz vor DNS-Rebinding).
- Anfragen mit `Origin`-Kopf werden abgewiesen: Webseiten im Browser können die Schnittstelle nicht nutzen. Das Mailprogramm ruft sie aus seinem eigenen Server-Teil auf.
- Das Archiv-Kennwort läuft nie über die Schnittstelle. Ist MailVault gesperrt, gehen nur `status` und `show`; das Mailprogramm zeigt dann einen Hinweis und kann das MailVault-Fenster nach vorn holen.

## Antworten und Fehler

JSON in UTF-8. Fehler: `{ "error": "<code>", "message": "<deutscher Text für die Anzeige>" }`

| Status | `error` | Bedeutung |
|---|---|---|
| 400 | `bad_request` | Anfrage ungültig |
| 401 | `unauthorized` | Schlüssel fehlt oder falsch → neu verbinden |
| 403 | `forbidden` | falscher Host oder Aufruf aus dem Browser |
| 404 | `not_found` | Adresse, Nachricht oder Anhang unbekannt |
| 409 | `busy` | MailVault archiviert gerade (nur bei `archive`); `Retry-After: 10` |
| 413 | `too_large` | Anfrage größer als 200 MB |
| 423 | `locked` | MailVault ist gesperrt |

## Aufrufe

| Aufruf | Antwort |
|---|---|
| `GET /status` | `{ app, apiVersion, version, locked, busy }` – geht auch im gesperrten Zustand |
| `POST /show` | holt das MailVault-Fenster nach vorn (z. B. zum Entsperren) |
| `GET /folders` | Ordnerbaum `{ id, parentId, name, count, children[] }` |
| `GET /messages?folder=<id>&sub=1&sort=date\|from\|subject&desc=1&offset=0&limit=50` | `{ total, items[] }` (höchstens 500 je Abruf) |
| `POST /search` | Rumpf: `{ text, from, to, folderId, includeSubfolders, inSubject, inAddresses, inBody, inAttachmentNames, inAttachmentContents, withAttachments, withoutAttachments, date, archivedDate, sort, desc, offset, limit }` – alles freiwillig; `date`: `{kind:"lastDays",days}` oder `{kind:"between",from,to}` (ms) |
| `GET /messages/<id>` | Nachricht mit bereinigtem `html`, `text`, `attachments[]`, `headers` und `origins[]` (`{ account, mailbox, present }` = Fundorte auf dem Server, vorhandene zuerst) |
| `GET /messages/<id>/raw` | Rohmail (`message/rfc822`) – zum Zurücklegen per IMAP-APPEND oder zum Weiterleiten |
| `GET /messages/<id>/attachments/<index>` | Anhang als Datei |
| `POST /archive` | „Jetzt archivieren“, siehe unten |

### `POST /archive`

```json
{
  "raw": "<Rohmail als Base64>",
  "folder": ["ich@imap.example.org", "INBOX"],
  "origin": { "account": "ich@imap.example.org", "mailbox": "INBOX", "uidvalidity": 123, "uid": 456 },
  "serverSize": 52311,
  "date": 1700000000000
}
```

- `folder`: Ordnerpfad unterhalb von „Sendma“ im Archiv.
- `origin.account` = Benutzername@IMAP-Server (wird in Kleinbuchstaben gespeichert). So passt es zu den IMAP-Profilen von MailVault, und dieselbe Mail wird nicht doppelt archiviert.
- Antwort: `{ id, created }`. `created: false` heißt: Die Mail lag schon im Archiv (gleicher Fundort oder gleicher Inhalt); MailVault hat nur den Fundort ergänzt.

## Zurücklegen

Das Mailprogramm holt `raw` und legt die Mail selbst per IMAP-APPEND ab – entweder am ursprünglichen Ort (`origins[0]`) oder in einem Ordner, den der Benutzer wählt.
