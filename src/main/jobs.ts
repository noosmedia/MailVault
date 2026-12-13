import { createHash } from 'node:crypto'
import { hostname } from 'node:os'
import type { ArchiveFilter, ArchiveProfileConfig, ExportProfileConfig, FolderSelection, JobProgress, Profile, ResultStatus } from '@shared/types'
import type { Archive } from './archive'
import { enabledExtensions } from './attachText'
import { openExporter } from './exporters'
import { hashRaw, prepareMessage } from './parse'
import type { SourceContext, SourceMessage } from './sources/common'
import { readMessageFiles } from './sources/files'
import { cleanupImap, readImap } from './sources/imap'
import { readMboxSource } from './sources/mbox'
import { readMozProfile } from './sources/mozilla'
import { deletePop3Messages, readPop3 } from './sources/pop3'
import { readPst } from './sources/pst'
import { ROOT_FOLDER, type ServerOrigin } from './store'

const BATCH = 200

function cutoff(f: ArchiveFilter): number | null {
  const o = f.olderThan
  if (o.kind === 'date') return o.date
  if (o.kind === 'period') {
    const d = new Date()
    if (o.unit === 'days') d.setDate(d.getDate() - o.amount)
    if (o.unit === 'months') d.setMonth(d.getMonth() - o.amount)
    if (o.unit === 'years') d.setFullYear(d.getFullYear() - o.amount)
    return d.getTime()
  }
  return null
}

export function folderMatcher(sel: FolderSelection): (path: string, special: boolean) => boolean {
  if (sel.mode === 'selected') {
    const set = new Set(sel.selected)
    return (path) => set.has(path)
  }
  return (_path, special) => !(sel.excludeSpecial && special)
}

type Emit = (p: JobProgress) => void

export class JobRunner {
  private abort: AbortController | null = null
  private progress: JobProgress = { running: false, profileId: null, name: '', phase: '', current: 0, total: 0, newCount: 0, log: [] }
  private lastEmit = 0

  constructor(private archive: Archive, private emit: Emit) {}

  get state(): JobProgress {
    return this.progress
  }

  get busy(): boolean {
    return this.progress.running
  }

  cancel(): void {
    this.abort?.abort()
  }

  private push(force = false): void {
    const now = Date.now()
    if (force || now - this.lastEmit > 150) {
      this.lastEmit = now
      this.emit({ ...this.progress, log: this.progress.log.slice(-200) })
    }
  }

  private log(msg: string): void {
    const t = new Date().toLocaleTimeString('de-DE')
    this.progress.log.push(`${t}  ${msg}`)
    this.push()
  }

  // Runs one job exclusively and records a result entry.
  async run(name: string, kind: 'archive' | 'export' | 'maintenance', profileId: number | null, work: (signal: AbortSignal, log: (m: string) => void, progress: (c: number, t: number, phase?: string) => void, count: () => void) => Promise<ResultStatus | void>): Promise<ResultStatus> {
    if (this.busy) throw new Error('Es läuft bereits eine Aufgabe')
    this.abort = new AbortController()
    this.progress = { running: true, profileId, name, phase: 'Starte', current: 0, total: 0, newCount: 0, log: [] }
    this.push(true)
    const started = Date.now()
    let status: ResultStatus = 'success'
    let warnings = 0
    const log = (m: string): void => {
      if (m.startsWith('Warnung')) warnings++
      this.log(m)
    }
    try {
      const r = await work(this.abort.signal, log, (c, t, phase) => {
        this.progress.current = c
        this.progress.total = t
        if (phase) this.progress.phase = phase
        this.push()
      }, () => {
        this.progress.newCount++
        this.push()
      })
      status = r ?? (warnings ? 'warning' : 'success')
    } catch (e) {
      const msg = (e as Error).message
      status = this.abort.signal.aborted ? 'cancelled' : 'error'
      this.log(status === 'cancelled' ? 'Vom Benutzer abgebrochen' : `Fehler: ${msg}`)
    }
    this.log(`Beendet: ${{ success: 'erfolgreich', warning: 'mit Warnungen', error: 'fehlgeschlagen', cancelled: 'abgebrochen' }[status]}, ${this.progress.newCount} neu`)
    const store = this.archive.store
    store.addResult({ profileId, name, kind, status, newCount: this.progress.newCount, started, ended: Date.now(), host: hostname(), log: this.progress.log.join('\n') })
    if (profileId) store.markProfileRun(profileId, status)
    store.pruneResults(Number(store.getMeta('resultRetentionDays', '90')))
    this.progress.running = false
    this.progress.phase = 'Fertig'
    this.push(true)
    this.abort = null
    return status
  }

  runArchiveProfile(p: Profile): Promise<ResultStatus> {
    const cfg = p.config as ArchiveProfileConfig
    return this.run(p.name, 'archive', p.id, async (signal, log, progress, count) => {
      const store = this.archive.store
      const exts = enabledExtensions(this.archive.indexSettings())
      const cut = cutoff(cfg.filter)
      const accepts = (date: number | undefined, unread: boolean | undefined): boolean => {
        if (!cfg.filter.includeUnread && unread === true) return false
        if (cut !== null && date !== undefined && date >= cut) return false
        return true
      }
      const ctx: SourceContext = {
        signal,
        log,
        progress,
        getState: (k) => store.getState(p.id, k),
        setState: (k, v) => store.setState(p.id, k, v),
        wantsFolder: folderMatcher(cfg.folders),
        accepts
      }
      const moz = cfg.type === 'thunderbird' || cfg.type === 'seamonkey'
      const base = moz ? ROOT_FOLDER : store.childFolder(ROOT_FOLDER, cfg.targetFolderName || p.name)
      const folderFor = (path: string[]): number => {
        if (moz) {
          const [first, ...rest] = path
          return store.ensureFolderPath(ROOT_FOLDER, [`${cfg.targetFolderName || 'Thunderbird'} ${first}`, ...rest])
        }
        return store.ensureFolderPath(base, path)
      }

      // Server-side keys (SourceMessage.ref) of messages read in this run that are stored in the archive
      // (new or already present), with their content hash; used to verify before deleting on the server.
      const stored = new Map<string, string>()
      const runStart = Date.now()
      const vanished: ServerOrigin[] = []
      if (cfg.type === 'imap') {
        ctx.server = {
          known: (o) => !!store.originMessage(o),
          // Moved/copied within the account (Message-ID + server size seen before), else an identical archived
          // message from elsewhere (Message-ID + real byte size).
          localCopy: (account, messageId, serverSize) => {
            const h = store.findOnServerBefore(account, messageId, serverSize) ?? store.findLocalCopy(messageId, serverSize)
            return h ? store.rawByHash(h) : undefined
          },
          folderDone: (f) => {
            if (f.backfill) {
              const folderId = folderFor(f.folderPath)
              let n = 0
              for (const b of f.backfill) {
                const o = { account: f.account, mailbox: f.mailbox, uidvalidity: f.uidvalidity, uid: b.uid }
                if (store.originMessage(o)) continue
                const id = store.findForBackfill(folderId, b.messageId, b.size)
                if (id === undefined) continue
                store.recordOrigin(id, o, { folderId, profileId: p.id, verified: false, serverSize: b.size })
                n++
              }
              if (n) log(`Herkunft für ${n} bereits archivierte Nachricht(en) in ${f.mailbox} nachgetragen`)
            }
            const present = new Set(f.present)
            for (const o of store.presentOrigins(f.account, f.mailbox)) {
              if (o.uidvalidity !== f.uidvalidity) store.markOriginGone(o) // folder was rebuilt on the server, old UIDs are void
              else if (!present.has(o.uid)) vanished.push(o)
            }
          }
        }
      }
      let source: AsyncGenerator<SourceMessage>
      switch (cfg.type) {
        case 'imap':
          source = readImap(cfg, ctx)
          break
        case 'pop3':
          source = readPop3(cfg.pop3!, ctx)
          break
        case 'thunderbird':
        case 'seamonkey':
          source = readMozProfile(cfg.path!, ctx)
          break
        case 'pst':
          source = readPst(cfg.path!, ctx)
          break
        case 'mbox':
          source = readMboxSource(cfg.path!, ctx)
          break
        case 'eml':
        case 'wlm':
          source = readMessageFiles(cfg.path!, { recursive: cfg.includeSubdirs ?? true, keepStructure: cfg.readExportHeaders ?? true, customExtensions: cfg.customExtensions }, ctx)
          break
      }

      let seen = 0
      let dups = 0
      let inTx = 0
      const commit = (): void => {
        if (inTx) {
          store.db.exec('COMMIT')
          inTx = 0
        }
      }
      try {
        for await (const m of source) {
          seen++
          if (!accepts(m.date, m.unread)) continue
          const folderId = folderFor(m.folderPath)
          const hash = hashRaw(m.raw)
          if (store.hasMessage(folderId, hash)) {
            dups++
            if (m.ref && m.verified !== false) stored.set(m.ref, hash)
            if (m.origin) store.recordOrigin(store.messageIdOf(folderId, hash)!, m.origin, { folderId, profileId: p.id, verified: m.verified !== false, serverSize: m.serverSize })
            continue
          }
          const prepared = await prepareMessage(m.raw, folderId, exts, m.date)
          if (cut !== null && m.date === undefined && prepared.date >= cut) continue
          if (!inTx) store.db.exec('BEGIN IMMEDIATE')
          if (store.addMessage(prepared)) {
            inTx++
            count()
          }
          if (m.ref && m.verified !== false) stored.set(m.ref, hash)
          if (m.origin) {
            const id = store.messageIdOf(folderId, hash)
            if (id !== undefined) store.recordOrigin(id, m.origin, { folderId, profileId: p.id, verified: m.verified !== false, serverSize: m.serverSize })
          }
          if (inTx >= BATCH) commit()
        }
        commit()
      } catch (e) {
        commit()
        throw e
      }
      log(`${seen} Nachricht(en) gelesen, ${dups} bereits archiviert`)
      if (vanished.length) {
        const moved = store.resolveVanished(vanished, runStart)
        if (moved) log(`${moved} auf dem Server verschobene Nachricht(en) im Archiv nachgezogen`)
      }
      // Delete on the server only now that everything is committed, and only what is verifiably in the archive.
      const isArchived = (h: string): boolean => store.hasArchivedHash(h)
      if (cfg.type === 'imap' && cfg.deleteFromSource?.enabled) {
        await cleanupImap(cfg.imap!, {
          cutoff: Date.now() - cfg.deleteFromSource.olderThanDays * 86400000,
          wantsFolder: ctx.wantsFolder,
          knownHash: (ref) => stored.get(ref),
          originHash: (o) => {
            const m = store.originMessage(o)
            return m?.verified ? m.hash : undefined
          },
          archivedMessageIds: store.archivedMessageIds(),
          isArchived,
          signal,
          log
        })
      }
      if (cfg.type === 'pop3' && cfg.pop3!.deleteAfterArchive) {
        const uids = new Set([...stored].filter(([, h]) => isArchived(h)).map(([ref]) => ref))
        await deletePop3Messages(cfg.pop3!, uids, log)
      }
    })
  }

  runExportProfile(p: Profile): Promise<ResultStatus> {
    const cfg = p.config as ExportProfileConfig
    return this.run(p.name, 'export', p.id, (signal, log, progress, count) => this.exportMessages(cfg, signal, log, progress, count))
  }

  async exportMessages(cfg: ExportProfileConfig, signal: AbortSignal, log: (m: string) => void, progress: (c: number, t: number, phase?: string) => void, count: () => void): Promise<void> {
    const store = this.archive.store
    // Paths are taken relative to the parent of each selected folder, so the folder itself is included.
    const items: { id: number; base: string }[] = []
    if (cfg.searchFolderId) {
      const sf = store.searchFolders().find((s) => s.id === cfg.searchFolderId)
      if (!sf) throw new Error('Suchordner nicht gefunden')
      for (const m of store.search(sf.query, 'date', false, 1_000_000, 0).items) items.push({ id: m.id, base: '' })
    } else {
      const roots = cfg.sourceFolderIds.length ? cfg.sourceFolderIds : [ROOT_FOLDER]
      for (const r of roots) {
        const parentPath = r === ROOT_FOLDER ? '' : store.folderPath(r).split('/').slice(0, -1).join('/')
        for (const id of store.messageIdsInFolders(store.descendantIds(r))) items.push({ id, base: parentPath })
      }
    }
    log(`${items.length} Nachricht(en) werden exportiert`)
    const exporter = await openExporter(cfg)
    try {
      let i = 0
      for (const it of items) {
        if (signal.aborted) throw new Error('Abgebrochen')
        const row = store.messageRow(it.id)!
        const full = store.folderPath(Number(row.folder_id))
        const rel = (it.base && full.startsWith(it.base + '/') ? full.slice(it.base.length + 1) : full).split('/').filter(Boolean)
        const raw = store.rawMessage(it.id)
        if (createHash('sha256').update(raw).digest('hex') !== row.hash) log(`Warnung: Prüfsumme von Nachricht ${it.id} stimmt nicht`)
        await exporter.write({ raw, folderPath: rel.length ? rel : ['Archiv'], date: Number(row.date), subject: String(row.subject ?? ''), id: it.id })
        count()
        i++
        if (i % 10 === 0 || i === items.length) progress(i, items.length, 'Exportiere')
      }
    } finally {
      await exporter.close()
    }
  }
}
