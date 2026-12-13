import { useEffect, useState } from 'react'
import type { DashboardInfo } from '@shared/types'
import { call, fmtBytes, fmtNum } from '../api'
import { guard } from '../components/Dialog'
import { HeroBackground } from '../components/HeroBackground'
import { Flight } from '../components/Landscape'
import { Icon } from '../components/Icon'
import { useApp } from '../state'

export function StartPage(): React.JSX.Element {
  const { go, tick, openBackup, openPassword, ui, heroImageUrl } = useApp()
  const [d, setD] = useState<DashboardInfo | null>(null)
  const [name, setName] = useState('')
  useEffect(() => {
    void call<DashboardInfo>('dashboard').then((r) => {
      setD(r)
      setName(r.userName)
    })
  }, [tick])
  if (!d) return <div className="empty">Lade…</div>
  const used = d.diskTotal ? (d.diskTotal - d.diskFree) / d.diskTotal : 0
  const quick: { icon: string; label: string; onClick: () => void }[] = [
    { icon: 'archive', label: 'E-Mails archivieren', onClick: () => go({ kind: 'archive' }) },
    { icon: 'refresh', label: 'Alle Postfächer aktualisieren', onClick: () => void guard(() => call('profiles:runAll')) },
    { icon: 'search', label: 'E-Mails suchen', onClick: () => go({ kind: 'search' }) },
    { icon: 'export', label: 'E-Mails exportieren', onClick: () => go({ kind: 'export' }) },
    { icon: 'drive', label: 'Datensicherung auf HDD/USB', onClick: openBackup },
    { icon: 'lock', label: 'Kennwortschutz', onClick: openPassword },
    { icon: 'admin', label: 'Verwaltung', onClick: () => go({ kind: 'admin' }) }
  ]
  return (
    <div className="startPage">
      <div className="hero">
        <HeroBackground mode={ui.heroMode} image={heroImageUrl} accent={ui.accent} />
        {ui.heroMode === 'default' && <Flight />}
        <div className="heroTools"><button onClick={() => go({ kind: 'admin' })} data-tip="Akzentfarbe, Hintergrund und Dunkelmodus"><Icon name="palette" /> Darstellung anpassen…</button></div>
        <div>
          <h1>MailVault <span>Portable</span></h1>
          <label className="userName"><Icon name="edit" size={14} /><input type="text" placeholder="Ihren Namen hier eingeben" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => void call('settings:userName', name)} /></label>
          <div className="heroStats"><Icon name="mail" /> {fmtNum(d.messageCount)} Nachrichten archiviert</div>
          <div className="heroVersion">Version {d.version}</div>
        </div>
      </div>
      <div className="startCols">
        <div>
          <div className="groupTitle"><Icon name="bolt" size={20} />Schnellzugriff</div>
          {quick.map((q) => (
            <button key={q.label} className="quickItem" onClick={q.onClick}>
              <span className="actionIcon" data-icon={q.icon}><Icon name={q.icon} size={22} /></span>
              {q.label}
              <Icon name="arrow" className="arrow" size={15} />
            </button>
          ))}
        </div>
        <div>
          <div className="groupTitle"><Icon name="grid" size={18} />Dashboard</div>
          <div className="dashTitle"><Icon name="mail" />MailVault</div>
          <div className="kv">
            <span>Version</span><span>{d.version}</span>
            <span>Kennwortschutz</span><span><span className={d.passwordProtected ? 'badge ok' : 'badge warn'}>{d.passwordProtected ? 'aktiv' : 'nicht aktiv'}</span></span>
          </div>
          <div className="dashTitle"><Icon name="box" />Archiv</div>
          <div className="kv">
            <span>Größe gesamt</span><span>{fmtNum(d.messageCount)} Nachrichten / {fmtBytes(d.archiveBytes)}</span>
            <span>Pfad</span><span style={{ wordBreak: 'break-all' }}>{d.dataDir}</span>
            {d.diskTotal > 0 && <><span>Verfügbarer Festplattenspeicher</span><span><span className="meter"><span style={{ width: `${Math.round(used * 100)}%` }} /></span>{fmtBytes(d.diskFree)} frei von {fmtBytes(d.diskTotal)}</span></>}
          </div>
          <div className="dashTitle"><Icon name="bell" />Nachrichten</div>
          <div className="hints">
            {!d.attachmentIndexConfigured && <span className="hint"><Icon name="info" size={15} /><span>Die Indexierung der Inhalte von E-Mail-Anhängen ist nicht konfiguriert. <button className="link" onClick={() => go({ kind: 'admin' })}>Einrichten</button></span></span>}
            {d.messageCount === 0 && <span className="hint"><Icon name="info" size={15} /><span>Das Archiv ist noch leer. <button className="link" onClick={() => go({ kind: 'archive' })}>Jetzt E-Mails archivieren</button></span></span>}
            {!d.passwordProtected && <span className="hint"><Icon name="info" size={15} /><span>Kein Kennwort gesetzt: Wer die Archivdatei hat, kann alle E-Mails lesen. <button className="link" onClick={openPassword}>Kennwort setzen</button></span></span>}
            {d.attachmentIndexConfigured && d.messageCount > 0 && d.passwordProtected && <span className="muted">Keine neuen Hinweise.</span>}
          </div>
          <div className="dashTitle"><Icon name="shield" />Lizenz</div>
          <div className="license">Privates Projekt – nur für den persönlichen Gebrauch.</div>
        </div>
      </div>
    </div>
  )
}
