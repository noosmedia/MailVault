// MailVault plugin for Sendma – server part. Sendma loads this file from
// <Sendma config>/plugins/mailvault/server.mjs and calls activate/handle/deactivate.
// It works without MailVault running: the archive is opened directly (see vault.ts).
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import { simpleParser, type AddressObject } from 'mailparser'
import { attachmentContent, messageDetail } from '../main/viewer'
import {
  accountFolder, accountKey, archiveRaw, indexExtensions, originalTarget, paging, readJsonFile, searchQuery, Vault, VaultError,
  type PluginConfig, type SendmaAccountInfo, type SendmaFolderInfo
} from './vault'

// ---- what Sendma hands over ----

export interface SendmaAccount {
  partBuffer(messageId: number, part: string | null): Promise<Buffer>
  appendToFolder(folderId: number, raw: Buffer, flags?: string[]): Promise<void>
  purge(messageIds: number[]): Promise<void>
}

export interface SendmaHost {
  id: string
  dataDir: string
  uploadDir: string
  db: DatabaseSync
  account(id: number): SendmaAccount
  decrypt(s: string): string
  emit(type: string, data?: unknown): void
  log(...a: unknown[]): void
  saveToDownloads(name: string, data: Buffer): string
  openFile(name: string, data: Buffer): string
}

export interface Helpers {
  json(res: ServerResponse, data: unknown, code?: number): void
  fail(res: ServerResponse, message: string, code?: number): void
  send(res: ServerResponse, code: number, body: Buffer | string, type: string, extra?: Record<string, string>): void
  readJson(req: IncomingMessage): Promise<Record<string, unknown>>
}

// ---- settings for automatic archiving ----

interface AccountRule {
  enabled: boolean
  olderThanDays: number
  deleteAfterDays: number | null // delete on the server after archiving, only mails older than this
}

interface Settings {
  accounts: Record<string, AccountRule>
}

interface State {
  lastRun: number | null
  lastResult: string
  restored: string[] // hashes of mails put back from the archive: never deleted on the server automatically
}

const DAY = 86400000
const FIRST_RUN_DELAY = 3 * 60000
const RUN_EVERY = 60 * 60000
const RETRY_BUSY = 20000
const MAX_RESTORED = 5000

let host: SendmaHost
let vault: Vault
let timers: NodeJS.Timeout[] = []
let job: Promise<void> = Promise.resolve()
let running: { label: string; done: number; total: number } | null = null
let stopping = false // Sendma is closing or updating the plugin: running jobs stop after the current mail

const file = (name: string): string => join(host.dataDir, name)
const settings = (): Settings => ({ accounts: {}, ...(readJsonFile<Settings>(file('settings.json')) ?? {}) })
const state = (): State => ({ lastRun: null, lastResult: '', restored: [], ...(readJsonFile<State>(file('state.json')) ?? {}) })
const writePrivate = (name: string, data: unknown): void => writeFileSync(file(name), JSON.stringify(data, null, 2), { mode: 0o600 })

function sendmaAccounts(): SendmaAccountInfo[] {
  return host.db.prepare('SELECT id, email, username, imap_host FROM accounts ORDER BY sort, id').all() as unknown as SendmaAccountInfo[]
}

function sendmaFolders(): SendmaFolderInfo[] {
  return host.db.prepare('SELECT id, account_id, path FROM folders').all() as unknown as SendmaFolderInfo[]
}

export async function activate(h: SendmaHost): Promise<void> {
  host = h
  stopping = false
  vault = new Vault(() => readJsonFile<PluginConfig>(file('config.json')), (s) => host.decrypt(s))
  timers.push(setTimeout(() => void autoArchive(), FIRST_RUN_DELAY))
  timers.push(setInterval(() => void autoArchive(), RUN_EVERY))
}

export async function deactivate(): Promise<void> {
  stopping = true
  for (const t of timers) clearTimeout(t)
  timers = []
  await job.catch(() => undefined)
  vault?.close()
}

// Runs jobs one after another (archiving, restoring), never two at once.
function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const p = job.then(fn, fn)
  job = p.then(() => undefined, () => undefined)
  return p
}

function progress(label: string, done: number, total: number): void {
  running = { label, done, total }
  host.emit('progress', running)
}

function isLocked(e: unknown): boolean {
  return /database is locked|SQLITE_BUSY/i.test(String((e as Error)?.message ?? e))
}

// ---- archiving Sendma mails ----

interface MailRow {
  id: number
  account_id: number
  uid: number
  size: number
  date: number
  path: string
  delimiter: string | null
  uidvalidity: string | null
}

const MAIL_COLS = 'm.id, m.account_id, m.uid, m.size, m.date, f.path, f.delimiter, f.uidvalidity'

interface ArchiveResult {
  archived: number
  known: number
  deleted: number
  failed: number
  errors: string[]
}

// Archives the given Sendma mails; with deleteIf, mails for which it returns true are deleted on the
// server afterwards – but only those that are verifiably in the archive and were not put back by the user.
async function archiveRows(rows: MailRow[], label: string, deleteIf: (r: MailRow) => boolean): Promise<ArchiveResult> {
  const out: ArchiveResult = { archived: 0, known: 0, deleted: 0, failed: 0, errors: [] }
  if (!rows.length) return out
  const store = vault.open()
  const exts = indexExtensions(store)
  const accounts = new Map(sendmaAccounts().map((a) => [a.id, a]))
  const restored = new Set(state().restored)
  const toDelete = new Map<number, number[]>()
  const bases = new Map<number, number>()
  let changed = false
  for (let i = 0; i < rows.length && !stopping; i++) {
    const r = rows[i]
    progress(label, i, rows.length)
    const acc = accounts.get(r.account_id)
    if (!acc) continue
    const uidvalidity = Number(r.uidvalidity)
    const origin = Number.isFinite(uidvalidity) && uidvalidity > 0 ? { account: accountKey(acc), mailbox: r.path, uidvalidity, uid: r.uid } : undefined
    let hash: string | undefined
    for (let attempt = 0; ; attempt++) {
      try {
        const known = origin ? store.originMessage(origin) : undefined
        if (known?.verified) {
          hash = known.hash
          out.known++
        } else {
          const raw = await host.account(r.account_id).partBuffer(r.id, null)
          const res = await archiveRaw(store, exts, {
            raw, origin, serverSize: r.size || undefined, date: r.date || undefined,
            folder: r.path.split(r.delimiter || '/').filter(Boolean),
            baseFolder: () => {
              if (!bases.has(acc.id)) bases.set(acc.id, accountFolder(store, acc))
              return bases.get(acc.id)!
            }
          })
          hash = res.hash
          if (res.created) {
            out.archived++
            changed = true
          } else out.known++
        }
        break
      } catch (e) {
        // MailVault is writing to the archive right now: wait a moment and try again.
        if (isLocked(e) && attempt < 15 && !stopping) {
          progress(`${label} (wartet kurz auf MailVault)`, i, rows.length)
          await new Promise((r) => setTimeout(r, RETRY_BUSY))
          continue
        }
        out.failed++
        if (out.errors.length < 5) out.errors.push((e as Error).message)
        hash = undefined
        break
      }
    }
    if (hash && deleteIf(r) && store.hasArchivedHash(hash) && !restored.has(hash)) {
      if (!toDelete.has(r.account_id)) toDelete.set(r.account_id, [])
      toDelete.get(r.account_id)!.push(r.id)
    }
  }
  for (const [accountId, ids] of toDelete) {
    try {
      await host.account(accountId).purge(ids)
      out.deleted += ids.length
    } catch (e) {
      out.errors.push(`Löschen auf dem Server: ${(e as Error).message}`)
    }
  }
  if (changed) host.emit('changed')
  return out
}

function summary(r: ArchiveResult): string {
  const parts = [`${r.archived} archiviert`]
  if (r.known) parts.push(`${r.known} waren schon im Archiv`)
  if (r.deleted) parts.push(`${r.deleted} auf dem Server gelöscht`)
  if (r.failed) parts.push(`${r.failed} fehlgeschlagen`)
  return parts.join(', ')
}

function finish(label: string, r: ArchiveResult): ArchiveResult & { text: string } {
  running = null
  const text = summary(r)
  host.emit('done', { label, text, ...r })
  return { ...r, text }
}

export function archiveNow(ids: number[], del: boolean): Promise<ArchiveResult & { text: string }> {
  return enqueue(async () => {
    const list = ids.filter((n) => Number.isInteger(n))
    const rows = list.length
      ? (host.db.prepare(`SELECT ${MAIL_COLS} FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.id IN (${list.map(() => '?').join(',')}) ORDER BY m.date`).all(...list) as unknown as MailRow[])
      : []
    try {
      return finish('In MailVault archiviert', await archiveRows(rows, 'Wird in MailVault archiviert', () => del))
    } catch (e) {
      running = null
      throw e
    }
  })
}

// Automatic archiving by age, per Sendma account (settings of the plugin).
export function autoArchive(): Promise<void> {
  return enqueue(async () => {
    const s = settings()
    const rules = sendmaAccounts().map((a) => ({ a, rule: s.accounts[String(a.id)] })).filter((x) => x.rule?.enabled)
    if (!rules.length) return
    const total: ArchiveResult = { archived: 0, known: 0, deleted: 0, failed: 0, errors: [] }
    const label = 'Automatische Archivierung'
    try {
      for (const { a, rule } of rules) {
        const now = Date.now()
        const cutoff = now - Math.max(0, rule.olderThanDays) * DAY
        const rows = host.db.prepare(`SELECT ${MAIL_COLS} FROM messages m JOIN folders f ON f.id = m.folder_id
          WHERE m.account_id = ? AND m.date < ? AND COALESCE(f.special, '') NOT IN ('trash', 'junk', 'drafts') AND COALESCE(f.noselect, 0) = 0
          ORDER BY m.date`).all(a.id, cutoff) as unknown as MailRow[]
        const delCut = rule.deleteAfterDays === null || rule.deleteAfterDays === undefined ? null : now - Math.max(rule.olderThanDays, rule.deleteAfterDays) * DAY
        const r = await archiveRows(rows, `${label}: ${a.email}`, (row) => delCut !== null && row.date < delCut)
        for (const k of ['archived', 'known', 'deleted', 'failed'] as const) total[k] += r[k]
        total.errors.push(...r.errors.map((e) => `${a.email}: ${e}`))
      }
      const st = state()
      writePrivate('state.json', { ...st, lastRun: Date.now(), lastResult: summary(total) + (total.errors.length ? ` – ${total.errors[0]}` : '') })
      if (total.archived || total.deleted || total.failed) finish(label, total)
      else running = null
    } catch (e) {
      running = null
      const st = state()
      writePrivate('state.json', { ...st, lastRun: Date.now(), lastResult: `Fehler: ${(e as Error).message}` })
    }
  })
}

// ---- restore ----

async function restore(ids: number[], mode: string, folderId: number | null): Promise<{ restored: number; failed: { id: number; error: string }[] }> {
  return enqueue(async () => {
    const store = vault.open()
    const accounts = sendmaAccounts()
    const folders = sendmaFolders()
    const chosen = folderId === null ? undefined : folders.find((f) => f.id === folderId)
    const st = state()
    const restored = new Set(st.restored)
    const out = { restored: 0, failed: [] as { id: number; error: string }[] }
    for (let i = 0; i < ids.length && !stopping; i++) {
      progress('Wird zurückgelegt', i, ids.length)
      const id = ids[i]
      try {
        const row = store.messageRow(id)
        if (!row) throw new Error('Nicht im Archiv gefunden')
        const orig = mode === 'original' ? originalTarget(store, id, accounts, folders) : null
        const target = orig ? { accountId: orig.accountId, folderId: orig.folderId } : chosen ? { accountId: chosen.account_id, folderId: chosen.id } : null
        if (!target) throw new Error('Kein Zielordner')
        await host.account(target.accountId).appendToFolder(target.folderId, store.rawMessage(id), ['\\Seen'])
        restored.add(String(row.hash))
        out.restored++
      } catch (e) {
        out.failed.push({ id, error: (e as Error).message })
      }
    }
    writePrivate('state.json', { ...st, restored: [...restored].slice(-MAX_RESTORED) })
    running = null
    host.emit('progressEnd') // the result message comes from the window that asked for it
    return out
  })
}

// ---- data for Sendma's compose window ----

function addrs(a: AddressObject | AddressObject[] | undefined): { name: string; address: string }[] {
  const list = Array.isArray(a) ? a : a ? [a] : []
  return list.flatMap((x) => x.value).filter((v) => v.address).map((v) => ({ name: v.name || '', address: String(v.address).toLowerCase() }))
}

async function composeData(id: number, forward: boolean): Promise<unknown> {
  const store = vault.open()
  const raw = store.rawMessage(id)
  const p = await simpleParser(raw)
  const d = await messageDetail(store, id)
  const from = addrs(p.from)[0] ?? { name: '', address: '' }
  const attachments = forward
    ? p.attachments.filter((a) => !(a.related || (a.cid && !a.filename))).map((a, i) => {
      const uploadId = randomUUID()
      writeFileSync(join(host.uploadDir, uploadId), a.content, { mode: 0o600 })
      return { uploadId, filename: a.filename ?? `anhang-${i + 1}`, type: a.contentType, size: a.size, inline: false }
    })
    : []
  const clean = (s: string | undefined): string => String(s ?? '').replace(/^<|>$/g, '')
  return {
    id: 0, subject: p.subject ?? '', from_name: from.name, from_addr: from.address,
    to: addrs(p.to), cc: addrs(p.cc), reply_to: addrs(p.replyTo),
    msgid: clean(p.messageId), refs: (Array.isArray(p.references) ? p.references : p.references ? [p.references] : []).map(clean).join(' '),
    date: d.date, html: d.html, text: d.text, attachments
  }
}

// ---- HTTP ----

function safeType(t: string): string {
  return /^(image\/(png|jpe?g|gif|webp|bmp)|application\/pdf|text\/plain|audio\/|video\/)/i.test(t) ? t : 'application/octet-stream'
}

export async function handle(req: IncomingMessage, res: ServerResponse, path: string, q: URLSearchParams, h: Helpers): Promise<void> {
  const M = req.method
  let m: RegExpMatchArray | null
  try {
    if (path === '/status' && M === 'GET') {
      const st = state()
      try {
        const store = vault.open()
        const stats = store.stats()
        return h.json(res, { ready: true, messages: stats.messages, bytes: stats.rawBytes, dataDir: readJsonFile<PluginConfig>(file('config.json'))?.dataDir, running, lastRun: st.lastRun, lastResult: st.lastResult })
      } catch (e) {
        return h.json(res, { ready: false, error: (e as Error).message, running, lastRun: st.lastRun, lastResult: st.lastResult })
      }
    }
    if (path === '/settings' && M === 'GET') {
      return h.json(res, { settings: settings(), accounts: sendmaAccounts().map((a) => ({ id: a.id, email: a.email })) })
    }
    if (path === '/settings' && M === 'PUT') {
      const b = await h.readJson(req)
      const next: Settings = { accounts: {} }
      const acc = (b.accounts ?? {}) as Record<string, Partial<AccountRule>>
      for (const a of sendmaAccounts()) {
        const r = acc[String(a.id)]
        if (!r) continue
        const older = Math.max(1, Math.min(36500, Math.floor(Number(r.olderThanDays) || 365)))
        const del = r.deleteAfterDays === null || r.deleteAfterDays === undefined || (r.deleteAfterDays as unknown) === '' ? null : Math.max(older, Math.min(36500, Math.floor(Number(r.deleteAfterDays) || older)))
        next.accounts[String(a.id)] = { enabled: !!r.enabled, olderThanDays: older, deleteAfterDays: del }
      }
      writePrivate('settings.json', next)
      return h.json(res, next)
    }
    if (path === '/auto/run' && M === 'POST') {
      void autoArchive()
      return h.json(res, { ok: true })
    }
    if (path === '/archive' && M === 'POST') {
      const b = await h.readJson(req)
      const ids = Array.isArray(b.ids) ? b.ids.map(Number) : []
      if (!ids.length) return h.fail(res, 'Keine E-Mails ausgewählt')
      void archiveNow(ids, b.delete === true).catch((e) => host.emit('done', { label: 'Archivieren', text: `Fehler: ${(e as Error).message}`, failed: ids.length }))
      return h.json(res, { ok: true, queued: ids.length })
    }

    const store = vault.open()
    const exists = (id: number): void => {
      if (!Number.isInteger(id) || !store.messageRow(id)) throw new VaultError('missing', 'Diese E-Mail ist nicht im Archiv.')
    }
    if (path === '/folders' && M === 'GET') return h.json(res, store.folderTree())
    if (path === '/messages' && M === 'GET') {
      const folder = Number(q.get('folder'))
      if (!Number.isInteger(folder)) return h.fail(res, 'Ungültiger Ordner')
      return h.json(res, store.list({ folderId: folder, includeSubfolders: q.get('sub') === '1', ...paging((k) => q.get(k) ?? undefined) }))
    }
    if (path === '/search' && M === 'GET') {
      const folder = Number(q.get('folder'))
      const query = searchQuery({ text: q.get('q') ?? '', ...(Number.isInteger(folder) && folder > 0 ? { folderId: folder } : {}) })
      const p = paging((k) => q.get(k) ?? undefined)
      return h.json(res, store.search(query, p.sort, p.desc, p.limit, p.offset))
    }
    if ((m = path.match(/^\/messages\/(\d+)$/)) && M === 'GET') {
      const id = Number(m[1])
      exists(id)
      return h.json(res, await messageDetail(store, id))
    }
    if ((m = path.match(/^\/messages\/(\d+)\/compose$/)) && M === 'GET') {
      const id = Number(m[1])
      exists(id)
      return h.json(res, await composeData(id, q.get('mode') === 'forward'))
    }
    if ((m = path.match(/^\/messages\/(\d+)\/raw$/)) && M === 'GET') {
      const id = Number(m[1])
      exists(id)
      return h.send(res, 200, store.rawMessage(id), 'text/plain; charset=utf-8')
    }
    if ((m = path.match(/^\/messages\/(\d+)\/save$/)) && M === 'POST') {
      const id = Number(m[1])
      exists(id)
      const d = await messageDetail(store, id)
      return h.json(res, { ok: true, path: host.saveToDownloads(`${(d.subject || 'Nachricht').slice(0, 80)}.eml`, store.rawMessage(id)) })
    }
    if ((m = path.match(/^\/messages\/(\d+)\/attachments\/(\d+)(?:\/(save|open))?$/))) {
      const id = Number(m[1])
      exists(id)
      const a = await attachmentContent(store, id, Number(m[2]))
      if (M === 'POST' && m[3]) {
        const p = m[3] === 'save' ? host.saveToDownloads(a.filename, a.content) : host.openFile(a.filename, a.content)
        return h.json(res, { ok: true, path: p })
      }
      if (M === 'GET') {
        const p = await simpleParser(store.rawMessage(id))
        const type = safeType(p.attachments[Number(m[2])]?.contentType ?? '')
        return h.send(res, 200, a.content, type, {
          'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(a.filename)}`,
          'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox"
        })
      }
    }
    if (path === '/restore/info' && M === 'POST') {
      const b = await h.readJson(req)
      const ids = (Array.isArray(b.ids) ? b.ids.map(Number) : []).filter((n: number) => Number.isInteger(n))
      const accounts = sendmaAccounts()
      const folders = sendmaFolders()
      return h.json(res, ids.map((id: number) => ({ id, original: originalTarget(store, id, accounts, folders) })))
    }
    if (path === '/restore' && M === 'POST') {
      const b = await h.readJson(req)
      const ids = (Array.isArray(b.ids) ? b.ids.map(Number) : []).filter((n: number) => Number.isInteger(n))
      if (!ids.length) return h.fail(res, 'Keine E-Mails ausgewählt')
      const folderId = Number.isInteger(b.folderId) ? Number(b.folderId) : null
      return h.json(res, await restore(ids, b.mode === 'original' ? 'original' : 'folder', folderId))
    }
    return h.fail(res, 'Unbekannte Adresse', 404)
  } catch (e) {
    if (e instanceof VaultError) return h.json(res, { error: e.message, code: e.code }, e.code === 'missing' ? 404 : 503)
    if (isLocked(e)) return h.json(res, { error: 'MailVault schreibt gerade ins Archiv. Bitte gleich noch einmal versuchen.', code: 'busy' }, 503)
    throw e
  }
}
