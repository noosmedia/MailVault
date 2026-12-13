import { DateTimeField, NumberField } from '../components/Pickers'
import { useEffect, useState } from 'react'
import type { JobResult, Profile, ResultStatus } from '@shared/types'
import { call, fmtDate, fmtNum, STATUS_LABEL } from '../api'
import { Dialog } from '../components/Dialog'
import { Icon } from '../components/Icon'
import { useApp } from '../state'

const DAY = 86400000
type Range = 'today' | 'week' | 'month' | 'all' | 'custom'

function startOfDay(ms: number): number {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export function ResultsPage({ profileId }: { profileId?: number }): React.JSX.Element {
  const { tick } = useApp()
  const [retention, setRetention] = useState(90)
  const [range, setRange] = useState<Range>(profileId ? 'all' : 'today')
  const [from, setFrom] = useState(startOfDay(Date.now()))
  const [to, setTo] = useState(Date.now())
  const [profile, setProfile] = useState<number | null>(profileId ?? null)
  const [status, setStatus] = useState<ResultStatus | 'all'>('all')
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [rows, setRows] = useState<JobResult[]>([])
  const [sel, setSel] = useState<JobResult | null>(null)
  const [detail, setDetail] = useState<JobResult | null>(null)

  const bounds = (): [number, number] => {
    const now = Date.now()
    if (range === 'today') return [startOfDay(now), now]
    if (range === 'week') return [startOfDay(now - 6 * DAY), now]
    if (range === 'month') return [startOfDay(now - 29 * DAY), now]
    if (range === 'all') return [0, now]
    return [from, to + DAY - 1]
  }
  const load = (): void => {
    const [f, t] = bounds()
    void call<JobResult[]>('results:list', { from: f, to: t, profileId: profile, status }).then(setRows)
  }

  useEffect(() => {
    void call<number>('results:retention').then(setRetention)
    void Promise.all([call<Profile[]>('profiles:list', 'archive'), call<Profile[]>('profiles:list', 'export')]).then(([a, e]) => setProfiles([...a, ...e]))
  }, [])
  useEffect(load, [tick, range, profile, status]) // eslint-disable-line react-hooks/exhaustive-deps

  const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 10)
  return (
    <div className="page">
      <div className="intro">
        <Icon name="results" size={48} className="bigIcon" />
        <div>Die letzten Archivierungs-, Export- und Wartungsergebnisse werden auf dieser Seite angezeigt.</div>
      </div>
      <div className="section">Ergebnisse aufbewahren</div>
      <div className="row" style={{ paddingLeft: 24 }}>
        <span>Ergebnisse mindestens aufbewahren:</span>
        <NumberField min={1} style={{ width: 70 }} value={retention} onChange={(e) => setRetention(Number(e.target.value))} onBlur={() => void call('results:retention', Math.max(1, retention))} />
        <span>Tage</span>
      </div>
      <div className="section">Letzte Ergebnisse</div>
      <div className="row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
        <select value={range} onChange={(e) => setRange(e.target.value as Range)}>
          <option value="today">Heute</option>
          <option value="week">Letzte 7 Tage</option>
          <option value="month">Letzte 30 Tage</option>
          <option value="all">Alle</option>
          <option value="custom">Benutzerdefiniert</option>
        </select>
        <DateTimeField label="Von" disabled={range !== 'custom'} value={iso(from)} onChange={(next) => setFrom(new Date(next).getTime())} />
        <span>bis</span>
        <DateTimeField label="Bis" disabled={range !== 'custom'} value={iso(to)} onChange={(next) => setTo(new Date(next).getTime())} />
        <select value={profile ?? ''} onChange={(e) => setProfile(e.target.value ? Number(e.target.value) : null)}>
          <option value="">Alle Profile</option>
          {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value as ResultStatus | 'all')}>
          <option value="all">Alle Ergebnisse</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button className="btn" onClick={load}>Ergebnisse anzeigen</button>
      </div>
      <div className="tableWrap fill">
        <table className="grid">
          <thead><tr><th>Name</th><th>Ergebnis</th><th style={{ textAlign: 'right' }}>Neu</th><th>Startzeit</th><th>Endzeit</th><th>Rechnername</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={sel?.id === r.id ? 'sel' : ''} onClick={() => setSel(r)} onDoubleClick={() => setDetail(r)}>
                <td>{r.name}</td>
                <td className={sel?.id === r.id ? '' : r.status === 'success' ? 'ok' : r.status === 'warning' ? 'warn' : 'error'}>{STATUS_LABEL[r.status]}</td>
                <td style={{ textAlign: 'right' }}>{fmtNum(r.newCount)}</td>
                <td>{fmtDate(r.started)}</td>
                <td>{fmtDate(r.ended)}</td>
                <td>{r.host}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="muted">Keine Ergebnisse im gewählten Zeitraum.</td></tr>}
          </tbody>
        </table>
      </div>
      {sel && <p><button className="btn" onClick={() => setDetail(sel)}>Details…</button></p>}
      {detail && <Dialog title={detail.name} wide onClose={() => setDetail(null)}><div className="log" style={{ height: 420 }}>{detail.log}</div></Dialog>}
    </div>
  )
}
