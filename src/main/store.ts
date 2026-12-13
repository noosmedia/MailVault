import { DatabaseSync, type StatementSync } from 'node:sqlite'
import type {
  FolderNode, JobResult, ListQuery, MessageSummary, Profile, ResultStatus, Schedule, SearchFolder, SearchQuery, DateRange
} from '@shared/types'
import type { KeyStore } from './crypto'

export const ROOT_FOLDER = 1

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS folders (
  id INTEGER PRIMARY KEY,
  parent_id INTEGER REFERENCES folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS folders_parent ON folders(parent_id);
CREATE TABLE IF NOT EXISTS blobs (hash TEXT PRIMARY KEY, data BLOB NOT NULL, raw_size INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
  hash TEXT NOT NULL,
  message_id TEXT,
  subject TEXT, from_addr TEXT, to_addr TEXT, cc_addr TEXT, bcc_addr TEXT,
  date INTEGER, archived_at INTEGER, size INTEGER,
  has_attachments INTEGER, attachment_names TEXT, priority INTEGER, signed INTEGER,
  UNIQUE(folder_id, hash)
);
CREATE INDEX IF NOT EXISTS messages_folder_date ON messages(folder_id, date);
CREATE INDEX IF NOT EXISTS messages_hash ON messages(hash);
CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(
  subject, addrs, body, attnames, atttext,
  content='', contentless_delete=1, tokenize="unicode61 remove_diacritics 2"
);
CREATE TABLE IF NOT EXISTS search_folders (id INTEGER PRIMARY KEY, name TEXT NOT NULL, query TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS profiles (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, config TEXT NOT NULL,
  last_run INTEGER, last_result TEXT
);
CREATE TABLE IF NOT EXISTS results (
  id INTEGER PRIMARY KEY, profile_id INTEGER, name TEXT, kind TEXT, status TEXT,
  new_count INTEGER, started INTEGER, ended INTEGER, host TEXT, log TEXT
);
CREATE TABLE IF NOT EXISTS source_state (profile_id INTEGER, key TEXT, value TEXT, PRIMARY KEY(profile_id, key));
`

export interface NewMessage {
  folderId: number
  raw: Buffer
  hash: string
  messageId: string
  subject: string
  from: string
  to: string
  cc: string
  bcc: string
  date: number
  hasAttachments: boolean
  attachmentNames: string
  priority: number
  signed: boolean
  body: string
  attachmentText: string
}

type Row = Record<string, unknown>

// "<abc@host>", " abc@host " → "abc@host" (mail parser and IMAP envelope may differ in brackets/whitespace).
export function normalizeMessageId(id: string | undefined | null): string {
  return (id ?? '').trim().replace(/^<+|>+$/g, '').trim()
}

export class Store {
  readonly db: DatabaseSync
  private stmts = new Map<string, StatementSync>()

  constructor(path: string, private keys: KeyStore) {
    this.db = new DatabaseSync(path)
    this.db.exec(SCHEMA)
    const cols = (this.db.prepare('PRAGMA table_info(profiles)').all() as Row[]).map((c) => String(c.name))
    if (!cols.includes('schedule')) this.db.exec('ALTER TABLE profiles ADD COLUMN schedule TEXT')
    if (!cols.includes('next_run')) this.db.exec('ALTER TABLE profiles ADD COLUMN next_run INTEGER')
    if (!this.db.prepare('SELECT 1 FROM folders WHERE id = ?').get(ROOT_FOLDER)) {
      this.db.prepare('INSERT INTO folders (id, parent_id, name) VALUES (?, NULL, ?)').run(ROOT_FOLDER, 'Eigenes Archiv')
    }
  }

  close(): void {
    this.db.close()
  }

  private q(sql: string): StatementSync {
    let s = this.stmts.get(sql)
    if (!s) {
      s = this.db.prepare(sql)
      this.stmts.set(sql, s)
    }
    return s
  }

  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN')
    try {
      const r = fn()
      this.db.exec('COMMIT')
      return r
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  // ---- meta / settings ----

  getMeta(key: string, fallback = ''): string {
    const r = this.q('SELECT value FROM meta WHERE key = ?').get(key) as Row | undefined
    return r ? String(r.value) : fallback
  }

  setMeta(key: string, value: string): void {
    this.q('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
  }

  // ---- folders ----

  folderTree(): FolderNode {
    const rows = this.q('SELECT id, parent_id, name FROM folders ORDER BY name COLLATE NOCASE').all() as Row[]
    const counts = new Map<number, number>()
    for (const r of this.q('SELECT folder_id, COUNT(*) AS n FROM messages GROUP BY folder_id').all() as Row[]) {
      counts.set(Number(r.folder_id), Number(r.n))
    }
    const nodes = new Map<number, FolderNode>()
    for (const r of rows) {
      const id = Number(r.id)
      nodes.set(id, { id, parentId: r.parent_id === null ? null : Number(r.parent_id), name: String(r.name), count: counts.get(id) ?? 0, children: [] })
    }
    for (const n of nodes.values()) if (n.parentId !== null) nodes.get(n.parentId)?.children.push(n)
    return nodes.get(ROOT_FOLDER)!
  }

  folderPath(id: number): string {
    const parts: string[] = []
    let cur: number | null = id
    while (cur !== null && cur !== ROOT_FOLDER) {
      const r = this.q('SELECT parent_id, name FROM folders WHERE id = ?').get(cur) as Row | undefined
      if (!r) break
      parts.unshift(String(r.name))
      cur = r.parent_id === null ? null : Number(r.parent_id)
    }
    return parts.join('/')
  }

  childFolder(parentId: number, name: string): number {
    const r = this.q('SELECT id FROM folders WHERE parent_id = ? AND name = ?').get(parentId, name) as Row | undefined
    if (r) return Number(r.id)
    return Number(this.q('INSERT INTO folders (parent_id, name) VALUES (?, ?)').run(parentId, name).lastInsertRowid)
  }

  ensureFolderPath(parentId: number, segments: string[]): number {
    let id = parentId
    for (const s of segments) if (s) id = this.childFolder(id, s)
    return id
  }

  renameFolder(id: number, name: string): void {
    if (id === ROOT_FOLDER) throw new Error('Der Stammordner kann nicht umbenannt werden')
    this.q('UPDATE folders SET name = ? WHERE id = ?').run(name, id)
  }

  moveFolder(id: number, newParent: number): void {
    if (id === ROOT_FOLDER) throw new Error('Der Stammordner kann nicht verschoben werden')
    if (this.descendantIds(id).includes(newParent)) throw new Error('Ein Ordner kann nicht in sich selbst verschoben werden')
    this.q('UPDATE folders SET parent_id = ? WHERE id = ?').run(newParent, id)
  }

  deleteFolder(id: number): void {
    if (id === ROOT_FOLDER) throw new Error('Der Stammordner kann nicht gelöscht werden')
    const ids = this.descendantIds(id)
    this.tx(() => {
      for (const fid of ids) {
        for (const r of this.q('SELECT id FROM messages WHERE folder_id = ?').all(fid) as Row[]) this.q('DELETE FROM fts WHERE rowid = ?').run(Number(r.id))
      }
      this.q('DELETE FROM folders WHERE id = ?').run(id)
    })
  }

  descendantIds(id: number): number[] {
    const rows = this.q(`WITH RECURSIVE d(id) AS (SELECT ? UNION ALL SELECT f.id FROM folders f JOIN d ON f.parent_id = d.id) SELECT id FROM d`).all(id) as Row[]
    return rows.map((r) => Number(r.id))
  }

  // ---- messages ----

  hasMessage(folderId: number, hash: string): boolean {
    return !!this.q('SELECT 1 FROM messages WHERE folder_id = ? AND hash = ?').get(folderId, hash)
  }

  // True if a message with exactly this content is stored in the archive (in any folder, content present).
  // Used before anything is deleted on a mail server.
  hasArchivedHash(hash: string): boolean {
    return !!this.q('SELECT 1 FROM messages m JOIN blobs b ON b.hash = m.hash WHERE m.hash = ? LIMIT 1').get(hash)
  }

  // All Message-IDs in the archive, normalized (see normalizeMessageId).
  archivedMessageIds(): Set<string> {
    const out = new Set<string>()
    for (const r of this.q("SELECT DISTINCT message_id FROM messages WHERE message_id IS NOT NULL AND message_id <> ''").all() as Row[]) {
      const id = normalizeMessageId(String(r.message_id))
      if (id) out.add(id)
    }
    return out
  }

  addMessage(m: NewMessage): boolean {
    if (this.hasMessage(m.folderId, m.hash)) return false
    if (!this.q('SELECT 1 FROM blobs WHERE hash = ?').get(m.hash)) {
      this.q('INSERT INTO blobs (hash, data, raw_size) VALUES (?, ?, ?)').run(m.hash, this.keys.seal(m.raw), m.raw.length)
    }
    const id = Number(
      this.q(`INSERT INTO messages (folder_id, hash, message_id, subject, from_addr, to_addr, cc_addr, bcc_addr, date, archived_at, size,
        has_attachments, attachment_names, priority, signed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        m.folderId, m.hash, m.messageId, m.subject, m.from, m.to, m.cc, m.bcc, m.date, Date.now(), m.raw.length,
        m.hasAttachments ? 1 : 0, m.attachmentNames, m.priority, m.signed ? 1 : 0
      ).lastInsertRowid
    )
    this.q('INSERT INTO fts (rowid, subject, addrs, body, attnames, atttext) VALUES (?, ?, ?, ?, ?, ?)').run(
      id, m.subject, [m.from, m.to, m.cc, m.bcc].join(' '), m.body, m.attachmentNames, m.attachmentText
    )
    return true
  }

  replaceIndex(id: number, m: Pick<NewMessage, 'subject' | 'from' | 'to' | 'cc' | 'bcc' | 'body' | 'attachmentNames' | 'attachmentText'>): void {
    this.q('DELETE FROM fts WHERE rowid = ?').run(id)
    this.q('INSERT INTO fts (rowid, subject, addrs, body, attnames, atttext) VALUES (?, ?, ?, ?, ?, ?)').run(
      id, m.subject, [m.from, m.to, m.cc, m.bcc].join(' '), m.body, m.attachmentNames, m.attachmentText
    )
  }

  clearIndex(): void {
    this.db.exec(`DELETE FROM fts`)
  }

  rawMessage(id: number): Buffer {
    const r = this.q('SELECT b.data FROM messages m JOIN blobs b ON b.hash = m.hash WHERE m.id = ?').get(id) as Row | undefined
    if (!r) throw new Error('Nachricht nicht gefunden')
    return this.keys.open(r.data as Uint8Array)
  }

  messageRow(id: number): Row | undefined {
    return this.q('SELECT * FROM messages WHERE id = ?').get(id) as Row | undefined
  }

  deleteMessages(ids: number[]): void {
    this.tx(() => {
      for (const id of ids) {
        this.q('DELETE FROM fts WHERE rowid = ?').run(id)
        this.q('DELETE FROM messages WHERE id = ?').run(id)
      }
    })
  }

  moveMessages(ids: number[], folderId: number): void {
    this.tx(() => {
      for (const id of ids) {
        const r = this.messageRow(id)
        if (!r) continue
        if (this.hasMessage(folderId, String(r.hash))) {
          this.q('DELETE FROM fts WHERE rowid = ?').run(id)
          this.q('DELETE FROM messages WHERE id = ?').run(id)
        } else {
          this.q('UPDATE messages SET folder_id = ? WHERE id = ?').run(folderId, id)
        }
      }
    })
  }

  messageIdsInFolders(folderIds: number[]): number[] {
    const out: number[] = []
    for (const f of folderIds) for (const r of this.q('SELECT id FROM messages WHERE folder_id = ? ORDER BY date').all(f) as Row[]) out.push(Number(r.id))
    return out
  }

  allMessageIds(): number[] {
    return (this.q('SELECT id FROM messages ORDER BY id').all() as Row[]).map((r) => Number(r.id))
  }

  list(query: ListQuery): { total: number; items: MessageSummary[] } {
    const folders = query.folderId === undefined ? null : query.includeSubfolders ? this.descendantIds(query.folderId) : [query.folderId]
    const where = folders ? `WHERE folder_id IN (${folders.map(() => '?').join(',')})` : ''
    const args = folders ?? []
    const order = { date: 'date', from: 'from_addr COLLATE NOCASE', subject: 'subject COLLATE NOCASE' }[query.sort]
    const total = Number((this.db.prepare(`SELECT COUNT(*) AS n FROM messages ${where}`).get(...args) as Row).n)
    const rows = this.db.prepare(`SELECT * FROM messages ${where} ORDER BY ${order} ${query.desc ? 'DESC' : 'ASC'}, id LIMIT ? OFFSET ?`)
      .all(...args, query.limit, query.offset) as Row[]
    return { total, items: rows.map(toSummary) }
  }

  search(s: SearchQuery, sort: ListQuery['sort'], desc: boolean, limit: number, offset: number): { total: number; items: MessageSummary[] } {
    const where: string[] = []
    const args: (string | number)[] = []
    const match = ftsExpression(s)
    if (match) {
      where.push('m.id IN (SELECT rowid FROM fts WHERE fts MATCH ?)')
      args.push(match)
    }
    if (s.folderId !== null) {
      const ids = s.includeSubfolders ? this.descendantIds(s.folderId) : [s.folderId]
      where.push(`m.folder_id IN (${ids.map(() => '?').join(',')})`)
      args.push(...ids)
    }
    if (s.from.trim()) {
      where.push('m.from_addr LIKE ?')
      args.push(`%${s.from.trim()}%`)
    }
    if (s.to.trim()) {
      where.push('(m.to_addr LIKE ? OR m.cc_addr LIKE ? OR m.bcc_addr LIKE ?)')
      const v = `%${s.to.trim()}%`
      args.push(v, v, v)
    }
    rangeClause('m.date', s.date, where, args)
    rangeClause('m.archived_at', s.archivedDate, where, args)
    if (s.withAttachments && !s.withoutAttachments) where.push('m.has_attachments = 1')
    if (!s.withAttachments && s.withoutAttachments) where.push('m.has_attachments = 0')
    if (!s.withAttachments && !s.withoutAttachments) where.push('0')
    if (s.size.kind === 'atLeast') { where.push('m.size >= ?'); args.push(s.size.kb * 1024) }
    if (s.size.kind === 'atMost') { where.push('m.size <= ?'); args.push(s.size.kb * 1024) }
    if (s.size.kind === 'between') { where.push('m.size BETWEEN ? AND ?'); args.push(s.size.minKb * 1024, s.size.maxKb * 1024) }
    if (s.priority === 'high') where.push('m.priority < 3')
    if (s.priority === 'normal') where.push('m.priority = 3')
    if (s.priority === 'low') where.push('m.priority > 3')
    const w = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const order = { date: 'm.date', from: 'm.from_addr COLLATE NOCASE', subject: 'm.subject COLLATE NOCASE' }[sort]
    const total = Number((this.db.prepare(`SELECT COUNT(*) AS n FROM messages m ${w}`).get(...args) as Row).n)
    const rows = this.db.prepare(`SELECT m.* FROM messages m ${w} ORDER BY ${order} ${desc ? 'DESC' : 'ASC'}, m.id LIMIT ? OFFSET ?`)
      .all(...args, limit, offset) as Row[]
    return { total, items: rows.map(toSummary) }
  }

  stats(): { messages: number; rawBytes: number } {
    const r = this.q('SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS s FROM messages').get() as Row
    return { messages: Number(r.n), rawBytes: Number(r.s) }
  }

  // ---- blobs / maintenance ----

  orphanBlobCount(): number {
    return Number((this.q('SELECT COUNT(*) AS n FROM blobs WHERE hash NOT IN (SELECT hash FROM messages)').get() as Row).n)
  }

  removeOrphanBlobs(): number {
    return Number(this.q('DELETE FROM blobs WHERE hash NOT IN (SELECT hash FROM messages)').run().changes)
  }

  *iterateBlobs(): Generator<{ hash: string; data: Uint8Array }> {
    let last = ''
    const stmt = this.db.prepare('SELECT hash, data FROM blobs WHERE hash > ? ORDER BY hash LIMIT 200')
    for (;;) {
      const rows = stmt.all(last) as Row[]
      if (!rows.length) return
      for (const r of rows) yield { hash: String(r.hash), data: r.data as Uint8Array }
      last = String(rows[rows.length - 1].hash)
    }
  }

  blobCount(): number {
    return Number((this.q('SELECT COUNT(*) AS n FROM blobs').get() as Row).n)
  }

  // ---- search folders ----

  searchFolders(): SearchFolder[] {
    return (this.q('SELECT * FROM search_folders ORDER BY name COLLATE NOCASE').all() as Row[]).map((r) => ({
      id: Number(r.id), name: String(r.name), query: JSON.parse(String(r.query)) as SearchQuery
    }))
  }

  saveSearchFolder(name: string, query: SearchQuery, id?: number): number {
    if (id) {
      this.q('UPDATE search_folders SET name = ?, query = ? WHERE id = ?').run(name, JSON.stringify(query), id)
      return id
    }
    return Number(this.q('INSERT INTO search_folders (name, query) VALUES (?, ?)').run(name, JSON.stringify(query)).lastInsertRowid)
  }

  deleteSearchFolder(id: number): void {
    this.q('DELETE FROM search_folders WHERE id = ?').run(id)
  }

  // ---- profiles (config is encrypted because it holds credentials) ----

  profiles(kind?: Profile['kind']): Profile[] {
    const rows = (kind ? this.q('SELECT * FROM profiles WHERE kind = ? ORDER BY name COLLATE NOCASE').all(kind) : this.q('SELECT * FROM profiles ORDER BY name COLLATE NOCASE').all()) as Row[]
    return rows.map((r) => this.toProfile(r))
  }

  profile(id: number): Profile | null {
    const r = this.q('SELECT * FROM profiles WHERE id = ?').get(id) as Row | undefined
    return r ? this.toProfile(r) : null
  }

  setSchedule(id: number, schedule: Schedule | null, nextRun: number | null): void {
    this.q('UPDATE profiles SET schedule = ?, next_run = ? WHERE id = ?').run(schedule ? JSON.stringify(schedule) : null, nextRun, id)
  }

  setNextRun(id: number, nextRun: number | null): void {
    this.q('UPDATE profiles SET next_run = ? WHERE id = ?').run(nextRun, id)
  }

  saveProfile(p: Pick<Profile, 'kind' | 'name' | 'config'> & { id?: number }): number {
    const cfg = this.keys.sealString(JSON.stringify(p.config))
    if (p.id) {
      this.q('UPDATE profiles SET name = ?, config = ? WHERE id = ?').run(p.name, cfg, p.id)
      return p.id
    }
    return Number(this.q('INSERT INTO profiles (kind, name, config) VALUES (?, ?, ?)').run(p.kind, p.name, cfg).lastInsertRowid)
  }

  renameProfile(id: number, name: string): void {
    this.q('UPDATE profiles SET name = ? WHERE id = ?').run(name, id)
  }

  deleteProfile(id: number): void {
    this.q('DELETE FROM profiles WHERE id = ?').run(id)
    this.q('DELETE FROM source_state WHERE profile_id = ?').run(id)
  }

  markProfileRun(id: number, status: ResultStatus): void {
    this.q('UPDATE profiles SET last_run = ?, last_result = ? WHERE id = ?').run(Date.now(), status, id)
  }

  private toProfile(r: Row): Profile {
    return {
      id: Number(r.id), kind: r.kind as Profile['kind'], name: String(r.name),
      config: JSON.parse(this.keys.openString(String(r.config))),
      lastRun: r.last_run === null ? null : Number(r.last_run), lastResult: (r.last_result as ResultStatus) ?? null,
      schedule: r.schedule ? (JSON.parse(String(r.schedule)) as Schedule) : null, nextRun: r.next_run === null || r.next_run === undefined ? null : Number(r.next_run)
    }
  }

  // ---- source state (incremental sync markers) ----

  getState(profileId: number, key: string): string | null {
    const r = this.q('SELECT value FROM source_state WHERE profile_id = ? AND key = ?').get(profileId, key) as Row | undefined
    return r ? String(r.value) : null
  }

  setState(profileId: number, key: string, value: string): void {
    this.q('INSERT INTO source_state (profile_id, key, value) VALUES (?, ?, ?) ON CONFLICT(profile_id, key) DO UPDATE SET value = excluded.value').run(profileId, key, value)
  }

  // ---- results ----

  addResult(r: Omit<JobResult, 'id'>): number {
    return Number(this.q('INSERT INTO results (profile_id, name, kind, status, new_count, started, ended, host, log) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(r.profileId, r.name, r.kind, r.status, r.newCount, r.started, r.ended, r.host, r.log).lastInsertRowid)
  }

  results(filter: { from: number; to: number; profileId: number | null; status: ResultStatus | 'all' }): JobResult[] {
    const where = ['started BETWEEN ? AND ?']
    const args: (number | string)[] = [filter.from, filter.to]
    if (filter.profileId !== null) { where.push('profile_id = ?'); args.push(filter.profileId) }
    if (filter.status !== 'all') { where.push('status = ?'); args.push(filter.status) }
    return (this.db.prepare(`SELECT * FROM results WHERE ${where.join(' AND ')} ORDER BY started DESC`).all(...args) as Row[]).map((r) => ({
      id: Number(r.id), profileId: r.profile_id === null ? null : Number(r.profile_id), name: String(r.name), kind: r.kind as JobResult['kind'],
      status: r.status as ResultStatus, newCount: Number(r.new_count), started: Number(r.started), ended: Number(r.ended), host: String(r.host), log: String(r.log)
    }))
  }

  pruneResults(days: number): void {
    this.q('DELETE FROM results WHERE started < ?').run(Date.now() - days * 86400000)
  }
}

function toSummary(r: Row): MessageSummary {
  return {
    id: Number(r.id), folderId: Number(r.folder_id), subject: String(r.subject ?? ''), from: String(r.from_addr ?? ''), to: String(r.to_addr ?? ''),
    date: Number(r.date ?? 0), archivedAt: Number(r.archived_at ?? 0), size: Number(r.size ?? 0), hasAttachments: Number(r.has_attachments) === 1,
    priority: Number(r.priority ?? 3)
  }
}

function rangeClause(col: string, r: DateRange, where: string[], args: (string | number)[]): void {
  if (r.kind === 'lastDays') { where.push(`${col} >= ?`); args.push(Date.now() - r.days * 86400000) }
  if (r.kind === 'between') { where.push(`${col} BETWEEN ? AND ?`); args.push(r.from, r.to) }
}

// Turns user input like `rechnung auto* "neue adresse"` into an FTS5 expression restricted
// to the selected columns. Every term is quoted so FTS5 operators in user input stay literal.
export function ftsExpression(s: Pick<SearchQuery, 'text' | 'inSubject' | 'inAddresses' | 'inBody' | 'inAttachmentNames' | 'inAttachmentContents'>): string | null {
  const cols = [
    s.inSubject && 'subject', s.inAddresses && 'addrs', s.inBody && 'body', s.inAttachmentNames && 'attnames', s.inAttachmentContents && 'atttext'
  ].filter(Boolean) as string[]
  const terms: string[] = []
  const re = /"([^"]+)"|(\S+)/g
  for (let m; (m = re.exec(s.text)); ) {
    const raw = (m[1] ?? m[2]).trim()
    const prefix = !m[1] && raw.endsWith('*')
    const word = (prefix ? raw.slice(0, -1) : raw).replace(/"/g, '').replace(/\*/g, '')
    if (!word) continue
    terms.push(`"${word}"${prefix ? '*' : ''}`)
  }
  if (!terms.length || !cols.length) return null
  return `{${cols.join(' ')}} : (${terms.join(' AND ')})`
}
