import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { deflateRawSync, inflateRawSync } from 'node:zlib'

// Every message blob is compressed and encrypted with one random 256-bit master key.
// Without a password the master key sits in the key file as is; with a password it is
// wrapped with a scrypt-derived key, so the archive can only be opened after unlocking.
// Setting a password replaces the master key (see Archive.changePassword), so an older copy of
// the key file cannot decrypt the archive any more.

interface KeyFile {
  v: 1
  protected: boolean
  id?: string // random key id, also stored in the database (meta "keyId") after a key change
  key?: string // base64, unprotected
  salt?: string
  iv?: string
  tag?: string
  wrapped?: string
}

const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }
const BLOB_VERSION = 1

function gcmEncrypt(key: Buffer, plain: Buffer): { iv: Buffer; tag: Buffer; ct: Buffer } {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([c.update(plain), c.final()])
  return { iv, tag: c.getAuthTag(), ct }
}

function gcmDecrypt(key: Buffer, iv: Buffer, tag: Buffer, ct: Buffer): Buffer {
  const d = createDecipheriv('aes-256-gcm', key, iv)
  d.setAuthTag(tag)
  return Buffer.concat([d.update(ct), d.final()])
}

function newKeyId(): string {
  return randomBytes(8).toString('hex')
}

function wrapKey(key: Buffer, password: string, id: string | undefined): KeyFile {
  const salt = randomBytes(16)
  const kek = scryptSync(password, salt, 32, SCRYPT)
  const { iv, tag, ct } = gcmEncrypt(kek, key)
  return { v: 1, protected: true, id, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: tag.toString('base64'), wrapped: ct.toString('base64') }
}

function writeKeyFile(path: string, file: KeyFile): void {
  const tmp = path + '.tmp'
  writeFileSync(tmp, JSON.stringify(file, null, 2))
  renameSync(tmp, path)
}

// A new master key that is being introduced; written to "<key file>.new" until the database has
// been re-encrypted.
export interface PendingKey {
  key: Buffer
  file: KeyFile
}

export function pendingKeyPath(path: string): string {
  return path + '.new'
}

export function readKeyId(path: string): string | undefined {
  return (JSON.parse(readFileSync(path, 'utf8')) as KeyFile).id
}

export class KeyStore {
  private key: Buffer | null = null
  private file: KeyFile

  constructor(private path: string) {
    if (existsSync(path)) {
      this.file = JSON.parse(readFileSync(path, 'utf8')) as KeyFile
    } else {
      const key = randomBytes(32)
      this.file = { v: 1, protected: false, id: newKeyId(), key: key.toString('base64') }
      this.save()
    }
    if (!this.file.protected) this.key = Buffer.from(this.file.key!, 'base64')
  }

  get isProtected(): boolean {
    return this.file.protected
  }

  get isUnlocked(): boolean {
    return this.key !== null
  }

  get keyId(): string | undefined {
    return this.file.id
  }

  unlock(password: string): boolean {
    const key = this.unwrap(password)
    if (key) this.key = key
    return key !== null
  }

  verifyPassword(password: string): boolean {
    return this.unwrap(password) !== null
  }

  // The unlocked master key, for the Sendma plugin (which keeps it encrypted with Sendma's own key).
  exportKey(): Buffer {
    return Buffer.from(this.requireKey())
  }

  // Unlocks with a master key handed over earlier (Sendma plugin). The key must belong to this key
  // file (same key id); after a password change the key id changes and the old key is refused.
  // Key files of older versions have no id yet; then only the caller's check against the archive
  // content decides (a password change always writes a new id).
  useKey(key: Buffer, keyId: string | undefined): boolean {
    if (key.length !== 32 || (keyId ?? '') !== (this.file.id ?? '')) return false
    this.key = Buffer.from(key)
    return true
  }

  private unwrap(password: string): Buffer | null {
    if (!this.file.protected) return this.key
    try {
      const kek = scryptSync(password, Buffer.from(this.file.salt!, 'base64'), 32, SCRYPT)
      return gcmDecrypt(kek, Buffer.from(this.file.iv!, 'base64'), Buffer.from(this.file.tag!, 'base64'), Buffer.from(this.file.wrapped!, 'base64'))
    } catch {
      return null
    }
  }

  // Wraps the current master key with a password. Archive.changePassword uses a new key instead.
  setPassword(password: string): void {
    this.file = wrapKey(this.requireKey(), password, this.file.id)
    this.save()
  }

  removePassword(): void {
    const key = this.requireKey()
    this.file = { v: 1, protected: false, id: this.file.id, key: key.toString('base64') }
    this.save()
  }

  // ---- key change: createPendingKey → writePending → reseal everything → commitPending ----

  createPendingKey(password: string): PendingKey {
    this.requireKey()
    const key = randomBytes(32)
    return { key, file: wrapKey(key, password, newKeyId()) }
  }

  writePending(next: PendingKey): void {
    writeKeyFile(pendingKeyPath(this.path), next.file)
  }

  commitPending(next: PendingKey): void {
    renameSync(pendingKeyPath(this.path), this.path)
    this.file = next.file
    this.key = next.key
  }

  discardPending(): void {
    rmSync(pendingKeyPath(this.path), { force: true })
  }

  // Re-encrypts a sealed blob with the pending key without decompressing it.
  reseal(sealed: Uint8Array, next: PendingKey): Buffer {
    const b = Buffer.from(sealed.buffer, sealed.byteOffset, sealed.byteLength)
    if (b[0] !== BLOB_VERSION) throw new Error('Unbekanntes Blob-Format')
    const compressed = gcmDecrypt(this.requireKey(), b.subarray(1, 13), b.subarray(13, 29), b.subarray(29))
    const { iv, tag, ct } = gcmEncrypt(next.key, compressed)
    return Buffer.concat([Buffer.from([BLOB_VERSION]), iv, tag, ct])
  }

  resealString(s: string, next: PendingKey): string {
    return this.reseal(Buffer.from(s, 'base64'), next).toString('base64')
  }

  seal(plain: Buffer): Buffer {
    const { iv, tag, ct } = gcmEncrypt(this.requireKey(), deflateRawSync(plain))
    return Buffer.concat([Buffer.from([BLOB_VERSION]), iv, tag, ct])
  }

  open(sealed: Uint8Array): Buffer {
    const b = Buffer.from(sealed.buffer, sealed.byteOffset, sealed.byteLength)
    if (b[0] !== BLOB_VERSION) throw new Error('Unbekanntes Blob-Format')
    return inflateRawSync(gcmDecrypt(this.requireKey(), b.subarray(1, 13), b.subarray(13, 29), b.subarray(29)))
  }

  sealString(s: string): string {
    return this.seal(Buffer.from(s, 'utf8')).toString('base64')
  }

  openString(s: string): string {
    return this.open(Buffer.from(s, 'base64')).toString('utf8')
  }

  private requireKey(): Buffer {
    if (!this.key) throw new Error('Archiv ist gesperrt')
    return this.key
  }

  private save(): void {
    writeKeyFile(this.path, this.file)
  }
}
