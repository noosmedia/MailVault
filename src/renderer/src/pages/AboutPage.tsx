import { useEffect, useState } from 'react'
import { call } from '../api'
import { Icon } from '../components/Icon'

export function AboutPage(): React.JSX.Element {
  const [st, setSt] = useState<{ version: string; dataDir: string } | null>(null)
  useEffect(() => {
    void call<{ version: string; dataDir: string }>('app:status').then(setSt)
  }, [])
  return (
    <div className="page">
      <div className="intro">
        <Icon name="archive" size={56} className="bigIcon" />
        <div>
          <h2 style={{ margin: '0 0 6px', fontWeight: 400 }}>MailVault {st?.version}</h2>
          <div>Portables E-Mail-Archiv für Windows, Linux und macOS – für den privaten Gebrauch.</div>
          <div className="muted small" style={{ marginTop: 6 }}>Datenverzeichnis: {st?.dataDir}</div>
        </div>
      </div>
      <div className="section">Funktionen</div>
      <ul>
        <li>Archivieren aus IMAP/POP3 (Gmail, Exchange/Microsoft 365, MDaemon, Kerio, IceWarp u. a.), Thunderbird, SeaMonkey, Windows Live Mail, Outlook-PST, EML/MSG und MBOX</li>
        <li>Volltextsuche inkl. Anhanginhalten (PDF, Office, OpenDocument, Text), Suchordner</li>
        <li>Export nach IMAP, Thunderbird/SeaMonkey, EML- und MBOX-Dateien</li>
        <li>Deduplizierung, Komprimierung, AES-256-Verschlüsselung, Kennwortschutz, Integritätsprüfung, Datensicherung</li>
      </ul>
      <div className="section">Hinweise</div>
      <p className="small">Verwendete Open-Source-Bibliotheken: Electron, React, ImapFlow, Mailparser, Nodemailer, pst-extractor, msgreader, unpdf (PDF.js), JSZip, Mammoth.</p>
    </div>
  )
}
