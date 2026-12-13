import { useEffect, useState } from 'react'
import type { AttachmentIndexSettings, MaintenanceInfo } from '@shared/types'
import { call, fmtBytes } from '../api'
import { confirmDialog, Dialog, guard } from '../components/Dialog'
import { AppearanceSettings } from '../components/AppearanceSettings'
import { Icon } from '../components/Icon'
import { MailClientsSettings } from '../components/MailClientsSettings'
import { useApp } from '../state'

const GROUPS: { key: keyof Omit<AttachmentIndexSettings, 'other'>; label: string; exts: string }[] = [
  { key: 'text', label: 'Textdateien', exts: 'txt csv' },
  { key: 'pdf', label: 'Portable Document Format (PDF)', exts: 'pdf' },
  { key: 'office97', label: 'Microsoft Office (97–2003)', exts: 'doc dot ppt pot pps xls xlt' },
  { key: 'officeXml', label: 'Microsoft Office (2007 und neuer)', exts: 'docx dotx pptx xlsx' },
  { key: 'openDocument', label: 'OpenDocument (LibreOffice/OpenOffice)', exts: 'odt ods odp' }
]

function describe(s: AttachmentIndexSettings): string {
  const parts = GROUPS.filter((g) => s[g.key]).map((g) => g.exts)
  if (s.other.trim()) parts.push(s.other.trim())
  return parts.join(' ') || '(keine Anhanginhalte indexiert)'
}

export function AdminPage(): React.JSX.Element {
  const { tick, job, openPassword, openBackup } = useApp()
  const [info, setInfo] = useState<MaintenanceInfo | null>(null)
  const [editIdx, setEditIdx] = useState<AttachmentIndexSettings | null>(null)
  const [background, setBackground] = useState(false)
  useEffect(() => {
    void call<MaintenanceInfo>('maint:info').then(setInfo)
    void call<boolean>('settings:background').then(setBackground)
  }, [tick, job?.running])
  if (!info) return <div className="empty">Lade…</div>
  const busy = !!job?.running

  return (
    <div className="page">
      <AppearanceSettings />

      <div className="section">E-Mails und Einstellungen</div>
      <div className="intro">
        <Icon name="server" size={40} className="bigIcon" />
        <div className="grow col">
          <span>MailVault speichert Ihre E-Mails und Einstellungen in folgendem Verzeichnis (neben der Programmdatei, daher portabel):</span>
          <div className="row"><input type="text" className="grow" readOnly value={info.dataDir} /><button className="btn" onClick={() => void call('maint:showDir')}>Im Dateimanager anzeigen</button></div>
        </div>
      </div>

      <div className="section">Suchindex</div>
      <div className="intro">
        <Icon name="file" size={40} className="bigIcon" />
        <div className="grow col">
          <span>MailVault archiviert grundsätzlich alle Anhänge, durchsucht deren Inhalte aber nur für die hier festgelegten Dateitypen. Nach einer Änderung wirkt die Einstellung für neu archivierte E-Mails; für vorhandene bauen Sie den Index neu auf.</span>
          <div className="row"><input type="text" className="grow" readOnly value={describe(info.attachmentIndex)} /><button className="btn" onClick={() => setEditIdx(info.attachmentIndex)}>Ändern…</button></div>
        </div>
      </div>
      <div className="intro">
        <Icon name="search" size={40} className="bigIcon" />
        <div className="col">
          <span>Für eine schnelle Suche legt MailVault automatisch einen Volltextindex an. Bauen Sie diesen neu auf, wenn Probleme auftreten.</span>
          <span>Aktueller Zustand: <b>{info.indexState === 'ok' ? 'Index OK' : 'Wird neu aufgebaut…'}</b></span>
          <div><button className="btn" disabled={busy} onClick={() => void guard(() => call('maint:rebuild'))}>Index neu aufbauen</button></div>
        </div>
      </div>

      <div className="section">Wartung</div>
      <div className="intro">
        <Icon name="admin" size={40} className="bigIcon" />
        <div className="col">
          <span>Sie können ungenutzten Speicherplatz freigeben, insbesondere nachdem Sie viele E-Mails gelöscht haben. Wurde das Programm unsauber beendet, prüfen Sie die Datenintegrität: Dabei wird jede gespeicherte Nachricht entschlüsselt und mit ihrer Prüfsumme verglichen.</span>
          <span>Aktuelle Größe: <b>{fmtBytes(info.dbBytes)}</b></span>
          <div className="row">
            <button className="btn" disabled={busy} onClick={() => void guard(() => call('maint:compact'))}>Ungenutzten Speicherplatz freigeben</button>
            <button className="btn" disabled={busy} onClick={() => void guard(() => call('maint:verify'))}>Datenintegrität prüfen</button>
          </div>
        </div>
      </div>

      <div className="section">Automatisierung</div>
      <div className="intro">
        <Icon name="refresh" size={40} className="bigIcon" />
        <div className="col">
          <span>Zeitpläne legen Sie je Profil fest (Profil auswählen → Zeitplan…, oder direkt beim Einrichten) oder gemeinsam für alle Postfächer über „Zeitplan für alle…" auf der Seite „E-Mails archivieren". Sie werden ausgeführt, solange MailVault läuft.</span>
          <label className="check"><input type="checkbox" checked={background} onChange={(e) => void guard(async () => setBackground(await call<boolean>('settings:background', e.target.checked)))} />Beim Schließen des Fensters im Infobereich weiterlaufen (Beenden über das Symbol im Infobereich)</label>
        </div>
      </div>

      <MailClientsSettings />

      <div className="section">Sicherheit und Sicherung</div>
      <div className="intro">
        <Icon name="lock" size={40} className="bigIcon" />
        <div className="col">
          <span>Alle Nachrichteninhalte sind mit AES-256 verschlüsselt. Mit einem Kennwort kann das Archiv nur nach Eingabe geöffnet werden.</span>
          <div className="row">
            <button className="btn" onClick={openPassword}>Kennwortschutz…</button>
            <button className="btn" disabled={busy} onClick={openBackup}>Datensicherung / Wiederherstellung…</button>
          </div>
        </div>
      </div>

      {editIdx && (
        <Dialog title="Anhänge" onClose={() => setEditIdx(null)} footer={<><span /><div className="row">
          <button className="btn primary" onClick={() => void guard(async () => {
            await call('maint:setIndex', editIdx)
            setEditIdx(null)
            setInfo(await call<MaintenanceInfo>('maint:info'))
            if (await confirmDialog('Soll der Suchindex jetzt neu aufgebaut werden, damit die Einstellung auch für bereits archivierte E-Mails gilt?', 'Suchindex', 'Neu aufbauen')) await call('maint:rebuild')
          })}>OK</button>
          <button className="btn" onClick={() => setEditIdx(null)}>Abbrechen</button>
        </div></>}>
          <p>Falls die Inhalte von Anhängen indexiert werden sollen, legen Sie hier die Dateitypen fest.</p>
          <div className="col">
            {GROUPS.map((g) => (
              <div key={g.key}>
                <label className="check"><input type="checkbox" checked={editIdx[g.key]} onChange={(e) => setEditIdx({ ...editIdx, [g.key]: e.target.checked })} />{g.label}</label>
                <div className="muted small" style={{ paddingLeft: 24 }}>Dateiendungen: {g.exts}</div>
              </div>
            ))}
            <div className="section" style={{ fontSize: 13 }}>Andere Dateiendungen</div>
            <span className="small">Weitere Textformate hinzufügen, z. B.: html rtf xml</span>
            <input type="text" value={editIdx.other} onChange={(e) => setEditIdx({ ...editIdx, other: e.target.value })} />
          </div>
        </Dialog>
      )}
    </div>
  )
}
