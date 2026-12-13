import type { ArchiveSourceType, Schedule } from './types'

// Sources whose content changes over time; one-off file imports (EML, PST, MBOX) are not
// part of "Alle Postfächer aktualisieren" and get no schedule in the wizard.
export const REFRESHABLE: ArchiveSourceType[] = ['imap', 'pop3', 'thunderbird', 'seamonkey', 'wlm']

const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']

// Next run strictly after `after` (epoch ms), or null if the schedule can never fire.
export function nextRunAfter(s: Schedule, after: number): number | null {
  if (!s.enabled) return null
  if (s.kind === 'interval') return s.minutes > 0 ? after + s.minutes * 60000 : null
  const times = s.times.map((t) => t.split(':').map(Number)).filter(([h, m]) => h >= 0 && h < 24 && m >= 0 && m < 60).sort((a, b) => a[0] - b[0] || a[1] - b[1])
  if (!times.length || !s.days.length) return null
  const base = new Date(after)
  for (let d = 0; d <= 7; d++) {
    const day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + d)
    if (!s.days.includes(day.getDay())) continue
    for (const [h, m] of times) {
      const t = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).getTime()
      if (t > after) return t
    }
  }
  return null
}

export function describeSchedule(s: Schedule | null): string {
  if (!s || !s.enabled) return 'Kein Zeitplan'
  if (s.kind === 'interval') {
    const m = s.minutes
    if (m % 1440 === 0) return m === 1440 ? 'Alle 24 Stunden' : `Alle ${m / 1440} Tage`
    if (m % 60 === 0) return m === 60 ? 'Stündlich' : `Alle ${m / 60} Stunden`
    return `Alle ${m} Minuten`
  }
  const days = s.days.length === 7 ? 'täglich' : [...s.days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => WEEKDAYS[d]).join(', ')
  return `${days} um ${[...s.times].sort().join(', ')} Uhr`
}
