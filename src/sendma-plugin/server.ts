// MailVault plugin for Sendma – server part. Sendma loads this file from
// <Sendma config>/plugins/mailvault/server.mjs and calls activate/handle/deactivate.
// The plugin only reads the archive: browse, search, read, reply/forward and put mails back into
// a Sendma folder. Archiving and deleting on the server stay in MailVault. MailVault does not have
// to be running: the archive is opened directly (see vault.ts).
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import { simpleParser, type AddressObject } from 'mailparser'
import { attachmentContent, messageDetail } from '../main/viewer'
import {
  checkArchive, originalTarget, paging, readJsonFile, searchQuery, Vault, VaultError,
  type PluginConfig, type SendmaAccountInfo, type SendmaFolderInfo
} from './vault'

// ---- what Sendma hands over ----

export interface SendmaAccount {
  partBuffer(messageId: number, part: string | null): Promise<Buffer>
  appendToFolder(folderId: number, raw: Buffer, flags?: string[]): Promise<void>
}

export interface SendmaHost {
  id: string
  dir: string // the plugin's own folder (plugin.json, setup.json)
  dataDir: string
  uploadDir: string
  db: DatabaseSync
  account(id: number): SendmaAccount
  encrypt(s: string): string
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

// ---- state ----

let host: SendmaHost
let vault: Vault
let job: Promise<void> = Promise.resolve()
let running: { label: string; done: number; total: number } | null = null
let stopping = false // Sendma is closing or updating the plugin: a running restore stops after the current mail

const file = (name: string): string => join(host.dataDir, name)

// Where the archive is: what the user set in Sendma, otherwise the folder MailVault wrote into
// setup.json when it saved the add-in file.
function config(): PluginConfig {
  const own = readJsonFile<PluginConfig>(file('config.json')) ?? {}
  const setup = readJsonFile<{ dataDir?: string }>(join(host.dir, 'setup.json')) ?? {}
  return { ...own, dataDir: own.dataDir || setup.dataDir }
}

function sendmaAccounts(): SendmaAccountInfo[] {
  return host.db.prepare('SELECT id, email, username, imap_host FROM accounts ORDER BY sort, id').all() as unknown as SendmaAccountInfo[]
}

function sendmaFolders(): SendmaFolderInfo[] {
  return host.db.prepare('SELECT id, account_id, path FROM folders').all() as unknown as SendmaFolderInfo[]
}

export async function activate(h: SendmaHost): Promise<void> {
  host = h
  stopping = false
  vault = new Vault(config, (s) => host.decrypt(s))
}

export async function deactivate(): Promise<void> {
  stopping = true
  await job.catch(() => undefined)
  vault?.close()
}

// Restores run one after another, never two at once.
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

// Folder and, for a protected archive, the password entered once in Sendma. Only the archive key is
// kept (encrypted with Sendma's key), never the password.
function setup(dataDir: string, password: string): void {
  const found = checkArchive(dataDir, password)
  const next: PluginConfig = { dataDir: found.dataDir }
  if (found.key) {
    next.keyId = found.keyId
    next.key = host.encrypt(found.key.toString('base64'))
  }
  writeFileSync(file('config.json'), JSON.stringify(next, null, 2), { mode: 0o600 })
  vault.close()
}

// ---- restore ----

async function restore(ids: number[], mode: string, folderId: number | null): Promise<{ restored: number; failed: { id: number; error: string }[] }> {
  return enqueue(async () => {
    const store = vault.open()
    const accounts = sendmaAccounts()
    const folders = sendmaFolders()
    const chosen = folderId === null ? undefined : folders.find((f) => f.id === folderId)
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
        out.restored++
      } catch (e) {
        out.failed.push({ id, error: (e as Error).message })
      }
    }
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

// Preview text for the message list (Sendma's "1/2/3 lines" setting). The archive keeps no ready-made
// preview, so it is taken from the stored mail and kept in memory for the next pages.
const snippets = new Map<string, string>()
function htmlText(html: string): string {
  const ent: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', euro: '€' }
  return html.replace(/<(head|style|script|title)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ent[n] ?? m)
}
async function snippetOf(store: ReturnType<Vault['open']>, dataDir: string, id: number): Promise<string> {
  const key = `${dataDir}|${id}`
  const hit = snippets.get(key)
  if (hit !== undefined) return hit
  const p = await simpleParser(store.rawMessage(id), { skipImageLinks: true, skipTextLinks: true, skipTextToHtml: true })
  const source = p.text?.trim() ? p.text : typeof p.html === 'string' ? htmlText(p.html) : ''
  const text = source.split(/\r?\n/).filter((l) => !/^\s*>/.test(l)).join(' ')
    .replace(/\[([^\]]*)\]\((?:https?|mailto):[^)]*\)/gi, '$1') // [text](link) -> text
    .replace(/\[(?:https?|mailto|cid):[^\]]*\]/gi, '') // [link]
    .replace(/\[(?:image|bild)\]/gi, '')
    .replace(/<?(?:https?:\/\/|www\.)\S+/gi, '')
    .replace(/\s+/g, ' ').trim().slice(0, 300)
  if (snippets.size >= 5000) snippets.delete(snippets.keys().next().value as string)
  snippets.set(key, text)
  return text
}

export async function handle(req: IncomingMessage, res: ServerResponse, path: string, q: URLSearchParams, h: Helpers): Promise<void> {
  const M = req.method
  let m: RegExpMatchArray | null
  try {
    if (path === '/status' && M === 'GET') {
      const dataDir = config().dataDir ?? ''
      try {
        const stats = vault.open().stats()
        return h.json(res, { ready: true, messages: stats.messages, bytes: stats.rawBytes, dataDir, running })
      } catch (e) {
        if (!(e instanceof VaultError) && !isLocked(e)) throw e
        return h.json(res, { ready: false, code: e instanceof VaultError ? e.code : 'busy', error: (e as Error).message, dataDir, running })
      }
    }
    if (path === '/setup' && M === 'POST') {
      const b = await h.readJson(req)
      const dataDir = String(b.dataDir ?? '').trim() || config().dataDir || ''
      if (!dataDir) return h.json(res, { error: 'Bitte den Ordner des MailVault-Archivs angeben.', code: 'setup' }, 400)
      setup(dataDir, String(b.password ?? ''))
      return h.json(res, { ok: true })
    }
    const store = vault.open()
    const exists = (id: number): void => {
      if (!Number.isInteger(id) || !store.messageRow(id)) throw new VaultError('missing', 'Diese E-Mail ist nicht im Archiv.')
    }
    if (path === '/folders' && M === 'GET') return h.json(res, store.folderTree())
    if (path === '/snippets' && M === 'POST') {
      const b = await h.readJson(req)
      const ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0).slice(0, 200)
      const dataDir = config().dataDir ?? ''
      const out: Record<number, string> = {}
      for (const id of ids) {
        try { out[id] = store.messageRow(id) ? await snippetOf(store, dataDir, id) : '' } catch { out[id] = '' }
      }
      return h.json(res, out)
    }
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
    if (e instanceof VaultError) return h.json(res, { error: e.message, code: e.code }, e.code === 'busy' ? 503 : e.code === 'missing' ? 404 : 409)
    if (isLocked(e)) return h.json(res, { error: 'MailVault schreibt gerade ins Archiv. Bitte gleich noch einmal versuchen.', code: 'busy' }, 503)
    throw e
  }
}
