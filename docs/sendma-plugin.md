# Add-in für Sendma

MailVault (Archivprogramm) und Sendma (Mailprogramm) sind zwei eigenständige Programme. Wer möchte, kann das MailVault-Archiv zusätzlich in Sendma anzeigen. Dafür gibt es ein Add-in (in Sendma „Plugin“ genannt).

## Was das Add-in kann

- Ordner des Archivs in der Seitenleiste von Sendma, Liste, Lesebereich, Suche
- Antworten und Weiterleiten aus dem Archiv (mit Anhängen)
- E-Mail oder Anhang speichern
- E-Mails zurücklegen, z. B. nach versehentlichem Löschen: an den ursprünglichen Ort oder in einen Ordner nach Wahl. Im Archiv bleibt die E-Mail erhalten.

## Was das Add-in nicht kann

Archivieren, automatisches Archivieren nach Alter und Löschen auf dem Mailserver gibt es nur in MailVault. Das Add-in liest das Archiv nur und schreibt nichts hinein.

## Einrichten

1. In MailVault: Verwaltung → Mailprogramme → **Add-in-Datei speichern …**. Es entsteht eine Datei `MailVault-<Version>.sendma-plugin`.
2. In Sendma: Einstellungen → Plugins → **Plugin hinzufügen …** und die Datei auswählen. Sendma lädt danach kurz neu.
3. Links erscheint „MailVault-Archiv“. Ist das Archiv mit einem Kennwort geschützt, unter **Archiv-Zugang** einmal das MailVault-Kennwort eingeben.

Entfernen: in Sendma unter Einstellungen → Plugins → **Entfernen**. Das Archiv bleibt unverändert.

MailVault installiert nichts in Sendma und schreibt nichts in den Ordner von Sendma. Ohne Add-in ist Sendma unverändert.

## Kennwort und Schlüssel

- Die Add-in-Datei enthält die Programmteile und als Vorschlag den Ordner des Archivs. Sie enthält keinen Schlüssel und kein Kennwort.
- Bei einem kennwortgeschützten Archiv prüft das Add-in das Kennwort einmal und speichert danach nur den Archiv-Schlüssel, verschlüsselt mit dem Schlüssel von Sendma (`secret.key`, wie die Mail-Kennwörter von Sendma) in `~/.config/sendma/plugin-data/mailvault/config.json`. Das Kennwort selbst wird nicht gespeichert.
- Wird das Kennwort in MailVault geändert, passt der gespeicherte Schlüssel nicht mehr. Sendma fragt dann wieder nach dem Kennwort.
- Ohne Kennwortschutz fragt das Add-in nichts.

## MailVault muss nicht laufen

Das Add-in öffnet das Archiv (`archive.db`, `vault.key`) direkt. MailVault darf gleichzeitig geöffnet sein. Während MailVault das Kennwort ändert, meldet das Add-in kurz „ändert gerade das Kennwort“.

## Technik

- Quellen: `src/sendma-plugin/` (`server.ts`, `vault.ts`, `client.js`, `style.css`). `npm run build` baut sie mit `tools/build-sendma-plugin.mjs` nach `out/sendma-plugin/`.
- Add-in-Datei: JSON `{ format: "sendma-plugin", formatVersion: 1, id, name, version, files: { Dateiname: base64 } }`, erzeugt von `src/main/sendmaPlugin.ts`. Zusätzlich enthält sie `setup.json` mit dem Archivordner.
- Sendma legt das Plugin unter `~/.config/sendma/plugins/mailvault/` ab. Von Sendma bekommt das Plugin nur: Nachrichtenteile lesen, eine Nachricht in einen Ordner legen, Ver- und Entschlüsseln mit dem Schlüssel von Sendma.
