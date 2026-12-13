import { useState } from 'react'
import type { Profile } from '@shared/types'
import { call } from '../api'
import { guard } from '../components/Dialog'
import { ExportWizard, type ExportStart } from '../components/ExportWizard'
import { Icon } from '../components/Icon'
import { ProfileList } from '../components/ProfileList'

export function ExportPage(): React.JSX.Element {
  const [wizard, setWizard] = useState<{ start?: ExportStart; existing?: Profile } | null>(null)
  const [reload, setReload] = useState(0)
  const link = (icon: string, label: string, start: ExportStart): React.JSX.Element => (
    <button className="srcLink" onClick={() => setWizard({ start })}><Icon name={icon} />{label}</button>
  )
  return (
    <div className="page">
      <div className="intro">
        <Icon name="export" size={48} className="bigIcon" />
        <div>Exportaufgaben werden als Profile gespeichert. Alternativ können Sie mit der rechten Maustaste auf den zu exportierenden Ordner im Archiv klicken.</div>
      </div>
      <div className="section">Profil erstellen</div>
      <div className="sourceCols">
        <div>
          <div className="groupTitle">E-Mail-Server</div>
          {link('server', 'Microsoft Exchange / 365', { type: 'imap', preset: 'exchange' })}
          {link('server', 'Gmail', { type: 'imap', preset: 'gmail' })}
          {link('server', 'IMAP-Postfach', { type: 'imap' })}
        </div>
        <div>
          <div className="groupTitle">E-Mail-Programme</div>
          {link('app', 'Mozilla Thunderbird', { type: 'thunderbird' })}
          {link('app', 'Mozilla SeaMonkey', { type: 'seamonkey' })}
        </div>
        <div>
          <div className="groupTitle">E-Mail-Dateien</div>
          {link('file', 'Verzeichnis (EML-Dateien)', { type: 'directory' })}
          {link('file', 'MBOX-Dateien', { type: 'mbox' })}
        </div>
      </div>
      <div className="section">Profile</div>
      <ProfileList kind="export" reload={reload} onEdit={(p) => setWizard({ existing: p })} />
      {wizard && (
        <ExportWizard start={wizard.start} existing={wizard.existing} onClose={(id, run) => {
          setWizard(null)
          setReload((r) => r + 1)
          if (id && run) void guard(() => call('profiles:run', id))
        }} />
      )}
    </div>
  )
}
