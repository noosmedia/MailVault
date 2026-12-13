import { useEffect, useState } from 'react'
import type { MailClientInfo } from '@shared/types'
import { call } from '../api'
import { confirmDialog, guard } from './Dialog'
import { Icon } from './Icon'

// Verwaltung → Mailprogramme: connects MailVault to a mail program.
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
  const anyConnected = !!clients?.some((c) => c.connected)

  return (
    <>
      <div className="section">Mailprogramme</div>
      <div className="intro">
        <Icon name="mail" size={40} className="bigIcon" />
        <div className="grow col">
          <span>Verbinden Sie MailVault mit Ihrem Mailprogramm. Dort können Sie dann im Archiv suchen, archivierte E-Mails lesen und sie an den ursprünglichen Ort oder in einen Ordner Ihrer Wahl zurücklegen. Die Verbindung ist nur auf diesem Computer erreichbar und durch einen eigenen Zugangsschlüssel geschützt. Ihr Archiv-Kennwort wird dabei nie weitergegeben: Ist MailVault gesperrt, geben Sie das Kennwort wie gewohnt in MailVault ein.</span>
          {!clients && <span className="muted">Lade…</span>}
          {clients?.map((c) => (
            <div key={c.id} className="row">
              <b style={{ minWidth: 90 }}>{c.name}</b>
              <span className="grow muted small" data-tip={c.connectionFile ?? undefined}>
                {!c.installed ? `${c.name} wurde auf diesem Computer nicht gefunden.` : c.connected ? (c.running ? `Verbunden (Schnittstelle aktiv, Anschluss ${c.port})` : 'Verbunden, Schnittstelle nicht gestartet') : 'Nicht verbunden'}
              </span>
              {c.connected ? (
                <button className="btn" disabled={busy} onClick={() => void (async () => {
                  if (await confirmDialog(`Die Verbindung zu ${c.name} trennen? ${c.name} kann danach nicht mehr auf das Archiv zugreifen. Die archivierten E-Mails bleiben erhalten.`, 'Mailprogramme', 'Trennen')) act(() => call('clients:disconnect', c.id))
                })()}>Trennen</button>
              ) : (
                <button className="btn primary" disabled={busy || !c.installed} onClick={() => act(() => call('clients:connect', c.id))}>Verbinden</button>
              )}
            </div>
          ))}
          {anyConnected && (
            <div className="row">
              <span className="grow small muted">Haben Sie den Verdacht, dass ein anderes Programm den Zugangsschlüssel kennt, erneuern Sie ihn. Verbundene Mailprogramme erhalten den neuen Schlüssel automatisch.</span>
              <button className="btn" disabled={busy} onClick={() => act(() => call('clients:renewToken'))}>Zugangsschlüssel erneuern</button>
            </div>
          )}
        </div>
      </div>
    </>
  )
}
