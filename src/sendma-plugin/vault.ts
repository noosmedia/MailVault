// Archive access for the Sendma plugin. Runs inside Sendma (plain Node, no Electron) and opens the
// MailVault archive directly, so MailVault itself does not have to be running. The master key was
// handed over by MailVault when the plugin was installed and is kept encrypted with Sendma's key.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { ArchiveProfileConfig, AttachmentIndexSettings, DateRange, SearchQuery, SortField } from '@shared/types'
import { enabledExtensions } from '../main/attachText'
import { KeyStore } from '../main/crypto'
import { hashRaw, prepareMessage } from '../main/parse'
import { ROOT_FOLDER, Store, type ServerOrigin } from '../main/store'

export const DEFAULT_INDEX: AttachmentIndexSettings = { text: false, pdf: false, office97: false, officeXml: false, openDocument: false, other: '' }

// Written by MailVault into <Sendma config>/plugin-data/mailvault/config.json.
export interface PluginConfig {
  dataDir: string
  keyId?: string
  key?: string // master key, base64, encrypted with Sendma's secret.key
  mailvaultVersion?: string
}

export class VaultError extends Error {
  constructor(readonly code: 'setup' | 'missing' | 'key' | 'busy', message: string) {
    super(message)
  }
}

export class Vault {
  private store: Store | null = null
  private stamp = ''

  constructor(private readConfig: () => PluginConfig | null, private decrypt: (s: string) => string) {}

  // The open archive. Reopened automatically when MailVault replaced the database or the key file
  // (restore of a backup, password change).
  open(): Store {
    const cfg = this.readConfig()
    if (!cfg?.dataDir) throw new VaultError('setup', 'Das MailVault-Plugin ist nicht vollständig eingerichtet. Bitte in MailVault unter Verwaltung → Mailprogramme „Plugin installieren“ wählen.')
    const dbPath = join(cfg.dataDir, 'archive.db')
    const keyPath = join(cfg.dataDir, 'vault.key')
    if (!existsSync(dbPath) || !existsSync(keyPath)) throw new VaultError('missing', `Das MailVault-Archiv wurde nicht gefunden (${cfg.dataDir}).`)
    if (existsSync(keyPath + '.new')) throw new VaultError('busy', 'MailVault ändert gerade das Kennwort des Archivs.')
    const db = statSync(dbPath)
    const key = statSync(keyPath)
    const stamp = `${db.ino}:${key.ino}:${key.mtimeMs}:${cfg.keyId ?? ''}:${cfg.key ?? ''}`
    if (this.store && stamp === this.stamp) return this.store
    this.close()
    const keys = new KeyStore(keyPath)
    if (!keys.isUnlocked) {
      let master: Buffer | null = null
      try {
        master = cfg.key ? Buffer.from(this.decrypt(cfg.key), 'base64') : null
      } catch {
        master = null
      }
      if (!master || !keys.useKey(master, cfg.keyId)) {
        throw new VaultError('key', 'Der Archiv-Schlüssel ist nicht mehr gültig, weil das Kennwort in MailVault geändert wurde. MailVault erneuert ihn beim nächsten Öffnen von selbst.')
      }
    }
    const store = new Store(dbPath, keys)
    if (!keyFits(store, keys)) {
      store.close()
      throw new VaultError('key', 'Der Archiv-Schlüssel passt nicht zu diesem Archiv. MailVault erneuert ihn beim nächsten Öffnen von selbst.')
    }
    this.store = store
    this.stamp = stamp
    return this.store
  }

  close(): void {
    try {
      this.store?.close()
    } catch {
      // already closed
    }
    this.store = null
    this.stamp = ''
  }
}

// Checks the key against something encrypted in the archive (a message or a profile), if there is anything yet.
function keyFits(store: Store, keys: KeyStore): boolean {
  try {
    const blob = store.db.prepare('SELECT data FROM blobs LIMIT 1').get() as { data: Uint8Array } | undefined
    if (blob) keys.open(blob.data)
    const prof = store.db.prepare('SELECT config FROM profiles LIMIT 1').get() as { config: string } | undefined
    if (prof) keys.openString(String(prof.config))
    return true
  } catch {
    return false
  }
}

export function readJsonFile<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    return null
  }
}

export function indexExtensions(store: Store): Set<string> {
  const raw = store.getMeta('attachmentIndex')
  let s = DEFAULT_INDEX
  try {
    if (raw) s = { ...DEFAULT_INDEX, ...JSON.parse(raw) }
  } catch {
    s = DEFAULT_INDEX
  }
  return enabledExtensions(s)
}

// ---- search ----

const BOOL_FIELDS = ['inSubject', 'inAddresses', 'inBody', 'inAttachmentNames', 'inAttachmentContents', 'includeSubfolders', 'withAttachments', 'withoutAttachments'] as const

function dateRange(v: unknown): DateRange {
  const d = v as Record<string, unknown> | null
  if (d?.kind === 'lastDays' && Number.isFinite(d.days)) return { kind: 'lastDays', days: Number(d.days) }
  if (d?.kind === 'between' && Number.isFinite(d.from) && Number.isFinite(d.to)) return { kind: 'between', from: Number(d.from), to: Number(d.to) }
  return { kind: 'none' }
}

// A full search query from what the client sent; unknown or wrongly typed fields are ignored.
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

export function paging(get: (k: string) => unknown): { sort: SortField; desc: boolean; offset: number; limit: number } {
  const sort = String(get('sort') ?? 'date')
  const desc = get('desc')
  return {
    sort: sort === 'from' || sort === 'subject' ? sort : 'date',
    desc: !(desc === false || desc === '0' || desc === 'false'),
    offset: Math.max(0, Math.floor(Number(get('offset') ?? 0)) || 0),
    limit: Math.min(500, Math.max(1, Math.floor(Number(get('limit') ?? 80)) || 80))
  }
}

// ---- archiving ----

// A Sendma mail account as far as the archive needs it.
export interface SendmaAccountInfo {
  id: number
  email: string
  username: string
  imap_host: string
}

// Same account key as MailVault's own IMAP profiles ("user@host"), so a mail that MailVault already
// archived through an IMAP profile is recognised and not archived a second time.
export function accountKey(a: Pick<SendmaAccountInfo, 'username' | 'email' | 'imap_host'>): string {
  return `${a.username || a.email}@${a.imap_host}`.toLowerCase()
}

// Archive folder for a Sendma account: the target folder of a MailVault IMAP profile for the same
// account if there is one (the mails then land next to what that profile archived), otherwise a
// folder named after the e-mail address.
export function accountFolder(store: Store, a: SendmaAccountInfo): number {
  const user = (a.username || a.email).toLowerCase()
  const host = a.imap_host.toLowerCase()
  for (const p of store.profiles('archive')) {
    const c = p.config as ArchiveProfileConfig
    if (c.type === 'imap' && c.imap && c.imap.user.toLowerCase() === user && c.imap.host.toLowerCase() === host) {
      return store.childFolder(ROOT_FOLDER, c.targetFolderName || p.name)
    }
  }
  return store.childFolder(ROOT_FOLDER, a.email)
}

export interface ArchiveInput {
  raw: Buffer
  origin?: ServerOrigin
  baseFolder: () => number
  folder: string[] // mailbox path below the base folder
  serverSize?: number
  date?: number
}

// Archives one message. Never creates a duplicate: if this server message or the same content is
// already in the archive, only its origin is noted.
export async function archiveRaw(store: Store, exts: Set<string>, m: ArchiveInput): Promise<{ id: number; created: boolean; hash: string }> {
  const hash = hashRaw(m.raw)
  const known = m.origin ? store.originMessage(m.origin) : undefined
  if (known && known.hash === hash) return { id: known.id, created: false, hash }
  const existing = store.archivedMessageByHash(hash)
  if (existing) {
    if (m.origin) store.recordOrigin(existing.id, m.origin, { folderId: existing.folderId, profileId: null, verified: true, serverSize: m.serverSize })
    return { id: existing.id, created: false, hash }
  }
  const prepared = await prepareMessage(m.raw, ROOT_FOLDER, exts, m.date)
  return store.tx(() => {
    const folderId = store.ensureFolderPath(m.baseFolder(), m.folder)
    store.addMessage({ ...prepared, folderId })
    const id = store.messageIdOf(folderId, hash)!
    if (m.origin) store.recordOrigin(id, m.origin, { folderId, profileId: null, verified: true, serverSize: m.serverSize })
    return { id, created: true, hash }
  })
}

// ---- restore ----

export interface SendmaFolderInfo {
  id: number
  account_id: number
  path: string
}

export interface RestoreTarget {
  accountId: number
  folderId: number
  account: string // e-mail address
  mailbox: string
}

// Where an archived message originally was, as a folder that exists in Sendma (null if unknown or
// the account/folder is not in Sendma).
export function originalTarget(store: Store, id: number, accounts: SendmaAccountInfo[], folders: SendmaFolderInfo[]): RestoreTarget | null {
  for (const o of store.originsOf(id)) {
    const acc = accounts.find((a) => accountKey(a) === o.account.toLowerCase())
    if (!acc) continue
    const f = folders.find((x) => x.account_id === acc.id && x.path === o.mailbox)
    if (f) return { accountId: acc.id, folderId: f.id, account: acc.email, mailbox: o.mailbox }
  }
  return null
}
