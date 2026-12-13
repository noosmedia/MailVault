import { useState } from 'react'
import { call } from '../api'
import { alertDialog, guard } from './Dialog'
import { Icon } from './Icon'

// Verwaltung → Mailprogramme: saves the add-in file for Sendma. MailVault installs nothing itself;
// the user adds the file in Sendma and can remove it there again.
export function MailClientsSettings(): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const save = (): void => {
    setBusy(true)
    void guard(async () => {
      const file = await call<string | null>('clients:saveAddin')
      if (file) await alertDialog(`Die Add-in-Datei wurde gespeichert:\n${file}\n\nIn Sendma unter Einstellungen → Plugins mit „Plugin hinzufügen …“ auswählen.`, 'Mailprogramme')
    }).finally(() => setBusy(false))
  }

  return (
    <>
      <div className="section">Mailprogramme</div>
      <div className="intro">
        <Icon name="mail" size={40} className="bigIcon" />
        <div className="grow col">
          <span>Mit dem Add-in für Sendma sehen Sie Ihr Archiv auch in Sendma: Ordner, Suche, Lesen, Antworten und Weiterleiten. Versehentlich gelöschte E-Mails legen Sie dort an den ursprünglichen Ort oder in einen Ordner Ihrer Wahl zurück. Archiviert wird weiterhin nur hier in MailVault. MailVault muss dafür nicht geöffnet sein.</span>
          <span className="small muted">Sie fügen die Datei selbst in Sendma hinzu (Einstellungen → Plugins) und können das Add-in dort jederzeit wieder entfernen. Ist das Archiv mit einem Kennwort geschützt, fragt Sendma einmal danach.</span>
          <div className="row">
            <button className="btn primary" disabled={busy} onClick={save}>Add-in-Datei speichern …</button>
          </div>
        </div>
      </div>
    </>
  )
}
