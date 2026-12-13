import { useEffect, useState } from 'react'
import type { DiscoveredProfile, ExportProfileConfig, ExportTargetType, Profile } from '@shared/types'
import { call } from '../api'
import { useApp } from '../state'
import { Dialog, guard } from './Dialog'
import { FolderTree } from './FolderPicker'
import { Icon } from './Icon'
import { emptyImap, ServerForm } from './ServerForm'

export interface ExportStart {
  type: ExportTargetType
  preset?: string
  folderIds?: number[]
  adhoc?: boolean // started from a folder's context menu
}

const TITLE: Record<ExportTargetType, string> = {
  imap: 'IMAP-Postfach', thunderbird: 'Mozilla Thunderbird', seamonkey: 'Mozilla SeaMonkey', directory: 'Verzeichnis (Dateisystem)', mbox: 'MBOX-Dateien'
}

type Presets = Record<string, { label: string; imap: { host: string; port: number; security: 'tls' | 'starttls' | 'none' }; note?: string }>

export function exportSummary(c: ExportProfileConfig): string {
  if (c.imap) return `${c.imap.user}@${c.imap.host}`
  return c.path ?? ''
}

export function ExportWizard({ start, existing, onClose }: { start?: ExportStart; existing?: Profile; onClose: (savedId?: number, run?: boolean) => void }): React.JSX.Element | null {
  const { tree } = useApp()
  const [presets, setPresets] = useState<Presets | null>(null)
  const [cfg, setCfg] = useState<ExportProfileConfig | null>(existing ? (existing.config as ExportProfileConfig) : null)
  const [step, setStep] = useState(0)
  const [name, setName] = useState(existing?.name ?? '')
  const [saveProfile, setSaveProfile] = useState(!start?.adhoc)
  const [moz, setMoz] = useState<DiscoveredProfile[]>([])

  useEffect(() => {
    void call<Presets>('sources:presets').then((p) => {
      setPresets(p)
      if (existing || !start) return
      const c: ExportProfileConfig = { type: start.type, sourceFolderIds: start.folderIds ?? [], format: start.type === 'mbox' ? 'mbox' : 'eml', targetFolderName: '' }
      if (start.type === 'imap') c.imap = { ...emptyImap(), ...(start.preset ? { ...p[start.preset].imap, preset: start.preset } : {}) }
      if (start.type === 'thunderbird' || start.type === 'seamonkey') c.targetFolderName = 'MailVault Export'
      setCfg(c)
    })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const type = cfg?.type
  useEffect(() => {
    if (type === 'thunderbird' || type === 'seamonkey') {
      void call<DiscoveredProfile[]>('sources:discover', type).then((l) => {
        setMoz(l)
        setCfg((c) => (c && !c.path && l[0] ? { ...c, path: l[0].path } : c))
      })
    }
  }, [type])

  if (!cfg || !presets || !tree) return null
  const set = (patch: Partial<ExportProfileConfig>): void => setCfg({ ...cfg, ...patch })
  const preset = cfg.imap?.preset ? presets[cfg.imap.preset] : undefined
  const valid0 = cfg.imap ? !!cfg.imap.host && !!cfg.imap.user : !!cfg.path
  const selected = new Set(cfg.sourceFolderIds)

  const finish = async (): Promise<void> => {
    await guard(async () => {
      const label = name.trim() || `Export nach ${preset?.label ?? TITLE[cfg.type]}`
      if (saveProfile) {
        const id = await call<number>('profiles:save', { id: existing?.id, kind: 'export', name: label, config: cfg })
        onClose(id, true)
      } else {
        await call('export:adhoc', cfg, label)
        onClose()
      }
    })
  }

  const next = (): void => {
    if (step === 1 && !name) setName(`Export nach ${preset?.label.split(' /')[0] ?? TITLE[cfg.type]}${cfg.imap?.email ? ` ${cfg.imap.email}` : ''}`)
    setStep(step + 1)
  }

  return (
    <Dialog title="MailVault" onClose={() => onClose()} footer={
      <>
        <span />
        <div className="row">
          <button className="btn" onClick={() => onClose()}>Abbrechen</button>
          <button className="btn" disabled={step === 0} onClick={() => setStep(step - 1)}>&lt; Zurück</button>
          {step < 2
            ? <button className="btn primary" disabled={step === 0 && !valid0} onClick={next}>Weiter &gt;</button>
            : <button className="btn primary" disabled={saveProfile && !name.trim()} onClick={() => void finish()}>{saveProfile ? 'Fertigstellen' : 'Exportieren'}</button>}
        </div>
      </>
    }>
      <h2><Icon name="export" size={30} />Exportieren nach {preset?.label ?? TITLE[cfg.type]}</h2>
      {step === 0 && (
        <>
          <div className="section" style={{ fontSize: 14 }}>Ziel</div>
          {cfg.imap && <ServerForm kind="imap" cfg={cfg.imap} onChange={(imap) => set({ imap })} showToken={cfg.imap.preset === 'exchange'} note={preset?.note} />}
          {(cfg.type === 'directory' || cfg.type === 'mbox') && (
            <div className="col">
              {cfg.type === 'directory' && (
                <>
                  <label className="check"><input type="radio" checked={cfg.format !== 'mbox'} onChange={() => set({ format: 'eml' })} /><b>EML-Dateien</b></label>
                  <div className="muted small" style={{ paddingLeft: 24 }}>Eine Datei pro E-Mail, lesbar von fast allen E-Mail-Programmen (Outlook per Drag &amp; Drop).</div>
                  <label className="check"><input type="radio" checked={cfg.format === 'mbox'} onChange={() => set({ format: 'mbox' })} /><b>MBOX-Dateien</b></label>
                  <div className="muted small" style={{ paddingLeft: 24 }}>Eine Datei pro Ordner, z. B. für Thunderbird oder Apple Mail.</div>
                </>
              )}
              <div className="formGrid" style={{ marginTop: 8 }}>
                <label>Zielverzeichnis:</label>
                <div className="row"><input type="text" className="grow" value={cfg.path ?? ''} onChange={(e) => set({ path: e.target.value })} /><button className="btn" onClick={async () => { const p = await call<string | null>('dialog:openDir'); if (p) set({ path: p }) }}>Durchsuchen…</button></div>
              </div>
            </div>
          )}
          {(cfg.type === 'thunderbird' || cfg.type === 'seamonkey') && (
            <div className="formGrid">
              <label>Profil:</label>
              <div className="row">
                <select className="grow" value={cfg.path ?? ''} onChange={(e) => set({ path: e.target.value })}>
                  {!moz.some((p) => p.path === cfg.path) && cfg.path && <option value={cfg.path}>{cfg.path}</option>}
                  {moz.map((p) => <option key={p.path} value={p.path}>{p.name}</option>)}
                </select>
                <button className="btn" onClick={async () => { const p = await call<string | null>('dialog:openDir'); if (p) set({ path: p }) }}>Durchsuchen</button>
              </div>
              <div className="full muted small">Die E-Mails werden in „Lokale Ordner" abgelegt. Bitte {cfg.type === 'thunderbird' ? 'Thunderbird' : 'SeaMonkey'} vorher schließen.</div>
            </div>
          )}
        </>
      )}
      {step === 1 && (
        <>
          <div className="section" style={{ fontSize: 14 }}>Umfang des Exports</div>
          <label className="check" style={{ marginBottom: 6 }}><input type="checkbox" checked={!cfg.sourceFolderIds.length} onChange={(e) => set({ sourceFolderIds: e.target.checked ? [] : [tree.id] })} />Alle Ordner</label>
          <FolderTree root={tree} multi selected={cfg.sourceFolderIds.length ? selected : new Set([tree.id])}
            onToggle={(id) => set({ sourceFolderIds: selected.has(id) ? cfg.sourceFolderIds.filter((x) => x !== id) : [...cfg.sourceFolderIds.filter((x) => x !== tree.id), id] })} />
          {(cfg.type === 'imap' || cfg.type === 'thunderbird' || cfg.type === 'seamonkey') && (
            <div className="formGrid" style={{ marginTop: 10 }}>
              <label>Zielordner:</label>
              <input type="text" placeholder={cfg.type === 'imap' ? '(Stammebene des Postfachs)' : ''} value={cfg.targetFolderName ?? ''} onChange={(e) => set({ targetFolderName: e.target.value })} />
            </div>
          )}
        </>
      )}
      {step === 2 && (
        <>
          <div className="section" style={{ fontSize: 14 }}>Abschluss</div>
          <div className="col">
            {start?.adhoc && <label className="check"><input type="checkbox" checked={saveProfile} onChange={(e) => setSaveProfile(e.target.checked)} />Als Profil speichern, um den Export später zu wiederholen</label>}
            <div className="formGrid">
              <label>Profilname:</label>
              <input type="text" disabled={!saveProfile} value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <p className="muted small">Nach dem Klick auf „{saveProfile ? 'Fertigstellen' : 'Exportieren'}" beginnt der Export sofort.</p>
          </div>
        </>
      )}
    </Dialog>
  )
}
