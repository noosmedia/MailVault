import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type ComponentProps } from 'react'
import { Icon } from './Icon'

type FieldProps = { value: string; disabled?: boolean; onChange: (value: string) => void }
type Close = () => void

// The top layer keeps pickers visible inside scrollable forms and modal dialogs.
function Picker({ label, button, disabled, children }: {
  label: string; button: ReactNode; disabled?: boolean; children: (close: Close) => ReactNode
}): React.JSX.Element {
  const id = useId()
  const anchor = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const close = (): void => {
    panel.current?.hidePopover()
    anchor.current?.focus({ preventScroll: true })
  }
  useLayoutEffect(() => {
    if (!open) return
    const box = panel.current!
    const place = (): void => {
      const r = anchor.current!.getBoundingClientRect()
      const h = box.offsetHeight
      const top = r.bottom + 6 + h <= innerHeight - 8 ? r.bottom + 6 : r.top - h - 6
      box.style.top = Math.max(8, Math.min(top, innerHeight - h - 8)) + 'px'
      box.style.left = Math.max(8, Math.min(r.right - box.offsetWidth, innerWidth - box.offsetWidth - 8)) + 'px'
    }
    place()
    box.querySelector<HTMLElement>('[data-initial]')?.focus({ preventScroll: true })
    const observer = new ResizeObserver(place)
    observer.observe(box)
    const hide = (e: Event): void => { if (!box.contains(e.target as Node)) box.hidePopover() }
    window.addEventListener('scroll', hide, true)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', place)
    }
  }, [open])
  return (
    <>
      <button ref={anchor} type="button" className="pickerButton" aria-label={label} aria-haspopup="dialog"
        popoverTarget={id} disabled={disabled}>{button}</button>
      <div id={id} ref={panel} className="fieldPopup" popover="auto" role="dialog" aria-label={label}
        onToggle={e => setOpen(e.currentTarget.matches(':popover-open'))}
        onKeyDown={e => {
          if (e.key === 'Escape' && !e.currentTarget.querySelector('select:open')) {
            e.preventDefault()
            e.stopPropagation()
            close()
          }
          if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault()
        }}>
        {open && children(close)}
      </div>
    </>
  )
}

const pad = (v: number): string => String(v).padStart(2, '0')
const iso = (date: Date): string => date.toISOString().slice(0, 10)
const german = (value: string): string => value.split('-').reverse().join('.')
const months = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
const day = 86400000

function Calendar({ value, onChange }: FieldProps): React.JSX.Element {
  // Date-only values stay in UTC, independent of DST. "Heute" uses the local day.
  const now = new Date()
  const today = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-')
  const [cursor, setCursor] = useState(() => new Date(value || today))
  const year = cursor.getUTCFullYear()
  const month = cursor.getUTCMonth()
  const first = new Date(cursor)
  first.setUTCDate(1)
  const start = first.getTime() - (first.getUTCDay() + 6) % 7 * day
  const grid = useRef<HTMLDivElement>(null)
  const move = (date: Date): void => {
    if (date.getUTCFullYear() >= 1 && date.getUTCFullYear() <= 9999) setCursor(date)
  }
  const jump = (y: number, m: number): void => {
    const next = new Date(first)
    next.setUTCFullYear(y, m + 1, 0)
    next.setUTCDate(Math.min(cursor.getUTCDate(), next.getUTCDate()))
    move(next)
  }
  return (
    <div className="calendar">
      <div className="calendarHead">
        <button type="button" aria-label="Vorheriger Monat" onClick={() => jump(year, month - 1)}><Icon name="arrow" /></button>
        <select aria-label="Monat" value={month} onChange={e => jump(year, Number(e.target.value))}>
          {months.map((m, i) => <option key={m} value={i}>{m}</option>)}
        </select>
        <input key={year} aria-label="Jahr" type="number" defaultValue={year} min={1} max={9999}
          onBlur={e => {
            if (e.target.value && e.target.validity.valid) jump(Number(e.target.value), month)
            else e.target.value = String(year)
          }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } }} />
        <button type="button" aria-label="Nächster Monat" onClick={() => jump(year, month + 1)}><Icon name="arrow" /></button>
      </div>
      <div className="calendarGrid" ref={grid} onKeyDown={e => {
        if (e.key === 'Enter') {
          e.preventDefault()
          onChange(iso(cursor))
          return
        }
        const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
        if (offsets[e.key]) move(new Date(cursor.getTime() + offsets[e.key] * day))
        else if (e.key === 'PageDown' || e.key === 'PageUp') jump(year, month + (e.key === 'PageUp' ? -1 : 1))
        else return
        e.preventDefault()
        requestAnimationFrame(() => grid.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus())
      }}>
        {['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map(d => <span key={d}>{d}</span>)}
        {Array.from({ length: 42 }, (_, i) => {
          const date = new Date(start + i * day)
          const key = iso(date)
          const focused = key === iso(cursor)
          return <button type="button" key={i} aria-label={german(key)} aria-pressed={key === value}
            disabled={date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999}
            className={date.getUTCMonth() === month ? '' : 'outside'} aria-current={key === today ? 'date' : undefined}
            tabIndex={focused ? 0 : -1} data-initial={focused || undefined} onClick={() => onChange(key)}>{date.getUTCDate()}</button>
        })}
      </div>
      <button type="button" className="today" onClick={() => onChange(today)}>Heute · {german(today)}</button>
    </div>
  )
}

function Clock({ value, onChange }: FieldProps): React.JSX.Element {
  const [time, setTime] = useState(value || '00:00')
  const [hours, minutes] = time.split(':')
  return (
    <div className="clockPicker">
      <div className="row">
        <select data-initial aria-label="Stunden" value={hours} onChange={e => setTime(e.target.value + ':' + minutes)}>
          {Array.from({ length: 24 }, (_, i) => <option key={i}>{pad(i)}</option>)}
        </select>
        <b>:</b>
        <select aria-label="Minuten" value={minutes} onChange={e => setTime(hours + ':' + e.target.value)}>
          {Array.from({ length: 60 }, (_, i) => <option key={i}>{pad(i)}</option>)}
        </select>
      </div>
      <button type="button" className="btn primary" onClick={() => onChange(time)}>Übernehmen</button>
    </div>
  )
}

export function DateTimeField({ value, disabled, onChange, time = false, label }: FieldProps & {
  label: string; time?: boolean
}): React.JSX.Element {
  const [draft, setDraft] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)
  useEffect(() => {
    if (!invalid) return
    const reset = window.setTimeout(() => setInvalid(false), 3000)
    return () => clearTimeout(reset)
  }, [invalid])
  const commit = (): void => {
    if (draft === null) return
    const parts = draft.trim().split(time ? ':' : '.')
    const next = time ? parts.map(v => v.padStart(2, '0')).join(':') : parts.reverse().map((v, i) => i ? v.padStart(2, '0') : v).join('-')
    const valid = time ? /^([01]\d|2[0-3]):[0-5]\d$/.test(next)
      : /^\d{4}-\d{2}-\d{2}$/.test(next) && !next.startsWith('0000') && Number.isFinite(Date.parse(next)) && iso(new Date(next)) === next
    if (!valid || !parts.every(p => /^\d+$/.test(p))) {
      setDraft(null)
      setInvalid(true)
      return
    }
    setInvalid(false)
    if (next !== value) onChange(next)
    setDraft(null)
  }
  const Popup = time ? Clock : Calendar
  return (
    <span className={time ? 'dateField timeField' : 'dateField'}>
      <input type="text" aria-label={label} placeholder={time ? 'hh:mm' : 'TT.MM.JJJJ'} disabled={disabled}
        aria-invalid={invalid} value={draft ?? (time ? value : german(value))}
        onChange={e => { setInvalid(false); setDraft(e.target.value) }} onBlur={commit}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); commit() }
          if (e.key === 'Escape' && draft !== null) { e.stopPropagation(); setDraft(null); setInvalid(false) }
          if (e.key === 'ArrowDown' && e.altKey) {
            e.preventDefault()
            e.currentTarget.blur()
            e.currentTarget.parentElement?.querySelector('button')?.click()
          }
        }} />
      {invalid && <span className="fieldError" role="alert">{time ? 'Uhrzeit als hh:mm' : 'Datum als TT.MM.JJJJ'} · Wert zurückgesetzt</span>}
      <Picker label={time ? 'Uhrzeit auswählen' : 'Kalender öffnen'} button={<Icon name={time ? 'clock' : 'calendar'} size={17} />} disabled={disabled}>
        {close => <Popup value={value} onChange={next => { setDraft(null); setInvalid(false); onChange(next); close() }} />}
      </Picker>
    </span>
  )
}

export function NumberField(props: ComponentProps<'input'>): React.JSX.Element {
  const ref = useRef<HTMLInputElement>(null)
  const step = (direction: number): void => {
    const input = ref.current!
    input.focus({ preventScroll: true })
    input.stepUp(direction)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  return (
    <span className="numberField">
      <input {...props} type="number" ref={ref} />
      {[1, -1].map(direction => (
        <button key={direction} type="button" disabled={props.disabled} tabIndex={-1}
          aria-label={direction === 1 ? 'Erhöhen' : 'Verringern'} onMouseDown={e => e.preventDefault()}
          onClick={() => step(direction)}><Icon name="arrow" size={11} /></button>
      ))}
    </span>
  )
}

function ColorEditor({ value, onChange }: FieldProps): React.JSX.Element {
  const [hex, setHex] = useState(value)
  const valid = /^#[0-9a-f]{6}$/i.test(hex)
  const color = valid ? hex : value
  return (
    <div className="colorEditor">
      <div className="row">
        <span className="colorSample" style={{ background: color }} />
        <input data-initial type="text" aria-label="Hex-Farbwert" value={hex} maxLength={7} aria-invalid={!valid}
          onChange={e => setHex(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && valid) onChange(color) }} />
      </div>
      {['Rot', 'Grün', 'Blau'].map((name, i) => {
        const index = 1 + i * 2
        const part = parseInt(color.slice(index, index + 2), 16)
        const replace = (v: string): string => color.slice(0, index) + v + color.slice(index + 2)
        return <label key={name}>{name}
          <input type="range" min="0" max="255" value={part} style={{ background: `linear-gradient(90deg, ${replace('00')}, ${replace('ff')})` }}
            onChange={e => setHex(replace(Number(e.target.value).toString(16).padStart(2, '0')))} />
          {part}
        </label>
      })}
      <button type="button" className="btn primary" disabled={!valid} onClick={() => onChange(color)}>Übernehmen</button>
    </div>
  )
}

export function ColorField({ value, onChange }: FieldProps): React.JSX.Element {
  return (
    <Picker label="Eigene Farbe wählen" button={<><span className="colorSample" style={{ background: value }} />Eigene Farbe</>}>
      {close => <ColorEditor value={value} onChange={next => { onChange(next); close() }} />}
    </Picker>
  )
}
