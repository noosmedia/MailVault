// Archive access for the Sendma plugin. Runs inside Sendma (plain Node, no Electron) and only reads
// the MailVault archive, so MailVault itself does not have to be running. For a password-protected
// archive the user enters the MailVault password once in Sendma; the plugin then keeps the archive
// key encrypted with Sendma's own key.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { DateRange, SearchQuery, SortField } from '@shared/types'
import { KeyStore } from '../main/crypto'
import { Store } from '../main/store'

// Kept by the plugin in <Sendma config>/plugin-data/mailvault/config.json.
export interface PluginConfig {
  dataDir?: string
  keyId?: string
  key?: string // archive key, base64, encrypted with Sendma's secret.key
}

export class VaultError extends Error {
  constructor(readonly code: 'setup' | 'missing' | 'password' | 'busy', message: string) {
    super(message)
  }
}

const NEED_PASSWORD = 'Das MailVault-Archiv ist mit einem Kennwort geschützt. Bitte das MailVault-Kennwort einmal eingeben.'

function archiveFiles(dataDir: string): { dbPath: string; keyPath: string } {
  const dbPath = join(dataDir, 'archive.db')
  const keyPath = join(dataDir, 'vault.key')
  if (!existsSync(dbPath) || !existsSync(keyPath)) throw new VaultError('missing', `Im Ordner „${dataDir}“ wurde kein MailVault-Archiv gefunden.`)
  if (existsSync(keyPath + '.new')) throw new VaultError('busy', 'MailVault ändert gerade das Kennwort des Archivs. Bitte gleich noch einmal versuchen.')
  return { dbPath, keyPath }
}

// Checks a folder and, for a protected archive, the password. Returns what the plugin keeps:
// the folder and, if the archive is protected, the archive key (not yet encrypted).
export function checkArchive(dataDir: string, password: string): { dataDir: string; keyId?: string; key?: Buffer } {
  const { dbPath, keyPath } = archiveFiles(dataDir)
  const keys = new KeyStore(keyPath)
  if (keys.isProtected && !keys.unlock(password)) {
    throw new VaultError('password', password ? 'Das Kennwort ist falsch.' : NEED_PASSWORD)
  }
  const store = new Store(dbPath, keys)
  try {
    if (!keyFits(store, keys)) throw new VaultError('password', 'Der Schlüssel passt nicht zu diesem Archiv.')
  } finally {
    store.close()
  }
  return keys.isProtected ? { dataDir, keyId: keys.keyId, key: keys.exportKey() } : { dataDir }
}

export class Vault {
  private store: Store | null = null
  private stamp = ''

  constructor(private readConfig: () => PluginConfig, private decrypt: (s: string) => string) {}

  // The open archive. Reopened automatically when MailVault replaced the database or the key file
  // (restore of a backup, password change).
  open(): Store {
    const cfg = this.readConfig()
    if (!cfg.dataDir) throw new VaultError('setup', 'Bitte den Ordner des MailVault-Archivs angeben.')
    const { dbPath, keyPath } = archiveFiles(cfg.dataDir)
    const db = statSync(dbPath)
    const key = statSync(keyPath)
    const stamp = `${cfg.dataDir}:${db.ino}:${key.ino}:${key.mtimeMs}:${cfg.keyId ?? ''}:${cfg.key ?? ''}`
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
      // no key yet, or the password was changed in MailVault since: ask for it (again)
      if (!master || !keys.useKey(master, cfg.keyId)) throw new VaultError('password', NEED_PASSWORD)
    }
    const store = new Store(dbPath, keys)
    if (!keyFits(store, keys)) {
      store.close()
      throw new VaultError('password', NEED_PASSWORD)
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

// ---- restore ----

// A Sendma mail account as far as restoring needs it.
export interface SendmaAccountInfo {
  id: number
  email: string
  username: string
  imap_host: string
}

// Same account key as MailVault uses for the origin of a mail ("user@host").
export function accountKey(a: Pick<SendmaAccountInfo, 'username' | 'email' | 'imap_host'>): string {
  return `${a.username || a.email}@${a.imap_host}`.toLowerCase()
}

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
