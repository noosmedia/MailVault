import { useEffect, useState } from 'react'
import type { Profile, Schedule } from '@shared/types'
import { describeSchedule } from '@shared/schedule'
import { call, fmtDate } from '../api'
import { ArchiveWizard, type ArchiveStart } from '../components/ArchiveWizard'
import { showMenu } from '../components/ContextMenu'
import { guard } from '../components/Dialog'
import { Icon } from '../components/Icon'
import { ProfileList } from '../components/ProfileList'
import { ScheduleDialog } from '../components/ScheduleDialog'
import { useApp } from '../state'

export function ArchivePage(): React.JSX.Element {
  const [email, setEmail] = useState('')
  const [wizard, setWizard] = useState<{ start?: ArchiveStart; existing?: Profile } | null>(null)
  const [reload, setReload] = useState(0)
  const [all, setAll] = useState<{ schedule: Schedule | null; nextRun: number | null }>({ schedule: null, nextRun: null })
  const [allDlg, setAllDlg] = useState(false)
  const { job } = useApp()
  const loadAll = (): void => void call<typeof all>('schedule:all').then(setAll)
  useEffect(loadAll, [job?.running])
  const open =(start: ArchiveStart): void => setWizard({ start })

  const src = (icon: string, label: string, start: ArchiveStart): React.JSX.Element => (
    <button className="srcLink" onClick={() => open(start)}><Icon name={icon} />{label}</button>
  )

  return (
    <div className="page">
      <div className="intro">
        <Icon name="archive" size={48} className="bigIcon" />
        <div>Archivierungsaufgaben werden als Profile gespeichert. Ein Profil kann beliebig oft ausgeführt werden; bereits archivierte E-Mails werden dabei erkannt und übersprungen. Das Löschen von Profilen hat keine Auswirkung auf bereits archivierte E-Mails.</div>
      </div>
      <div className="section">Profil erstellen</div>
      <div className="sourceCols">
        <div>
          <div className="groupTitle">E-Mail-Konto</div>
          <p className="small">Um Ihr E-Mail-Konto zu archivieren, geben Sie bitte Ihre E-Mail-Adresse ein:</p>
          <form className="col" onSubmit={(e) => { e.preventDefault(); if (email.includes('@')) open({ type: 'imap', email }) }}>
            <input type="email" placeholder="name@beispiel.de" value={email} onChange={(e) => setEmail(e.target.value)} />
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn" type="submit" disabled={!email.includes('@')}>Start</button>
              <button className="btn" type="button" onClick={(e) => showMenu(e, [
                { label: 'Microsoft Exchange / 365', onClick: () => open({ type: 'imap', preset: 'exchange', email }) },
                { label: 'Gmail', onClick: () => open({ type: 'imap', preset: 'gmail', email }) },
                { label: 'MDaemon Email Server', onClick: () => open({ type: 'imap', preset: 'mdaemon', email }) },
                { label: 'Kerio Connect', onClick: () => open({ type: 'imap', preset: 'kerio', email }) },
                { label: 'IceWarp Mail Server', onClick: () => open({ type: 'imap', preset: 'icewarp', email }) },
                { sep: true },
                { label: 'IMAP-Postfach', onClick: () => open({ type: 'imap', email: email || undefined }) },
                { label: 'POP3-Postfach', onClick: () => open({ type: 'pop3', email }) }
              ])}>Erweitert ▾</button>
            </div>
          </form>
        </div>
        <div>
          <div className="groupTitle">E-Mail-Programme</div>
          {src('app', 'Microsoft Outlook (PST-Datei)', { type: 'pst' })}
          {src('app', 'Windows Live Mail', { type: 'wlm' })}
          {src('app', 'Mozilla Thunderbird', { type: 'thunderbird' })}
          {src('app', 'Mozilla SeaMonkey', { type: 'seamonkey' })}
        </div>
        <div>
          <div className="groupTitle">E-Mail-Dateien</div>
          {src('file', 'EML- und MSG-Dateien', { type: 'eml' })}
          {src('file', 'Microsoft Outlook PST-Datei', { type: 'pst' })}
          {src('file', 'MBOX-Datei', { type: 'mbox' })}
        </div>
      </div>
      <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
        <div className="section grow" style={{ minWidth: 200 }}>Profile</div>
        <span className="small muted" style={{ marginTop: 8 }} data-tip="Gemeinsamer Zeitplan für alle Postfächer">
          {all.schedule?.enabled ? `Alle automatisch: ${describeSchedule(all.schedule)}${all.nextRun ? ` · nächste ${fmtDate(all.nextRun)}` : ''}` : ''}
        </span>
        <button className="btn" style={{ marginTop: 8 }} onClick={() => setAllDlg(true)}>Zeitplan für alle…</button>
        <button className="btn primary" style={{ marginTop: 8 }} data-tip="IMAP, POP3, Thunderbird, SeaMonkey und Windows Live Mail neu abrufen (einmalige Datei-Importe ausgenommen)"
          onClick={() => void guard(() => call('profiles:runAll'))}>
          <span className="row" style={{ gap: 6 }}><Icon name="refresh" size={14} />Alle Postfächer aktualisieren</span>
        </button>
      </div>
      {allDlg && (
        <ScheduleDialog title="Alle Postfächer" initial={all.schedule} onSave={(s) => call('schedule:all:set', s)}
          onClose={(changed) => { setAllDlg(false); if (changed) loadAll() }} />
      )}
      <ProfileList kind="archive" reload={reload} onEdit={(p) => setWizard({ existing: p })} />
      {wizard && (
        <ArchiveWizard start={wizard.start} existing={wizard.existing} onClose={(id, run) => {
          setWizard(null)
          setReload((r) => r + 1)
          if (id && run) void guard(() => call('profiles:run', id))
        }} />
      )}
    </div>
  )
}
