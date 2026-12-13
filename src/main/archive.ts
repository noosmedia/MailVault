import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { AttachmentIndexSettings } from '@shared/types'
import { KeyStore, pendingKeyPath, readKeyId } from './crypto'
import { Store } from './store'

const DB = 'archive.db'
const KEY = 'vault.key'

export const DEFAULT_INDEX: AttachmentIndexSettings = { text: false, pdf: false, office97: false, officeXml: false, openDocument: false, other: '' }

// Owns the key store and the database of one data directory.
export class Archive {
  keys: KeyStore
  private _store: Store | null = null

  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true })
    this.resolvePendingKey()
    this.keys = new KeyStore(join(dir, KEY))
    if (this.keys.isUnlocked) this.openStore()
  }

  // A key change was interrupted (crash, power loss). The database records which key its data is
  // encrypted with: keep the new key file if the re-encryption was committed, otherwise drop it.
  private resolvePendingKey(): void {
    const keyPath = join(this.dir, KEY)
    const pending = pendingKeyPath(keyPath)
    if (!existsSync(pending)) return
    let dbKeyId: string | undefined
    if (existsSync(this.dbPath)) {
      const db = new DatabaseSync(this.dbPath)
      try {
        dbKeyId = (db.prepare("SELECT value FROM meta WHERE key = 'keyId'").get() as { value?: string } | undefined)?.value
      } catch {
        dbKeyId = undefined
      } finally {
        db.close()
      }
    }
    if (dbKeyId !== undefined && dbKeyId === readKeyId(pending)) renameSync(pending, keyPath)
    else rmSync(pending, { force: true })
  }

  // Sets or changes the password. A new master key is created and every encrypted message and
  // profile is re-encrypted with it in one transaction, so an older copy of the key file (for
  // example from before the password was set) cannot decrypt the archive any more. Afterwards the
  // database file is rebuilt so that no pages encrypted with the old key remain in it.
  changePassword(password: string, current?: string): void {
    if (password.length < 4) throw new Error('Das Kennwort muss mindestens 4 Zeichen lang sein')
    if (this.keys.isProtected && !this.keys.verifyPassword(current ?? '')) throw new Error('Das aktuelle Kennwort ist falsch')
    const store = this.store
    const next = this.keys.createPendingKey(password)
    this.keys.writePending(next)
    try {
      store.tx(() => {
        const getBlob = store.db.prepare('SELECT data FROM blobs WHERE hash = ?')
        const setBlob = store.db.prepare('UPDATE blobs SET data = ? WHERE hash = ?')
        for (const { hash } of store.db.prepare('SELECT hash FROM blobs').all() as { hash: string }[]) {
          const row = getBlob.get(hash) as { data: Uint8Array }
          setBlob.run(this.keys.reseal(row.data, next), hash)
        }
        const setProfile = store.db.prepare('UPDATE profiles SET config = ? WHERE id = ?')
        for (const p of store.db.prepare('SELECT id, config FROM profiles').all() as { id: number; config: string }[]) {
          setProfile.run(this.keys.resealString(String(p.config), next), p.id)
        }
        store.setMeta('keyId', next.file.id!)
      })
    } catch (e) {
      this.keys.discardPending()
      throw e
    }
    this.keys.commitPending(next)
    try {
      store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
      store.db.exec('VACUUM')
      store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    } catch (e) {
      throw new Error(`Das Kennwort wurde gesetzt, aber die Datenbank konnte nicht bereinigt werden: ${(e as Error).message}. Bitte unter Verwaltung „Speicher freigeben“ ausführen.`)
    }
  }

  get dbPath(): string {
    return join(this.dir, DB)
  }

  get store(): Store {
    if (!this._store) throw new Error('Archiv ist gesperrt')
    return this._store
  }

  get isOpen(): boolean {
    return this._store !== null
  }

  unlock(password: string): boolean {
    if (!this.keys.unlock(password)) return false
    this.openStore()
    return true
  }

  private openStore(): void {
    this._store = new Store(this.dbPath, this.keys)
  }

  indexSettings(): AttachmentIndexSettings {
    const raw = this.store.getMeta('attachmentIndex')
    return raw ? { ...DEFAULT_INDEX, ...JSON.parse(raw) } : DEFAULT_INDEX
  }

  backupTo(target: string): string {
    const dest = join(target, 'MailVaultData')
    mkdirSync(dest, { recursive: true })
    const db = join(dest, DB)
    if (existsSync(db)) rmSync(db)
    this.store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    this.store.db.prepare('VACUUM INTO ?').run(db)
    copyFileSync(join(this.dir, KEY), join(dest, KEY))
    return dest
  }

  // Replaces the current archive with a backup folder (one that contains archive.db + vault.key).
  restoreFrom(source: string): void {
    const src = existsSync(join(source, DB)) ? source : join(source, 'MailVaultData')
    if (!existsSync(join(src, DB)) || !existsSync(join(src, KEY))) throw new Error('Im gewählten Ordner wurde keine MailVault-Sicherung gefunden')
    this._store?.close()
    this._store = null
    for (const f of [DB, `${DB}-wal`, `${DB}-shm`]) rmSync(join(this.dir, f), { force: true })
    copyFileSync(join(src, DB), join(this.dir, DB))
    copyFileSync(join(src, KEY), join(this.dir, KEY))
    this.keys = new KeyStore(join(this.dir, KEY))
    if (this.keys.isUnlocked) this.openStore()
  }

  close(): void {
    this._store?.close()
    this._store = null
  }
}
