import type { ArchiveProfileConfig, Schedule } from '@shared/types'
import { nextRunAfter, REFRESHABLE } from '@shared/schedule'
import type { Archive } from './archive'
import type { JobRunner } from './jobs'

// Runs profiles one after another. Manual starts, "alle aktualisieren", scheduled runs and
// desktop shortcuts all go through here, so a busy archive never rejects a run.
export class ProfileQueue {
  private waiting: { id: number; name: string }[] = []
  private pumping = false

  constructor(private archive: Archive, private jobs: JobRunner, private onChange: () => void) {}

  get names(): string[] {
    return this.waiting.map((w) => w.name)
  }

  add(ids: number[]): number {
    let added = 0
    for (const id of ids) {
      if (this.waiting.some((w) => w.id === id) || (this.jobs.busy && this.jobs.state.profileId === id)) continue
      const p = this.archive.store.profile(id)
      if (!p) continue
      this.waiting.push({ id, name: p.name })
      added++
    }
    if (added) this.onChange()
    void this.pump()
    return added
  }

  refreshableIds(): number[] {
    return this.archive.store.profiles('archive').filter((p) => REFRESHABLE.includes((p.config as ArchiveProfileConfig).type)).map((p) => p.id)
  }

  clear(): void {
    this.waiting = []
    this.onChange()
  }

  async pump(): Promise<void> {
    if (this.pumping) return
    this.pumping = true
    try {
      while (this.waiting.length && !this.jobs.busy && this.archive.isOpen) {
        const { id } = this.waiting.shift()!
        this.onChange()
        const p = this.archive.store.profile(id)
        if (!p) continue
        await (p.kind === 'archive' ? this.jobs.runArchiveProfile(p) : this.jobs.runExportProfile(p)).catch(() => undefined)
      }
    } finally {
      this.pumping = false
    }
  }

  // Schedule for "Alle Postfächer aktualisieren", kept in the archive's meta table.
  allSchedule(): { schedule: Schedule | null; nextRun: number | null } {
    const raw = this.archive.store.getMeta('allSchedule')
    const next = Number(this.archive.store.getMeta('allNextRun'))
    return { schedule: raw ? (JSON.parse(raw) as Schedule) : null, nextRun: next || null }
  }

  setAllSchedule(s: Schedule | null, now = Date.now()): number | null {
    const next = s ? nextRunAfter(s, now) : null
    this.archive.store.setMeta('allSchedule', s ? JSON.stringify(s) : '')
    this.archive.store.setMeta('allNextRun', next ? String(next) : '')
    return next
  }

  // Called periodically: queues every profile whose scheduled time has come. A time missed
  // while the app was closed fires once at the next start.
  tick(now = Date.now()): void {
    if (!this.archive.isOpen) return
    const all = this.allSchedule()
    if (all.schedule?.enabled && all.nextRun !== null && all.nextRun <= now) {
      this.archive.store.setMeta('allNextRun', String(nextRunAfter(all.schedule, now) ?? ''))
      this.add(this.refreshableIds())
    }
    const due: number[] = []
    for (const p of this.archive.store.profiles()) {
      if (!p.schedule?.enabled || p.nextRun === null || p.nextRun > now) continue
      this.archive.store.setNextRun(p.id, nextRunAfter(p.schedule, now))
      due.push(p.id)
    }
    if (due.length) this.add(due)
  }
}
