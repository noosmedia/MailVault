import { useEffect, useState } from 'react'
import type { MailClientInfo } from '@shared/types'
import { call } from '../api'
import { confirmDialog, guard } from './Dialog'
import { Icon } from './Icon'

// Verwaltung → Mailprogramme: installs the MailVault plugin into a mail program.
// Without the plugin the mail program knows nothing about MailVault.
export function MailClientsSettings(): React.JSX.Element {
  const [clients, setClients] = useState<MailClientInfo[] | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void call<MailClientInfo[]>('clients:list').then(setClients)
  }, [])
  const act = (fn: () => Promise<MailClientInfo[]>): void => {
    setBusy(true)
    void guard(async () => setClients(await fn())).finally(() => setBusy(false))
  }

  return (
    <>
      <div className="section">Mailprogramme</div>
      <div className="intro">
        <Icon name="mail" size={40} className="bigIcon" />
        <div className="grow col">
          <span>Installieren Sie das MailVault-Plugin in Ihr Mailprogramm. Dort sehen Sie dann die Ordner und E-Mails Ihres Archivs, können suchen, lesen, antworten und E-Mails an den ursprünglichen Ort oder in einen Ordner Ihrer Wahl zurücklegen. Im Mailprogramm stellen Sie auch ein, ab welchem Alter E-Mails automatisch archiviert werden. MailVault muss dafür nicht geöffnet sein.</span>
          {!clients && <span className="muted">Lade…</span>}
          {clients?.map((c) => (
            <div key={c.id} className="row">
              <b style={{ minWidth: 90 }}>{c.name}</b>
              <span className="grow muted small" data-tip={c.pluginDir}>
                {c.pluginInstalled ? `Plugin installiert (Version ${c.pluginVersion})` : 'Plugin nicht installiert'}
              </span>
              {c.pluginInstalled && !c.upToDate && (
                <button className="btn" disabled={busy} onClick={() => act(() => call('clients:install', c.id))}>Aktualisieren</button>
              )}
              {c.pluginInstalled ? (
                <button className="btn" disabled={busy} onClick={() => void (async () => {
                  if (await confirmDialog(`Das MailVault-Plugin aus ${c.name} entfernen? ${c.name} zeigt das Archiv danach nicht mehr an und archiviert nicht mehr automatisch. Die archivierten E-Mails bleiben erhalten.`, 'Mailprogramme', 'Entfernen')) act(() => call('clients:uninstall', c.id))
                })()}>Plugin entfernen</button>
              ) : (
                <button className="btn primary" disabled={busy} onClick={() => act(() => call('clients:install', c.id))}>Plugin installieren</button>
              )}
            </div>
          ))}
          <span className="small muted">Ist das Mailprogramm gerade geöffnet, erscheint das Archiv dort nach wenigen Sekunden von selbst.</span>
        </div>
      </div>
    </>
  )
}
