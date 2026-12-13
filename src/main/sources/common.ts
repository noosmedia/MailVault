import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { ServerOrigin } from '../store'

export interface SourceMessage {
  raw: Buffer
  folderPath: string[] // path below the profile's archive folder
  date?: number
  unread?: boolean
  // Identifies the message on the server during this run (IMAP: mailbox + UID, POP3: UIDL),
  // so that it can later be deleted there after the archive copy has been verified.
  ref?: string
  // Where the message is on the IMAP server (recorded as origin in the archive).
  origin?: ServerOrigin
  // false: raw comes from the archive (matched by Message-ID and size), not downloaded from the server.
  verified?: boolean
  serverSize?: number // RFC822.SIZE as reported by the IMAP server
}

// Origins support for IMAP sources (see readImap).
export interface ServerContext {
  known(o: ServerOrigin): boolean
  localCopy(account: string, messageId: string, serverSize: number): Buffer | undefined
  folderDone(info: { account: string; mailbox: string; uidvalidity: number; folderPath: string[]; present: number[]; backfill: { uid: number; messageId: string; size: number }[] | null }): void
}

export interface SourceContext {
  signal: AbortSignal
  log(msg: string): void
  progress(current: number, total: number, phase?: string): void
  getState(key: string): string | null
  setState(key: string, value: string): void
  // Selected-folder test on the source path (joined with '/').
  wantsFolder(path: string, special: boolean): boolean
  // Decides by date/unread whether a message must be fetched at all (pre-download filter).
  accepts(date: number | undefined, unread: boolean | undefined): boolean
  server?: ServerContext
}

const SPECIAL = /^(drafts?|entw(ü|ue)rfe|junk|spam|junk-e-mail|templates?|vorlagen|trash|papierkorb|deleted( items| messages)?|gel(ö|oe)schte( elemente| objekte)?|bin)$/i

export function isSpecialName(name: string): boolean {
  return SPECIAL.test(name.trim())
}

export async function* walkFiles(dir: string, recursive: boolean, exts: Set<string>, rel: string[] = []): AsyncGenerator<{ path: string; rel: string[] }> {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  entries.sort((a, b) => a.name.localeCompare(b.name))
  for (const e of entries) {
    const p = join(dir, e.name)
    if (e.isDirectory()) {
      if (recursive) yield* walkFiles(p, recursive, exts, [...rel, e.name])
    } else if (exts.has(e.name.toLowerCase().split('.').pop() ?? '')) {
      yield { path: p, rel }
    }
  }
}

export function checkAbort(signal: AbortSignal): void {
  if (signal.aborted) throw new Error('Abgebrochen')
}
