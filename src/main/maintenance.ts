import type { Archive } from './archive'
import { enabledExtensions } from './attachText'
import { hashRaw, prepareMessage } from './parse'
import { ROOT_FOLDER } from './store'

type Log = (m: string) => void
type Progress = (c: number, t: number, phase?: string) => void

export async function verifyIntegrity(archive: Archive, signal: AbortSignal, log: Log, progress: Progress): Promise<'success' | 'warning'> {
  const store = archive.store
  const check = store.db.prepare('PRAGMA integrity_check').all() as { integrity_check: string }[]
  const ok = check.length === 1 && check[0].integrity_check === 'ok'
  log(ok ? 'Datenbankstruktur: OK' : `Warnung: Datenbankstruktur: ${check.map((c) => c.integrity_check).join('; ')}`)
  const total = store.blobCount()
  let i = 0
  let bad = 0
  for (const b of store.iterateBlobs()) {
    if (signal.aborted) throw new Error('Abgebrochen')
    i++
    try {
      if (hashRaw(archive.keys.open(b.data)) !== b.hash) throw new Error('Prüfsumme falsch')
    } catch (e) {
      bad++
      log(`Warnung: Inhalt ${b.hash.slice(0, 12)}… beschädigt (${(e as Error).message})`)
    }
    if (i % 100 === 0 || i === total) progress(i, total, 'Prüfe Nachrichteninhalte')
  }
  const missing = Number((store.db.prepare('SELECT COUNT(*) AS n FROM messages WHERE hash NOT IN (SELECT hash FROM blobs)').get() as { n: number }).n)
  if (missing) log(`Warnung: ${missing} Nachricht(en) ohne Inhalt`)
  log(`${i} Inhalte geprüft, ${bad} beschädigt`)
  return ok && !bad && !missing ? 'success' : 'warning'
}

export async function compact(archive: Archive, log: Log, progress: Progress): Promise<void> {
  const store = archive.store
  progress(0, 2, 'Entferne nicht mehr verwendete Inhalte')
  log(`${store.removeOrphanBlobs()} nicht mehr verwendete Inhalte entfernt`)
  progress(1, 2, 'Komprimiere Datenbank')
  store.db.exec("INSERT INTO fts(fts) VALUES('optimize')")
  store.db.exec('VACUUM')
  store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  progress(2, 2, 'Fertig')
}

export async function rebuildIndex(archive: Archive, signal: AbortSignal, log: Log, progress: Progress): Promise<void> {
  const store = archive.store
  const exts = enabledExtensions(archive.indexSettings())
  const ids = store.allMessageIds()
  store.clearIndex()
  let i = 0
  store.db.exec('BEGIN IMMEDIATE')
  try {
    for (const id of ids) {
      if (signal.aborted) throw new Error('Abgebrochen')
      const p = await prepareMessage(store.rawMessage(id), ROOT_FOLDER, exts)
      store.replaceIndex(id, p)
      i++
      if (i % 200 === 0) {
        store.db.exec('COMMIT')
        store.db.exec('BEGIN IMMEDIATE')
      }
      if (i % 50 === 0 || i === ids.length) progress(i, ids.length, 'Indexiere')
    }
    store.db.exec('COMMIT')
  } catch (e) {
    store.db.exec('COMMIT')
    throw e
  }
  log(`${i} Nachricht(en) neu indexiert`)
}
