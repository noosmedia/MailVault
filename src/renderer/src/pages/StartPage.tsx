import { useEffect, useState } from 'react'
import type { DashboardInfo } from '@shared/types'
import { call, fmtBytes, fmtNum } from '../api'
import { guard } from '../components/Dialog'
import { HeroBackground, useHeroImage } from '../components/HeroBackground'
import { Icon } from '../components/Icon'
import { useApp } from '../state'

export function StartPage(): React.JSX.Element {
  const { go, tick, openBackup, openPassword, ui } = useApp()
  const [d, setD] = useState<DashboardInfo | null>(null)
  const [name, setName] = useState('')
  const heroImage = useHeroImage(ui.heroMode === 'image' ? ui.heroImage : null)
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
    <div>
      <div className="hero">
        <HeroBackground mode={ui.heroMode} image={heroImage} accent={ui.accent} />
        <div className="heroTools"><button onClick={() => go({ kind: 'admin' })} title="Akzentfarbe, Hintergrund und Dunkelmodus">Darstellung anpassen…</button></div>
        <div>
          <h1>MailVault <span style={{ opacity: 0.8 }}>Portable</span></h1>
          <input type="text" placeholder="Ihren Namen hier eingeben" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => void call('settings:userName', name)} />
          <div style={{ marginTop: 6 }}>{fmtNum(d.messageCount)} Nachrichten archiviert</div>
          <div>Version {d.version}</div>
        </div>
        <Icon name="archive" size={64} />
      </div>
      <div className="startCols">
        <div>
          <div className="groupTitle">Schnellzugriff</div>
          {quick.map((q) => (
            <button key={q.label} className="quickItem" onClick={q.onClick}><Icon name={q.icon} size={30} />{q.label}</button>
          ))}
        </div>
        <div>
          <div className="groupTitle">Dashboard</div>
          <div className="section" style={{ fontSize: 13, margin: '8px 0 4px' }}>MailVault</div>
          <div className="kv">
            <span>Version</span><span>{d.version}</span>
            <span>Kennwortschutz</span><span>{d.passwordProtected ? 'aktiv' : 'nicht aktiv'}</span>
          </div>
          <div className="section" style={{ fontSize: 13, margin: '12px 0 4px' }}>Archiv</div>
          <div className="kv">
            <span>Größe gesamt</span><span>{fmtNum(d.messageCount)} Nachrichten / {fmtBytes(d.archiveBytes)}</span>
            <span>Pfad</span><span style={{ wordBreak: 'break-all' }}>{d.dataDir}</span>
            {d.diskTotal > 0 && <><span>Verfügbarer Festplattenspeicher</span><span><span className="meter"><div style={{ width: `${Math.round(used * 100)}%` }} /></span>{fmtBytes(d.diskFree)} frei von {fmtBytes(d.diskTotal)}</span></>}
          </div>
          <div className="section" style={{ fontSize: 13, margin: '12px 0 4px' }}>Nachrichten</div>
          <div className="kv" style={{ gridTemplateColumns: '1fr' }}>
            {!d.attachmentIndexConfigured && <span className="row"><Icon name="info" /> Die Indexierung der Inhalte von E-Mail-Anhängen ist nicht konfiguriert. <button className="link" onClick={() => go({ kind: 'admin' })}>Einrichten</button></span>}
            {d.messageCount === 0 && <span className="row"><Icon name="info" /> Das Archiv ist noch leer. <button className="link" onClick={() => go({ kind: 'archive' })}>Jetzt E-Mails archivieren</button></span>}
            {!d.passwordProtected && <span className="row"><Icon name="info" /> Kein Kennwort gesetzt: Wer die Archivdatei hat, kann alle E-Mails lesen. <button className="link" onClick={openPassword}>Kennwort setzen</button></span>}
            {d.attachmentIndexConfigured && d.messageCount > 0 && d.passwordProtected && <span className="muted">Keine neuen Hinweise.</span>}
          </div>
          <div className="section" style={{ fontSize: 13, margin: '12px 0 4px' }}>Lizenz</div>
          <div className="kv" style={{ gridTemplateColumns: '1fr' }}><b>Privates Projekt – nur für den persönlichen Gebrauch.</b></div>
        </div>
      </div>
    </div>
  )
}
