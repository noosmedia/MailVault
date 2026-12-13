import { DateTimeField, NumberField } from './Pickers'
import { useEffect, useState } from 'react'
import type { ArchiveProfileConfig, ArchiveSourceType, AutodetectResult, DiscoveredProfile, Profile, Schedule, SourceFolder } from '@shared/types'
import { REFRESHABLE } from '@shared/schedule'
import { call } from '../api'
import { Dialog, guard } from './Dialog'
import { Icon } from './Icon'
import { DEFAULT_SCHEDULE, ScheduleEditor, scheduleValid } from './ScheduleDialog'
import { emptyImap, emptyPop3, ServerForm } from './ServerForm'

export interface ArchiveStart {
  type: ArchiveSourceType
  preset?: string
  email?: string
}

type Presets = Record<string, { label: string; imap: { host: string; port: number; security: 'tls' | 'starttls' | 'none' }; note?: string }>

export const SOURCE_TITLE: Record<ArchiveSourceType, string> = {
  imap: 'IMAP-Postfach', pop3: 'POP3-Postfach', thunderbird: 'Mozilla Thunderbird', seamonkey: 'Mozilla SeaMonkey',
  wlm: 'Windows Live Mail', eml: 'EML- und MSG-Dateien', pst: 'Microsoft Outlook PST-Datei', mbox: 'MBOX-Datei'
}

export function sourceSummary(c: ArchiveProfileConfig): string {
  if (c.imap) return `${c.imap.user}@${c.imap.host}`
  if (c.pop3) return `${c.pop3.user}@${c.pop3.host}`
  return c.path ?? ''
}

export function folderSummary(c: ArchiveProfileConfig): string {
  if (c.type === 'pop3' || c.type === 'mbox') return 'Alle E-Mails'
  if (c.folders.mode === 'selected') return `${c.folders.selected.length} ausgewählte Ordner`
  return c.folders.excludeSpecial ? 'Alle E-Mail-Ordner. Entwürfe, Junk, Vorlagen und Papierkorb ausgeschlossen' : 'Alle E-Mail-Ordner'
}

function baseName(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p
}

function initialConfig(s: ArchiveStart, presets: Presets): ArchiveProfileConfig {
  const c: ArchiveProfileConfig = {
    type: s.type,
    folders: { mode: 'all', excludeSpecial: true, selected: [] },
    filter: { includeUnread: true, olderThan: { kind: 'none' } },
    targetFolderName: '',
    includeSubdirs: true,
    readExportHeaders: true
  }
  if (s.type === 'imap') {
    c.imap = emptyImap(s.email)
    if (s.preset && presets[s.preset]) c.imap = { ...c.imap, ...presets[s.preset].imap, preset: s.preset }
    c.deleteFromSource = { enabled: false, olderThanDays: 365 }
  }
  if (s.type === 'pop3') c.pop3 = emptyPop3(s.email)
  return c
}

function defaultNames(c: ArchiveProfileConfig, presets: Presets, profileLabel: string): { name: string; folder: string } {
  const preset = c.imap?.preset ? presets[c.imap.preset]?.label.split(' /')[0] : null
  switch (c.type) {
    case 'imap': return { name: `${preset ?? 'IMAP'} ${c.imap!.email || c.imap!.user}`, folder: `${preset ?? 'IMAP'} ${c.imap!.email || c.imap!.user}` }
    case 'pop3': return { name: `POP3 ${c.pop3!.email || c.pop3!.user}`, folder: `POP3 ${c.pop3!.email || c.pop3!.user}` }
    case 'thunderbird': return { name: `Mozilla Thunderbird ${profileLabel}`, folder: 'Thunderbird' }
    case 'seamonkey': return { name: `Mozilla SeaMonkey ${profileLabel}`, folder: 'SeaMonkey' }
    case 'wlm': return { name: 'Windows Live Mail', folder: 'Windows Live Mail' }
    case 'eml': return { name: `EML-Dateien ${baseName(c.path ?? '')}`, folder: `Dateien ${baseName(c.path ?? '')}` }
    case 'pst': return { name: `PST ${baseName(c.path ?? '')}`, folder: `Outlook ${baseName(c.path ?? '').replace(/\.pst$/i, '')}` }
    case 'mbox': return { name: `MBOX ${baseName(c.path ?? '')}`, folder: `MBOX ${baseName(c.path ?? '').replace(/\.mbox$/i, '')}` }
  }
}

export function ArchiveWizard({ start, existing, onClose }: { start?: ArchiveStart; existing?: Profile; onClose: (savedId?: number, run?: boolean) => void }): React.JSX.Element | null {
  const [presets, setPresets] = useState<Presets | null>(null)
  const [cfg, setCfg] = useState<ArchiveProfileConfig | null>(existing ? (existing.config as ArchiveProfileConfig) : null)
  const [step, setStep] = useState(0)
  const [name, setName] = useState(existing?.name ?? '')
  const [runNow, setRunNow] = useState(!existing)
  const [mozProfiles, setMozProfiles] = useState<DiscoveredProfile[]>([])
  const [folderDlg, setFolderDlg] = useState(false)
  const [detect, setDetect] = useState('')
  const [schedule, setSchedule] = useState<Schedule>(existing?.schedule ?? DEFAULT_SCHEDULE)

  useEffect(() => {
    void call<Presets>('sources:presets').then(async (p) => {
      setPresets(p)
      if (existing || !start) return
      const c = initialConfig(start, p)
      if (start.type === 'wlm') c.path = (await call<{ wlm: string }>('sources:defaults')).wlm
      if (start.type === 'imap' && start.email && !start.preset) {
        setDetect('Ermittle Servereinstellungen…')
        try {
          const r = await call<AutodetectResult>('sources:autodetect', start.email)
          if (r.imap) c.imap = { ...c.imap!, ...r.imap }
          setDetect(`Servereinstellungen ermittelt (${r.source}). Bitte prüfen und Kennwort eingeben.`)
        } catch (e) {
          setDetect((e as Error).message)
        }
      }
      setCfg({ ...c })
    })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const type = cfg?.type
  useEffect(() => {
    if (type === 'thunderbird' || type === 'seamonkey') {
      void call<DiscoveredProfile[]>('sources:discover', type).then((list) => {
        setMozProfiles(list)
        setCfg((c) => (c && !c.path && list[0] ? { ...c, path: list[0].path } : c))
      })
    }
  }, [type])

  if (!cfg || !presets) return null
  const set = (patch: Partial<ArchiveProfileConfig>): void => setCfg({ ...cfg, ...patch })
  const profileLabel = mozProfiles.find((p) => p.path === cfg.path)?.name ?? baseName(cfg.path ?? '')
  const preset = cfg.imap?.preset ? presets[cfg.imap.preset] : undefined
  const hasFolders = cfg.type !== 'pop3' && cfg.type !== 'mbox'

  const step0Valid = cfg.imap ? !!cfg.imap.host && !!cfg.imap.user : cfg.pop3 ? !!cfg.pop3.host && !!cfg.pop3.user : !!cfg.path
  const goNext = (): void => {
    if (step === 1 && !existing) {
      const d = defaultNames(cfg, presets, profileLabel)
      if (!name) setName(d.name)
      if (!cfg.targetFolderName) set({ targetFolderName: d.folder })
    }
    setStep(step + 1)
  }

  const refreshable = REFRESHABLE.includes(cfg.type)
  const save = async (): Promise<void> => {
    await guard(async () => {
      const id = await call<number>('profiles:save', { id: existing?.id, kind: 'archive', name, config: cfg })
      if (refreshable && (schedule.enabled || existing?.schedule)) await call('profiles:schedule', id, schedule.enabled ? schedule : null)
      onClose(id, runNow)
    })
  }

  const browse = async (kind: 'dir' | 'file'): Promise<void> => {
    const filters = cfg.type === 'pst' ? [{ name: 'Outlook-Datendatei', extensions: ['pst'] }] : [{ name: 'MBOX', extensions: ['mbox', 'mbx', '*'] }]
    let defaultPath: string | undefined
    if (cfg.type === 'pst') defaultPath = (await call<{ pstDirs: string[] }>('sources:defaults')).pstDirs[0]
    const p = kind === 'dir' ? await call<string | null>('dialog:openDir') : await call<string | null>('dialog:openFile', filters, defaultPath)
    if (p) set({ path: p })
  }

  const title = `${preset ? preset.label : SOURCE_TITLE[cfg.type]} archivieren`
  const olderThan = cfg.filter.olderThan

  return (
    <Dialog title="MailVault" onClose={() => onClose()} footer={
      <>
        <span />
        <div className="row">
          <button className="btn" onClick={() => onClose()}>Abbrechen</button>
          <button className="btn" disabled={step === 0} onClick={() => setStep(step - 1)}>&lt; Zurück</button>
          {step < 2
            ? <button className="btn primary" disabled={step === 0 && !step0Valid} onClick={goNext}>Weiter &gt;</button>
            : <button className="btn primary" disabled={!name.trim() || !cfg.targetFolderName.trim() || (refreshable && !scheduleValid(schedule))} onClick={() => void save()}>Fertigstellen</button>}
        </div>
      </>
    }>
      <h2><Icon name="archive" size={30} />{title}</h2>
      {step === 0 && (
        <>
          <div className="section" style={{ fontSize: 14 }}>Einstellungen</div>
          {cfg.imap && (
            <>
              {detect && <p className="small muted">{detect}</p>}
              <ServerForm kind="imap" cfg={cfg.imap} onChange={(imap) => set({ imap })} showToken={cfg.imap.preset === 'exchange'} note={preset?.note} />
            </>
          )}
          {cfg.pop3 && (
            <>
              <ServerForm kind="pop3" cfg={cfg.pop3} onChange={(pop3) => set({ pop3 })} />
              <p><label className="check"><input type="checkbox" checked={cfg.pop3.deleteAfterArchive} onChange={(e) => set({ pop3: { ...cfg.pop3!, deleteAfterArchive: e.target.checked } })} />E-Mails nach dem Archivieren vom Server löschen</label></p>
              {cfg.pop3.deleteAfterArchive && <p className="small warn">Gelöscht werden nur E-Mails, die nachweislich im Archiv liegen, und erst nachdem sie gespeichert sind.</p>}
            </>
          )}
          {(cfg.type === 'thunderbird' || cfg.type === 'seamonkey') && (
            <div className="formGrid">
              <label>Profil:</label>
              <div className="row">
                <select className="grow" value={cfg.path ?? ''} onChange={(e) => set({ path: e.target.value })}>
                  {!mozProfiles.some((p) => p.path === cfg.path) && cfg.path && <option value={cfg.path}>{cfg.path}</option>}
                  {mozProfiles.map((p) => <option key={p.path} value={p.path}>{p.name}</option>)}
                </select>
                <button className="btn" onClick={() => void browse('dir')}>Durchsuchen</button>
              </div>
              <div className="full muted small">{mozProfiles.length ? cfg.path : 'Kein Profil gefunden. Wählen Sie den Profilordner (enthält prefs.js) aus, z. B. einer portablen Installation.'}</div>
              <div className="full muted small">Tipp: Schließen Sie {cfg.type === 'thunderbird' ? 'Thunderbird' : 'SeaMonkey'} und komprimieren Sie vorher die Ordner, damit gelöschte E-Mails nicht mitarchiviert werden.</div>
            </div>
          )}
          {(cfg.type === 'eml' || cfg.type === 'wlm') && (
            <div className="formGrid">
              <label>Ordner:</label>
              <div className="row"><input type="text" className="grow" value={cfg.path ?? ''} onChange={(e) => set({ path: e.target.value })} /><button className="btn" onClick={() => void browse('dir')}>Durchsuchen…</button></div>
              <span />
              <div className="col">
                <label className="check"><input type="checkbox" checked={cfg.includeSubdirs ?? true} onChange={(e) => set({ includeSubdirs: e.target.checked })} />Unterordner einschließen</label>
                <label className="check"><input type="checkbox" checked={cfg.readExportHeaders ?? true} onChange={(e) => set({ readExportHeaders: e.target.checked })} />Ordnerstruktur aus den Verzeichnissen übernehmen</label>
                <label className="check"><input type="checkbox" checked={!!cfg.customExtensions} onChange={(e) => set({ customExtensions: e.target.checked ? 'txt' : '' })} />Benutzerdefinierte Dateiendungen</label>
                {!!cfg.customExtensions && <input type="text" value={cfg.customExtensions} onChange={(e) => set({ customExtensions: e.target.value })} placeholder="z. B. txt mai" />}
              </div>
            </div>
          )}
          {(cfg.type === 'pst' || cfg.type === 'mbox') && (
            <div className="formGrid">
              <label>Datei:</label>
              <div className="row"><input type="text" className="grow" value={cfg.path ?? ''} onChange={(e) => set({ path: e.target.value })} /><button className="btn" onClick={() => void browse('file')}>Durchsuchen…</button></div>
              {cfg.type === 'pst' && <div className="full muted small">Outlook sollte geschlossen sein. OST-Dateien (Exchange-Cache) werden nicht unterstützt.</div>}
            </div>
          )}
        </>
      )}
      {step === 1 && (
        <>
          <div className="section" style={{ fontSize: 14 }}>Weitere Einstellungen</div>
          {hasFolders && (
            <>
              <div className="groupTitle">Ordner</div>
              <div className="row" style={{ marginBottom: 14 }}>
                <Icon name="folder" />
                <span className="grow">{folderSummary(cfg)}</span>
                <button className="btn" onClick={() => setFolderDlg(true)}>…</button>
              </div>
            </>
          )}
          <div className="groupTitle">Filter</div>
          <div className="col">
            <label className="check"><input type="checkbox" checked={cfg.filter.includeUnread} onChange={(e) => set({ filter: { ...cfg.filter, includeUnread: e.target.checked } })} />Auch ungelesene E-Mails archivieren</label>
            <label className="check"><input type="checkbox" checked={olderThan.kind !== 'none'} onChange={(e) => set({ filter: { ...cfg.filter, olderThan: e.target.checked ? { kind: 'period', amount: 1, unit: 'months' } : { kind: 'none' } } })} />Nur E-Mails archivieren, die älter sind als</label>
            {olderThan.kind !== 'none' && (
              <div className="col" style={{ paddingLeft: 24 }}>
                <div className="row">
                  <label className="check"><input type="radio" checked={olderThan.kind === 'date'} onChange={() => set({ filter: { ...cfg.filter, olderThan: { kind: 'date', date: Date.now() } } })} />Datum:</label>
                  <DateTimeField label="Archivieren vor" disabled={olderThan.kind !== 'date'} value={new Date(olderThan.kind === 'date' ? olderThan.date : Date.now()).toISOString().slice(0, 10)} onChange={(next) => set({ filter: { ...cfg.filter, olderThan: { kind: 'date', date: new Date(next).getTime() } } })} />
                </div>
                <label className="check">
                  <input type="radio" checked={olderThan.kind === 'period'} onChange={() => set({ filter: { ...cfg.filter, olderThan: { kind: 'period', amount: 1, unit: 'months' } } })} />Zeitraum:
                  <NumberField min={1} style={{ width: 60 }} disabled={olderThan.kind !== 'period'} value={olderThan.kind === 'period' ? olderThan.amount : 1} onChange={(e) => olderThan.kind === 'period' && set({ filter: { ...cfg.filter, olderThan: { ...olderThan, amount: Number(e.target.value) } } })} />
                  <select disabled={olderThan.kind !== 'period'} value={olderThan.kind === 'period' ? olderThan.unit : 'months'} onChange={(e) => olderThan.kind === 'period' && set({ filter: { ...cfg.filter, olderThan: { ...olderThan, unit: e.target.value as 'days' } } })}>
                    <option value="days">Tage</option><option value="months">Monate</option><option value="years">Jahre</option>
                  </select>
                </label>
              </div>
            )}
          </div>
          {cfg.type === 'imap' && cfg.deleteFromSource && (
            <>
              <div className="groupTitle" style={{ marginTop: 14 }}>Löschen</div>
              <label className="check">
                <input type="checkbox" checked={cfg.deleteFromSource.enabled} onChange={(e) => set({ deleteFromSource: { ...cfg.deleteFromSource!, enabled: e.target.checked } })} />
                Archivierte E-Mails im Postfach löschen, wenn älter als
                <NumberField min={0} style={{ width: 70 }} value={cfg.deleteFromSource.olderThanDays} onChange={(e) => set({ deleteFromSource: { ...cfg.deleteFromSource!, olderThanDays: Number(e.target.value) } })} /> Tage
              </label>
              {cfg.deleteFromSource.enabled && <p className="small warn">Achtung: Bei jedem Lauf werden alle E-Mails der gewählten Ordner, die älter als diese Anzahl Tage sind und inhaltsgleich im Archiv liegen, unwiderruflich vom Server entfernt – auch früher archivierte. Markierte E-Mails (Fähnchen) und E-Mails, die nicht im Archiv liegen, bleiben auf dem Server.</p>}
            </>
          )}
        </>
      )}
      {step === 2 && (
        <>
          <div className="section" style={{ fontSize: 14 }}>Profil speichern</div>
          <div className="formGrid">
            <label>Profilname:</label>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            <label>{cfg.type === 'thunderbird' || cfg.type === 'seamonkey' ? 'Präfix der Archivordner:' : 'Archivordner:'}</label>
            <input type="text" value={cfg.targetFolderName} onChange={(e) => set({ targetFolderName: e.target.value })} />
            <div className="full muted small">
              {cfg.type === 'thunderbird' || cfg.type === 'seamonkey'
                ? `Jedes Konto erhält einen eigenen Ordner, z. B. „${cfg.targetFolderName} name@domain.de".`
                : 'Die E-Mails werden unterhalb dieses Ordners in „Eigenes Archiv" abgelegt.'}
            </div>
            <span />
            <label className="check"><input type="checkbox" checked={runNow} onChange={(e) => setRunNow(e.target.checked)} />Archivierung nach dem Speichern starten</label>
          </div>
          {refreshable && (
            <>
              <div className="section" style={{ fontSize: 14 }}>Automatische Aktualisierung</div>
              <ScheduleEditor value={schedule} onChange={setSchedule} label="Postfach automatisch neu abrufen" />
              {schedule.enabled && <p className="small muted">Der Zeitplan lässt sich später über „Zeitplan…" am Profil ändern. Damit er auch bei geschlossenem Fenster läuft, aktivieren Sie unter „Verwaltung → Automatisierung" den Hintergrundbetrieb.</p>}
            </>
          )}
        </>
      )}
      {folderDlg && <SourceFolderDialog cfg={cfg} onClose={(folders) => { if (folders) set({ folders }); setFolderDlg(false) }} />}
    </Dialog>
  )
}

function SourceFolderDialog({ cfg, onClose }: { cfg: ArchiveProfileConfig; onClose: (f?: ArchiveProfileConfig['folders']) => void }): React.JSX.Element {
  const [list, setList] = useState<SourceFolder[] | null>(null)
  const [err, setErr] = useState('')
  const [sel, setSel] = useState(cfg.folders)
  useEffect(() => {
    call<SourceFolder[]>('sources:folders', cfg).then(setList, (e: Error) => setErr(e.message))
  }, [cfg])
  return (
    <Dialog title="Ordner auswählen" onClose={() => onClose()} footer={<><span /><div className="row"><button className="btn primary" onClick={() => onClose(sel)}>OK</button><button className="btn" onClick={() => onClose()}>Abbrechen</button></div></>}>
      <div className="col">
        <label className="check"><input type="radio" checked={sel.mode === 'all'} onChange={() => setSel({ ...sel, mode: 'all' })} />Alle Ordner archivieren</label>
        <label className="check" style={{ paddingLeft: 24 }}><input type="checkbox" disabled={sel.mode !== 'all'} checked={sel.excludeSpecial} onChange={(e) => setSel({ ...sel, excludeSpecial: e.target.checked })} />Entwürfe, Junk, Vorlagen und Papierkorb ausschließen</label>
        <label className="check"><input type="radio" checked={sel.mode === 'selected'} onChange={() => setSel({ ...sel, mode: 'selected', selected: sel.selected.length ? sel.selected : (list ?? []).filter((f) => !f.special).map((f) => f.path) })} />Nur folgende Ordner archivieren:</label>
        <div className="folderBox" style={{ opacity: sel.mode === 'selected' ? 1 : 0.6 }}>
          {err && <div className="error">{err}</div>}
          {!list && !err && <div className="muted">Lade Ordnerliste…</div>}
          {list?.length === 0 && <div className="muted">Keine Ordner gefunden.</div>}
          {list?.map((f) => (
            <label key={f.path} className="check treeRow" style={{ paddingLeft: 4 + (f.path.split('/').length - 1) * 16 }}>
              <input type="checkbox" disabled={sel.mode !== 'selected'} checked={sel.mode === 'all' ? !(sel.excludeSpecial && f.special) : sel.selected.includes(f.path)}
                onChange={(e) => setSel({ ...sel, selected: e.target.checked ? [...sel.selected, f.path] : sel.selected.filter((p) => p !== f.path) })} />
              <Icon name="folder" />{f.name}
            </label>
          ))}
        </div>
      </div>
    </Dialog>
  )
}
