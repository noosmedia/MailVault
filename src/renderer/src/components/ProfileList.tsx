import { useEffect, useState } from 'react'
import type { ArchiveProfileConfig, ExportProfileConfig, Profile } from '@shared/types'
import { describeSchedule } from '@shared/schedule'
import { call, fmtDate, STATUS_LABEL } from '../api'
import { useApp } from '../state'
import { folderSummary, sourceSummary } from './ArchiveWizard'
import { showMenu } from './ContextMenu'
import { alertDialog, confirmDialog, guard, promptDialog } from './Dialog'
import { exportSummary } from './ExportWizard'
import { Icon } from './Icon'
import { ScheduleDialog } from './ScheduleDialog'

// Profile table + detail panel, shared by "E-Mails archivieren" and "E-Mails exportieren".
export function ProfileList({ kind, onEdit, reload }: { kind: Profile['kind']; onEdit: (p: Profile) => void; reload: number }): React.JSX.Element {
  const { go, job, tick } = useApp()
  const [list, setList] = useState<Profile[]>([])
  const [sel, setSel] = useState<number | null>(null)
  const [scheduling, setScheduling] = useState<Profile | null>(null)
  const load = (): void => void call<Profile[]>('profiles:list', kind).then(setList)
  useEffect(load, [kind, reload, tick, job?.running, job?.queued?.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const p = list.find((x) => x.id === sel) ?? null
  const isRunning = (q: Profile): boolean => !!job?.running && job.profileId === q.id
  const isQueued = (q: Profile): boolean => !!job?.queued?.includes(q.name)
  const run = (id: number): void => void guard(() => call('profiles:run', id))
  const commands = (q: Profile): Parameters<typeof showMenu>[1] => [
    { label: 'Starten', disabled: isRunning(q) || isQueued(q), onClick: () => run(q.id) },
    { label: 'Zeitplan…', onClick: () => setScheduling(q) },
    { sep: true },
    { label: 'Verknüpfung auf Desktop erstellen', onClick: () => void guard(async () => { await alertDialog(`Verknüpfung erstellt:\n${await call<string>('profiles:shortcut', q.id)}`) }) },
    { sep: true },
    { label: 'Kopieren (Duplikat anlegen)', onClick: () => void guard(async () => { setSel(await call<number>('profiles:duplicate', q.id)); load() }) },
    { label: 'Löschen', danger: true, onClick: () => void guard(async () => {
      if (await confirmDialog(`Profil „${q.name}" löschen?${kind === 'archive' ? '\nBereits archivierte E-Mails bleiben erhalten.' : ''}`)) { await call('profiles:delete', q.id); setSel(null); load() }
    }) },
    { sep: true },
    { label: 'Umbenennen…', onClick: () => void guard(async () => {
      const n = await promptDialog('Profil umbenennen', q.name)
      if (n) { await call('profiles:rename', q.id, n); load() }
    }) },
    { label: 'Eigenschaften', onClick: () => onEdit(q) }
  ]
  const status = (q: Profile): string => (isRunning(q) ? `Wird ausgeführt: ${job!.phase}` : isQueued(q) ? 'Wartet in der Warteschlange' : 'Wird nicht ausgeführt')

  return (
    <div className="profiles">
      <div className="col">
        <div className="tableWrap grow">
          <table className="grid">
            <thead><tr><th style={{ width: '38%' }}>Profilname</th><th>Letzte Ausführung</th><th>Letztes Ergebnis</th><th>Nächste Ausführung</th></tr></thead>
            <tbody>
              {list.map((q) => (
                <tr key={q.id} className={q.id === sel ? 'sel' : ''} onClick={() => setSel(q.id)} onDoubleClick={() => onEdit(q)} onContextMenu={(e) => { setSel(q.id); showMenu(e, commands(q)) }}>
                  <td>{q.name}{isRunning(q) ? ' ⏳' : isQueued(q) ? ' ⌛' : ''}</td>
                  <td>{q.lastRun ? fmtDate(q.lastRun) : ''}</td>
                  <td>{q.lastResult ? STATUS_LABEL[q.lastResult] : ''}</td>
                  <td data-tip={describeSchedule(q.schedule)}>{q.schedule?.enabled && q.nextRun ? fmtDate(q.nextRun) : ''}</td>
                </tr>
              ))}
              {!list.length && <tr><td colSpan={4} className="muted">Noch keine Profile vorhanden. Legen Sie oben ein Profil an.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn small" aria-label="Duplizieren" data-tip="Duplizieren" disabled={!p} onClick={() => p && void guard(async () => { setSel(await call<number>('profiles:duplicate', p.id)); load() })}><Icon name="copy" size={14} /></button>
          <button className="btn small" aria-label="Aktualisieren" data-tip="Aktualisieren" onClick={load}><Icon name="refresh" size={14} /></button>
        </div>
      </div>
      <div className="detail">
        {p ? (
          <>
            <h3>{p.name}</h3>
            <div className="sub">Zusammenfassung</div>
            <div className="small">
              <div className="row"><Icon name="server" size={14} /><span style={{ wordBreak: 'break-all' }}>{kind === 'archive' ? sourceSummary(p.config as ArchiveProfileConfig) : exportSummary(p.config as ExportProfileConfig)}</span></div>
              {kind === 'archive' && <div className="row" style={{ marginTop: 4 }}><Icon name="folder" size={14} /><span>{folderSummary(p.config as ArchiveProfileConfig)}</span></div>}
            </div>
            <div className="row">
              <button className="btn grow" onClick={() => onEdit(p)}>Eigenschaften…</button>
              <button className="btn" onClick={(e) => showMenu(e, commands(p))}>Befehle ▾</button>
            </div>
            <div className="sub">Aktueller Status</div>
            <div className="small">{status(p)}</div>
            <button className="btn" disabled={isRunning(p) || isQueued(p)} onClick={() => run(p.id)}>{job?.running && !isRunning(p) ? 'In Warteschlange stellen' : 'Starten'}</button>
            <div className="sub">Zeitplan</div>
            <div className="small">
              {describeSchedule(p.schedule)}
              {p.schedule?.enabled && p.nextRun ? <div className="muted">Nächste Ausführung: {fmtDate(p.nextRun)}</div> : null}
            </div>
            <button className="btn" onClick={() => setScheduling(p)}>Zeitplan…</button>
            <div className="sub">Letzte Ausführung</div>
            <div className="small">{p.lastRun ? `${fmtDate(p.lastRun)} – ${STATUS_LABEL[p.lastResult ?? 'success']}` : 'Das Profil wurde noch nie ausgeführt.'}</div>
            <button className="btn" onClick={() => go({ kind: 'results', profileId: p.id })}>Alle Ergebnisse…</button>
          </>
        ) : <div className="muted small">Wählen Sie ein Profil aus.</div>}
      </div>
      {scheduling && (
        <ScheduleDialog title={scheduling.name} initial={scheduling.schedule} onSave={(s) => call('profiles:schedule', scheduling.id, s)}
          onClose={(changed) => { setScheduling(null); if (changed) load() }} />
      )}
    </div>
  )
}
