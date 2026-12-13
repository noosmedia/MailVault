import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ExportTargetType, FolderNode, JobProgress, SearchFolder, SearchQuery, UiSettings } from '@shared/types'
import { call, onJobProgress } from './api'
import { applyUi } from './theme'
import { Brand } from './components/Brand'
import { ContextMenuHost } from './components/ContextMenu'
import { ExportWizard, type ExportStart } from './components/ExportWizard'
import { useHeroImage } from './components/HeroBackground'
import { MessageBrowser, type Loader } from './components/MessageBrowser'
import { BackupDialog, PasswordDialog } from './components/SecurityDialogs'
import { TooltipHost } from './components/TooltipHost'
import { Sidebar } from './components/Sidebar'
import { AboutPage } from './pages/AboutPage'
import { AdminPage } from './pages/AdminPage'
import { ArchivePage } from './pages/ArchivePage'
import { ExportPage } from './pages/ExportPage'
import { ResultsPage } from './pages/ResultsPage'
import { SearchPage } from './pages/SearchPage'
import { StartPage } from './pages/StartPage'
import { Ctx, findFolder, type AppCtx, type View } from './state'

function LockScreen({ onUnlocked }: { onUnlocked: () => void }): React.JSX.Element {
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <div className="lock">
      <form className="card" onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        const ok = await call<boolean>('app:unlock', pw)
        setBusy(false)
        if (ok) onUnlocked()
        else setErr('Das Kennwort ist falsch.')
      }}>
        <div className="row"><Brand /><h2 style={{ margin: 0, fontWeight: 400 }}>MailVault ist geschützt</h2></div>
        <span>Bitte geben Sie das Kennwort für Ihr Archiv ein.</span>
        <input type="password" autoFocus value={pw} onChange={(e) => { setPw(e.target.value); setErr('') }} />
        {err && <span className="error">{err}</span>}
        <button className="btn primary" disabled={!pw || busy}>{busy ? 'Prüfe…' : 'Archiv öffnen'}</button>
      </form>
    </div>
  )
}

function JobPanel({ job, onClose }: { job: JobProgress; onClose: () => void }): React.JSX.Element {
  const pct = job.total ? Math.min(100, Math.round((job.current / job.total) * 100)) : 0
  return (
    <div className="job">
      <div className="head"><span>{job.name}</span><button className="link" style={{ color: '#fff' }} onClick={onClose}>{job.running ? 'Ausblenden' : 'Schließen'}</button></div>
      <div className="body">
        <div className="row"><span className="grow">{job.phase}</span><span>{job.newCount.toLocaleString('de-DE')} neu</span></div>
        <div className={`progress${job.running && !job.total ? ' indet' : ''}`}><div style={{ width: `${job.running ? pct : 100}%` }} /></div>
        <div className="log" ref={(el) => { if (el) el.scrollTop = el.scrollHeight }}>{job.log.join('\n')}</div>
        {!!job.queued?.length && <div className="small muted">Danach ({job.queued.length}): {job.queued.join(', ')}</div>}
        {job.running && <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={() => void call('job:cancel')}>{job.queued?.length ? 'Alle abbrechen' : 'Abbrechen'}</button></div>}
      </div>
    </div>
  )
}

function FolderView({ id }: { id: number }): React.JSX.Element {
  const loader = useCallback<Loader>((offset, limit, sort, desc) => call('messages:list', { folderId: id, includeSubfolders: false, sort, desc, offset, limit }), [id])
  return <MessageBrowser loader={loader} reloadKey={`f${id}`} />
}

function SearchResults({ query, keyId }: { query: SearchQuery; keyId: string }): React.JSX.Element {
  const loader = useCallback<Loader>((offset, limit, sort, desc) => call('search:run', query, sort, desc, offset, limit), [query])
  return <MessageBrowser loader={loader} reloadKey={keyId} highlight={query.text} />
}

// Drag handle between archive column and content; double-click restores the default width.
function Splitter({ width, onDone }: { width: number; onDone: (w: number) => void }): React.JSX.Element {
  const [dragging, setDragging] = useState(false)
  return (
    <div className={`splitter${dragging ? ' dragging' : ''}`} data-tip="Ziehen, um die Archivspalte zu verbreitern (Doppelklick: Standardbreite)"
      onDoubleClick={() => { document.documentElement.style.setProperty('--sidebar-w', '270px'); onDone(270) }}
      onMouseDown={(e) => {
        e.preventDefault()
        const startX = e.clientX
        const initial = e.currentTarget.offsetLeft
        let w = width
        setDragging(true)
        document.body.classList.add('resizing')
        const move = (ev: MouseEvent): void => {
          w = Math.max(200, Math.min(700, window.innerWidth - 640, initial + ev.clientX - startX))
          document.documentElement.style.setProperty('--sidebar-w', `${w}px`)
        }
        const up = (): void => {
          window.removeEventListener('mousemove', move)
          window.removeEventListener('mouseup', up)
          document.body.classList.remove('resizing')
          setDragging(false)
          onDone(w)
        }
        window.addEventListener('mousemove', move)
        window.addEventListener('mouseup', up)
      }} />
  )
}

export function App(): React.JSX.Element {
  const [status, setStatus] = useState<{ locked: boolean } | null>(null)
  const [view, setView] = useState<View>({ kind: 'start' })
  const [tree, setTree] = useState<FolderNode | null>(null)
  const [searchFolders, setSearchFolders] = useState<SearchFolder[]>([])
  const [tick, setTick] = useState(0)
  const [job, setJob] = useState<JobProgress | null>(null)
  const [jobVisible, setJobVisible] = useState(false)
  const [exportStart, setExportStart] = useState<ExportStart | null>(null)
  const [pwDlg, setPwDlg] = useState(false)
  const [backupDlg, setBackupDlg] = useState(false)
  const [ui, setUiState] = useState<UiSettings | null>(null)

  const setUi = useCallback((s: UiSettings) => {
    applyUi(s)
    setUiState(s)
  }, [])
  const updateUi = useCallback(async (patch: Partial<UiSettings>) => {
    setUiState((cur) => {
      if (!cur) return cur
      const next = { ...cur, ...patch }
      applyUi(next)
      return next
    })
    setUi(await call<UiSettings>('ui:set', patch))
  }, [setUi])

  useEffect(() => {
    void call<UiSettings>('ui:get').then(setUi)
  }, [setUi])
  useEffect(() => {
    if (ui?.theme !== 'system') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const on = (): void => applyUi(ui)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [ui])

  const refresh = useCallback(() => {
    void call<FolderNode>('folders:tree').then(setTree)
    void call<SearchFolder[]>('searchFolders:list').then(setSearchFolders)
    setTick((t) => t + 1)
  }, [])

  useEffect(() => {
    void call<{ locked: boolean }>('app:status').then(setStatus)
    void call<JobProgress>('job:state').then((j) => { if (j.running) { setJob(j); setJobVisible(true) } })
    return onJobProgress((p) => {
      setJob(p)
      setJobVisible(true)
    })
  }, [])

  useEffect(() => {
    if (status && !status.locked) refresh()
  }, [status, refresh])

  // Refresh tree/counters periodically while a job adds messages, and once when it ends.
  useEffect(() => {
    if (!job) return
    if (!job.running) { refresh(); return }
    const t = setInterval(refresh, 4000)
    return () => clearInterval(t)
  }, [job?.running]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const k = (e: KeyboardEvent): void => {
      if (e.key === 'F5') { e.preventDefault(); refresh() }
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [refresh])

  // Read a custom picture once for the banner, navigation and settings preview.
  const heroImageUrl = useHeroImage(status && !status.locked && ui && (ui.heroMode === 'image' || view.kind === 'admin') ? ui.heroImage : null)
  const ctx = useMemo<AppCtx>(() => ({
    view, go: setView, tree, searchFolders, refresh, tick, job,
    startExport: (folderIds: number[], type: ExportTargetType, preset?: string) => setExportStart({ type, preset, folderIds, adhoc: true }),
    openPassword: () => setPwDlg(true),
    openBackup: () => setBackupDlg(true),
    ui: ui!, heroImageUrl, updateUi, setUi
  }), [view, tree, searchFolders, refresh, tick, job, ui, heroImageUrl, updateUi, setUi])

  if (!status || !ui) return <div className="empty">Starte…</div>
  if (status.locked) return <LockScreen onUnlocked={() => setStatus({ locked: false })} />

  let title = ''
  let body: React.JSX.Element
  switch (view.kind) {
    case 'start': title = 'Startseite'; body = <StartPage />; break
    case 'folder': {
      const f = findFolder(tree, view.id)
      title = f?.name ?? 'Ordner'
      body = <FolderView id={view.id} />
      break
    }
    case 'search': title = 'E-Mails suchen'; body = <SearchPage key={`${view.folderId}-${JSON.stringify(view.query)}`} folderId={view.folderId} initial={view.query} />; break
    case 'searchResults': title = view.title; body = <SearchResults query={view.query} keyId={JSON.stringify(view.query)} />; break
    case 'searchFolder': {
      const sf = searchFolders.find((s) => s.id === view.id)
      title = sf?.name ?? 'Suchordner'
      body = sf ? <SearchResults query={sf.query} keyId={`sf${sf.id}-${JSON.stringify(sf.query)}`} /> : <div className="empty">Suchordner nicht gefunden.</div>
      break
    }
    case 'archive': title = 'E-Mails archivieren'; body = <ArchivePage />; break
    case 'export': title = 'E-Mails exportieren'; body = <ExportPage />; break
    case 'results': title = 'Letzte Ergebnisse'; body = <ResultsPage key={view.profileId ?? 0} profileId={view.profileId} />; break
    case 'admin': title = 'Verwaltung'; body = <AdminPage />; break
    case 'about': title = 'Über MailVault'; body = <AboutPage />; break
  }

  return (
    <Ctx.Provider value={ctx}>
      <div className="app">
        <Sidebar />
        <Splitter width={ui.sidebarWidth} onDone={(w) => void updateUi({ sidebarWidth: w })} />
        <main className="main">
          <div className="paneTitle"><span>{title}</span>{job?.running && !jobVisible && <button className="link small" onClick={() => setJobVisible(true)}>⏳ {job.name}</button>}</div>
          <div className="mainBody">{body}</div>
        </main>
        <div className="statusbar"><span className="row"><Brand size={16} />MailVault</span><span>{job?.running ? `${job.name}: ${job.phase}` : ''}</span></div>
      </div>
      {job && jobVisible && <JobPanel job={job} onClose={() => setJobVisible(false)} />}
      {exportStart && <ExportWizard start={exportStart} onClose={(id, run) => { setExportStart(null); if (id && run) void call('profiles:run', id) }} />}
      {pwDlg && <PasswordDialog onClose={() => setPwDlg(false)} />}
      {backupDlg && <BackupDialog onClose={() => setBackupDlg(false)} onRestored={(locked) => { setStatus({ locked }); refresh() }} />}
      <ContextMenuHost />
      <TooltipHost />
    </Ctx.Provider>
  )
}
