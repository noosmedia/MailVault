// Local interface for mail programs (first: Sendma).
// Only reachable from this computer (127.0.0.1), only with the access key, never from a web page
// (requests with an Origin header are refused, the Host header must be 127.0.0.1/localhost).
// The archive password never passes through here: while MailVault is locked, only the status and
// "show window" work. API description: docs/schnittstelle.md.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { DateRange, MailClientInfo, SearchQuery, SortField } from '@shared/types'
import type { Archive } from './archive'
import { enabledExtensions } from './attachText'
import { hashRaw, prepareMessage } from './parse'
import { ROOT_FOLDER, type ServerOrigin } from './store'
import { attachmentContent, messageDetail } from './viewer'

export const API_VERSION = 1
export const DEFAULT_PORT = 7797
const PORT_TRIES = 10
const MAX_BODY = 200 * 1024 * 1024
const CONNECTION_FILE = 'mailvault.json'

interface ClientDef {
  id: string
  name: string
  // Directory in which the client looks for the connection file; null if the client is not installed.
  configDir(): string | null
}

export const CLIENTS: ClientDef[] = [
  {
    id: 'sendma',
    name: 'Sendma',
    configDir: () => {
      const dir = process.env.SENDMA_CONFIG || join(homedir(), '.config', 'sendma')
      return existsSync(dir) ? dir : null
    }
  }
]

interface Settings {
  token: string
  port: number
  clients: string[]
}

export interface ConnectorDeps {
  archive: Archive
  busy: () => boolean
  version: string
  launcher: string
  showWindow: () => void
}

class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}

const newToken = (): string => randomBytes(32).toString('hex')

function writePrivate(file: string, content: string): void {
  writeFileSync(file, content, { mode: 0o600 })
  try {
    chmodSync(file, 0o600)
  } catch {
    // not supported on every file system
  }
}

function sameToken(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

const BOOL_FIELDS = ['inSubject', 'inAddresses', 'inBody', 'inAttachmentNames', 'inAttachmentContents', 'includeSubfolders', 'withAttachments', 'withoutAttachments'] as const

function dateRange(v: unknown): DateRange {
  const d = v as Record<string, unknown> | null
  if (d?.kind === 'lastDays' && Number.isFinite(d.days)) return { kind: 'lastDays', days: Number(d.days) }
  if (d?.kind === 'between' && Number.isFinite(d.from) && Number.isFinite(d.to)) return { kind: 'between', from: Number(d.from), to: Number(d.to) }
  return { kind: 'none' }
}

// Builds a full search query from what a client sent; unknown or wrongly typed fields are ignored.
export function searchQuery(body: Record<string, unknown>): SearchQuery {
  const q: SearchQuery = {
    text: '', inSubject: true, inAddresses: true, inBody: true, inAttachmentNames: true, inAttachmentContents: true,
    folderId: null, includeSubfolders: true, from: '', to: '', date: { kind: 'none' }, archivedDate: { kind: 'none' },
    withAttachments: true, withoutAttachments: true, size: { kind: 'none' }, priority: 'all'
  }
  for (const k of ['text', 'from', 'to'] as const) if (typeof body[k] === 'string') q[k] = body[k] as string
  for (const k of BOOL_FIELDS) if (typeof body[k] === 'boolean') q[k] = body[k] as boolean
  if (Number.isInteger(body.folderId)) q.folderId = Number(body.folderId)
  q.date = dateRange(body.date)
  q.archivedDate = dateRange(body.archivedDate)
  return q
}

function paging(p: URLSearchParams | Record<string, unknown>): { sort: SortField; desc: boolean; offset: number; limit: number } {
  const get = (k: string): unknown => (p instanceof URLSearchParams ? p.get(k) : p[k])
  const sort = String(get('sort') ?? 'date')
  const desc = get('desc')
  return {
    sort: sort === 'from' || sort === 'subject' ? sort : 'date',
    desc: !(desc === false || desc === '0' || desc === 'false'),
    offset: Math.max(0, Math.floor(Number(get('offset') ?? 0)) || 0),
    limit: Math.min(500, Math.max(1, Math.floor(Number(get('limit') ?? 50)) || 50))
  }
}

function origin(v: unknown): ServerOrigin | undefined {
  const o = v as Record<string, unknown> | null | undefined
  if (!o || typeof o.account !== 'string' || typeof o.mailbox !== 'string' || !o.account || !o.mailbox) return undefined
  if (!Number.isInteger(o.uidvalidity) || !Number.isInteger(o.uid)) return undefined
  return { account: o.account.toLowerCase(), mailbox: o.mailbox, uidvalidity: Number(o.uidvalidity), uid: Number(o.uid) }
}

export class Connector {
  private server: Server | null = null
  private settings: Settings
  private readonly file: string

  constructor(private deps: ConnectorDeps) {
    this.file = join(deps.archive.dir, 'connector.json')
    this.settings = this.load()
  }

  private load(): Settings {
    try {
      const s = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<Settings>
      if (typeof s.token === 'string' && s.token.length >= 32) {
        return { token: s.token, port: Number(s.port) || DEFAULT_PORT, clients: Array.isArray(s.clients) ? s.clients.filter((c) => CLIENTS.some((d) => d.id === c)) : [] }
      }
    } catch {
      // not set up yet
    }
    return { token: newToken(), port: DEFAULT_PORT, clients: [] }
  }

  private save(): void {
    writePrivate(this.file, JSON.stringify(this.settings, null, 2))
  }

  get port(): number {
    return this.settings.port
  }

  get running(): boolean {
    return !!this.server?.listening
  }

  // Called at program start: starts the interface if a mail program is connected and refreshes the
  // connection files (port or program path may have changed, e.g. after an update).
  async start(): Promise<void> {
    if (!this.settings.clients.length) return
    await this.listen()
    this.writeConnectionFiles()
  }

  async stop(): Promise<void> {
    const s = this.server
    this.server = null
    if (!s) return
    const closed = new Promise<void>((resolve) => s.close(() => resolve()))
    s.closeAllConnections()
    await closed
  }

  list(): MailClientInfo[] {
    return CLIENTS.map((c) => {
      const dir = c.configDir()
      return {
        id: c.id, name: c.name, installed: !!dir, connected: this.settings.clients.includes(c.id),
        connectionFile: dir ? join(dir, CONNECTION_FILE) : null, port: this.settings.port, running: this.running
      }
    })
  }

  async connect(id: string): Promise<MailClientInfo[]> {
    const c = CLIENTS.find((d) => d.id === id)
    if (!c) throw new Error('Unbekanntes Mailprogramm')
    if (!c.configDir()) throw new Error(`${c.name} wurde auf diesem Computer nicht gefunden. Bitte ${c.name} zuerst einmal starten.`)
    if (!this.settings.clients.includes(id)) this.settings.clients.push(id)
    await this.listen()
    this.save()
    this.writeConnectionFiles()
    return this.list()
  }

  async disconnect(id: string): Promise<MailClientInfo[]> {
    const c = CLIENTS.find((d) => d.id === id)
    if (!c) throw new Error('Unbekanntes Mailprogramm')
    this.removeConnectionFile(c)
    this.settings.clients = this.settings.clients.filter((x) => x !== id)
    // A copy of the old key (e.g. in a backup of the mail program) must not work any more.
    this.settings.token = newToken()
    this.save()
    if (this.settings.clients.length) this.writeConnectionFiles()
    else await this.stop()
    return this.list()
  }

  renewToken(): MailClientInfo[] {
    this.settings.token = newToken()
    this.save()
    this.writeConnectionFiles()
    return this.list()
  }

  private connectionInfo(): Record<string, unknown> {
    return {
      app: 'MailVault', apiVersion: API_VERSION, url: `http://127.0.0.1:${this.settings.port}/api/v1`, token: this.settings.token,
      launcher: this.deps.launcher, version: this.deps.version, dataDir: this.deps.archive.dir, updatedAt: new Date().toISOString()
    }
  }

  private writeConnectionFiles(): void {
    const info = JSON.stringify(this.connectionInfo(), null, 2)
    for (const c of CLIENTS) {
      const dir = c.configDir()
      if (dir && this.settings.clients.includes(c.id)) writePrivate(join(dir, CONNECTION_FILE), info)
    }
  }

  // Only removes the file if it belongs to this archive (another MailVault copy may be connected).
  private removeConnectionFile(c: ClientDef): void {
    const dir = c.configDir()
    if (!dir) return
    const file = join(dir, CONNECTION_FILE)
    try {
      const cur = JSON.parse(readFileSync(file, 'utf8')) as { token?: string; dataDir?: string }
      if (cur.token === this.settings.token || cur.dataDir === this.deps.archive.dir) rmSync(file, { force: true })
    } catch {
      // no file
    }
  }

  private async listen(): Promise<void> {
    if (this.running) return
    let lastErr: unknown
    for (let i = 0; i < PORT_TRIES; i++) {
      const port = (i === 0 ? this.settings.port : DEFAULT_PORT + i - 1) || DEFAULT_PORT
      const server = createServer((req, res) => void this.handle(req, res, port))
      try {
        await new Promise<void>((resolve, reject) => {
          server.once('error', reject)
          server.listen(port, '127.0.0.1', () => resolve())
        })
        this.server = server
        if (port !== this.settings.port) {
          this.settings.port = port
          this.save()
        }
        return
      } catch (e) {
        lastErr = e
        server.close()
        if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') break
      }
    }
    throw new Error(`Die Schnittstelle für Mailprogramme konnte nicht gestartet werden: ${(lastErr as Error)?.message ?? lastErr}`)
  }

  private async handle(req: IncomingMessage, res: ServerResponse, port: number): Promise<void> {
    try {
      const host = String(req.headers.host ?? '')
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) throw new ApiError(403, 'forbidden', 'Zugriff nur von diesem Computer erlaubt')
      if (req.headers.origin !== undefined) throw new ApiError(403, 'forbidden', 'Zugriff aus dem Browser ist nicht erlaubt')
      const auth = String(req.headers.authorization ?? '')
      if (!auth.startsWith('Bearer ') || !sameToken(auth.slice(7), this.settings.token)) throw new ApiError(401, 'unauthorized', 'Zugangsschlüssel fehlt oder ist falsch. Bitte die Verbindung in MailVault unter „Verwaltung → Mailprogramme“ neu herstellen.')
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`)
      if (!url.pathname.startsWith('/api/v1/')) throw new ApiError(404, 'not_found', 'Unbekannte Adresse')
      await this.route(req, res, url, url.pathname.slice('/api/v1/'.length).split('/').filter(Boolean))
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError(500, 'error', (e as Error)?.message ?? String(e))
      if (!res.headersSent) {
        if (err.code === 'busy') res.setHeader('Retry-After', '10')
        // An unread request body would otherwise be taken as the start of the next request.
        if (!req.complete) res.setHeader('Connection', 'close')
        this.json(res, err.status, { error: err.code, message: err.message })
      } else res.destroy()
    }
  }

  private json(res: ServerResponse, status: number, body: unknown): void {
    const data = Buffer.from(JSON.stringify(body))
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length, 'Cache-Control': 'no-store' })
    res.end(data)
  }

  private async body(req: IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = []
    let size = 0
    for await (const c of req) {
      size += (c as Buffer).length
      if (size > MAX_BODY) throw new ApiError(413, 'too_large', 'Die Nachricht ist zu groß')
      chunks.push(c as Buffer)
    }
    if (!size) return {}
    try {
      const v = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
      if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>
    } catch {
      // fall through
    }
    throw new ApiError(400, 'bad_request', 'Ungültige Anfrage (JSON-Objekt erwartet)')
  }

  private async route(req: IncomingMessage, res: ServerResponse, url: URL, parts: string[]): Promise<void> {
    const { archive } = this.deps
    const m = req.method ?? 'GET'
    const body = m === 'POST' ? await this.body(req) : {}
    const at = (method: string, ...path: string[]): boolean => m === method && parts.length === path.length && path.every((p, i) => p === '*' || p === parts[i])

    if (at('GET', 'status')) {
      return this.json(res, 200, { app: 'MailVault', apiVersion: API_VERSION, version: this.deps.version, locked: !archive.isOpen, busy: this.deps.busy() })
    }
    if (at('POST', 'show')) {
      this.deps.showWindow()
      return this.json(res, 200, { ok: true })
    }
    if (!archive.isOpen) throw new ApiError(423, 'locked', 'MailVault ist gesperrt. Bitte in MailVault das Kennwort eingeben.')
    const store = archive.store
    const id = Number(parts[1])
    const message = (): void => {
      if (!Number.isInteger(id) || !store.messageRow(id)) throw new ApiError(404, 'not_found', 'Nachricht nicht gefunden')
    }

    if (at('GET', 'folders')) return this.json(res, 200, store.folderTree())
    if (at('GET', 'messages')) {
      const folder = Number(url.searchParams.get('folder') ?? ROOT_FOLDER)
      if (!Number.isInteger(folder)) throw new ApiError(400, 'bad_request', 'Ungültiger Ordner')
      return this.json(res, 200, store.list({ folderId: folder, includeSubfolders: url.searchParams.get('sub') === '1', ...paging(url.searchParams) }))
    }
    if (at('POST', 'search')) {
      const p = paging(body)
      return this.json(res, 200, store.search(searchQuery(body), p.sort, p.desc, p.limit, p.offset))
    }
    if (at('GET', 'messages', '*')) {
      message()
      return this.json(res, 200, await messageDetail(store, id))
    }
    if (at('GET', 'messages', '*', 'raw')) {
      message()
      const raw = store.rawMessage(id)
      res.writeHead(200, { 'Content-Type': 'message/rfc822', 'Content-Length': raw.length, 'Cache-Control': 'no-store' })
      return void res.end(raw)
    }
    if (at('GET', 'messages', '*', 'attachments', '*')) {
      message()
      const a = await attachmentContent(store, id, Number(parts[3])).catch(() => {
        throw new ApiError(404, 'not_found', 'Anhang nicht gefunden')
      })
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream', 'Content-Length': a.content.length, 'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(a.filename)}`
      })
      return void res.end(a.content)
    }
    if (at('POST', 'archive')) return this.json(res, 200, await this.archiveMessage(body))
    throw new ApiError(404, 'not_found', 'Unbekannte Adresse')
  }

  // Archives one message sent by a mail program ("Jetzt archivieren"). Never creates a duplicate:
  // if the same server message or the same content is already in the archive, only its origin is noted.
  async archiveMessage(b: Record<string, unknown>): Promise<{ id: number; created: boolean }> {
    const { archive, busy } = this.deps
    const notBusy = (): void => {
      if (busy() || archive.store.db.isTransaction) throw new ApiError(409, 'busy', 'MailVault archiviert gerade. Bitte in einigen Sekunden erneut versuchen.')
    }
    notBusy()
    if (typeof b.raw !== 'string' || !b.raw) throw new ApiError(400, 'bad_request', 'Die Nachricht fehlt (Feld „raw“, Base64)')
    const raw = Buffer.from(b.raw, 'base64')
    if (!raw.length) throw new ApiError(400, 'bad_request', 'Die Nachricht ist leer')
    const folder = Array.isArray(b.folder) ? b.folder.filter((s): s is string => typeof s === 'string').map((s) => s.trim().slice(0, 200)).filter(Boolean).slice(0, 20) : []
    const o = origin(b.origin)
    const serverSize = Number.isInteger(b.serverSize) ? Number(b.serverSize) : undefined
    const date = Number.isFinite(b.date) ? Number(b.date) : undefined
    const hash = hashRaw(raw)
    const store = archive.store

    const known = o ? store.originMessage(o) : undefined
    if (known && known.hash === hash) return { id: known.id, created: false }
    const existing = store.archivedMessageByHash(hash)
    if (existing) {
      if (o) store.recordOrigin(existing.id, o, { folderId: existing.folderId, profileId: null, verified: true, serverSize })
      return { id: existing.id, created: false }
    }
    const prepared = await prepareMessage(raw, ROOT_FOLDER, enabledExtensions(archive.indexSettings()), date)
    notBusy()
    return store.tx(() => {
      const folderId = store.ensureFolderPath(ROOT_FOLDER, ['Sendma', ...folder])
      store.addMessage({ ...prepared, folderId })
      const id = store.messageIdOf(folderId, hash)!
      if (o) store.recordOrigin(id, o, { folderId, profileId: null, verified: true, serverSize })
      return { id, created: true }
    })
  }
}
