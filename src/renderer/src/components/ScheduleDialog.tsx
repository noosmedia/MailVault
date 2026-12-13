import { DateTimeField, NumberField } from './Pickers'
import { useEffect, useState } from 'react'
import type { Schedule } from '@shared/types'
import { describeSchedule, nextRunAfter } from '@shared/schedule'
import { call, fmtDate } from '../api'
import { Dialog, guard } from './Dialog'
import { Icon } from './Icon'

const DAYS: [number, string][] = [[1, 'Mo'], [2, 'Di'], [3, 'Mi'], [4, 'Do'], [5, 'Fr'], [6, 'Sa'], [0, 'So']]
const UNITS = { minutes: 1, hours: 60, days: 1440 } as const
type Unit = keyof typeof UNITS

export const DEFAULT_SCHEDULE: Schedule = { enabled: false, kind: 'interval', minutes: 60 }

function splitInterval(minutes: number): { amount: number; unit: Unit } {
  if (minutes % 1440 === 0) return { amount: minutes / 1440, unit: 'days' }
  if (minutes % 60 === 0) return { amount: minutes / 60, unit: 'hours' }
  return { amount: minutes, unit: 'minutes' }
}

export function scheduleValid(s: Schedule): boolean {
  if (!s.enabled) return true
  if (s.kind === 'interval' && s.minutes < 5) return false
  return nextRunAfter(s, Date.now()) !== null
}

// Controlled editor for one schedule; keeps interval and fixed-time settings while switching.
export function ScheduleEditor({ value, onChange, label = 'Automatisch aktualisieren' }: { value: Schedule; onChange: (s: Schedule) => void; label?: string }): React.JSX.Element {
  const iv = splitInterval(value.kind === 'interval' ? value.minutes : 60)
  const [amount, setAmount] = useState(iv.amount)
  const [unit, setUnit] = useState<Unit>(iv.unit)
  const [times, setTimes] = useState<string[]>(value.kind === 'daily' ? value.times : ['08:00'])
  const [days, setDays] = useState<number[]>(value.kind === 'daily' ? value.days : [0, 1, 2, 3, 4, 5, 6])

  const emit = (patch: { enabled?: boolean; kind?: Schedule['kind']; amount?: number; unit?: Unit; times?: string[]; days?: number[] }): void => {
    const enabled = patch.enabled ?? value.enabled
    const kind = patch.kind ?? value.kind
    const a = patch.amount ?? amount
    const u = patch.unit ?? unit
    const t = patch.times ?? times
    const d = patch.days ?? days
    onChange(kind === 'interval'
      ? { enabled, kind, minutes: Math.max(1, Math.round(a * UNITS[u])) }
      : { enabled, kind, times: [...new Set(t.filter(Boolean))], days: d })
  }
  const on = value.enabled
  const next = nextRunAfter(value, Date.now())
  const tooShort = value.kind === 'interval' && value.minutes < 5

  return (
    <div className="col">
      <label className="check"><input type="checkbox" checked={on} onChange={(e) => emit({ enabled: e.target.checked })} />{label}</label>
      <div className="col" style={{ paddingLeft: 24, opacity: on ? 1 : 0.55 }}>
        <label className="check">
          <input type="radio" disabled={!on} checked={value.kind === 'interval'} onChange={() => emit({ kind: 'interval' })} />Alle
          <NumberField min={1} style={{ width: 70 }} disabled={!on || value.kind !== 'interval'} value={amount}
            onChange={(e) => { setAmount(Number(e.target.value)); emit({ amount: Number(e.target.value) }) }} />
          <select disabled={!on || value.kind !== 'interval'} value={unit} onChange={(e) => { setUnit(e.target.value as Unit); emit({ unit: e.target.value as Unit }) }}>
            <option value="minutes">Minuten</option>
            <option value="hours">Stunden</option>
            <option value="days">Tage</option>
          </select>
        </label>
        {on && tooShort && <span className="small error">Das kürzeste Intervall ist 5 Minuten.</span>}
        <label className="check"><input type="radio" disabled={!on} checked={value.kind === 'daily'} onChange={() => emit({ kind: 'daily' })} />Zu festen Uhrzeiten:</label>
        {value.kind === 'daily' && (
          <div className="col" style={{ paddingLeft: 24 }}>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              {times.map((t, i) => (
                <span key={i} className="row" style={{ gap: 2 }}>
                  <DateTimeField time label="Uhrzeit" disabled={!on} value={t} onChange={(next) => { const n = times.map((x, j) => (j === i ? next : x)); setTimes(n); emit({ times: n }) }} />
                  {times.length > 1 && <button className="btn small" disabled={!on} aria-label="Uhrzeit entfernen" data-tip="Uhrzeit entfernen" onClick={() => { const n = times.filter((_, j) => j !== i); setTimes(n); emit({ times: n }) }}>×</button>}
                </span>
              ))}
              <button className="btn small" disabled={!on} onClick={() => { const n = [...times, '18:00']; setTimes(n); emit({ times: n }) }}>+ Uhrzeit</button>
            </div>
            <div className="row" style={{ flexWrap: 'wrap', gap: '4px 14px' }}>
              {DAYS.map(([d, l]) => (
                <label key={d} className="check"><input type="checkbox" disabled={!on} checked={days.includes(d)}
                  onChange={(e) => { const n = e.target.checked ? [...days, d] : days.filter((x) => x !== d); setDays(n); emit({ days: n }) }} />{l}</label>
              ))}
            </div>
          </div>
        )}
      </div>
      {on && (
        <div className="small">
          <b>{describeSchedule(value)}</b>
          <span className="muted"> · nächste Ausführung: {next ? fmtDate(next) : '—'}</span>
        </div>
      )}
    </div>
  )
}

export function BackgroundOption(): React.JSX.Element {
  const [background, setBackground] = useState(false)
  useEffect(() => {
    void call<boolean>('settings:background').then(setBackground)
  }, [])
  return (
    <>
      <div className="groupTitle" style={{ marginTop: 12 }}>Hintergrundbetrieb</div>
      <span className="small">Zeitpläne werden ausgeführt, solange MailVault läuft. Verpasste Termine werden beim nächsten Start einmal nachgeholt.</span>
      <label className="check"><input type="checkbox" checked={background} onChange={(e) => void guard(async () => setBackground(await call<boolean>('settings:background', e.target.checked)))} />Beim Schließen des Fensters im Infobereich weiterlaufen</label>
    </>
  )
}

export function ScheduleDialog({ title, initial, onSave, onClose }: {
  title: string
  initial: Schedule | null
  onSave: (s: Schedule | null) => Promise<unknown>
  onClose: (changed: boolean) => void
}): React.JSX.Element {
  const [value, setValue] = useState<Schedule>(initial ?? { ...DEFAULT_SCHEDULE, enabled: true })
  const save = (s: Schedule | null): void => void guard(async () => {
    await onSave(s)
    onClose(true)
  })
  return (
    <Dialog title="Zeitplan" onClose={() => onClose(false)} footer={
      <>
        <button className="btn danger" disabled={!initial} onClick={() => save(null)}>Zeitplan entfernen</button>
        <div className="row">
          <button className="btn" onClick={() => onClose(false)}>Abbrechen</button>
          <button className="btn primary" disabled={!scheduleValid(value)} onClick={() => save(value)}>OK</button>
        </div>
      </>
    }>
      <h2><Icon name="refresh" size={28} />{title}</h2>
      <div className="col">
        <ScheduleEditor value={value} onChange={setValue} />
        <BackgroundOption />
      </div>
    </Dialog>
  )
}
