import { ImapFlow } from 'imapflow'
import type { ArchiveProfileConfig, ImapConfig, SourceFolder } from '@shared/types'
import type { SourceContext, SourceMessage } from './common'
import { checkAbort, isSpecialName } from './common'

const SPECIAL_USE = new Set(['\\Drafts', '\\Junk', '\\Trash', '\\All', '\\Flagged'])

export function imapClient(c: ImapConfig): ImapFlow {
  return new ImapFlow({
    host: c.host,
    port: c.port,
    secure: c.security === 'tls',
    doSTARTTLS: c.security === 'starttls' ? true : c.security === 'none' ? false : undefined,
    tls: { rejectUnauthorized: !c.acceptAllCerts },
    auth: c.accessToken ? { user: c.user, accessToken: c.accessToken } : { user: c.user, pass: c.password },
    logger: false,
    emitLogs: false
  })
}

export async function withImap<T>(c: ImapConfig, fn: (client: ImapFlow) => Promise<T>): Promise<T> {
  const client = imapClient(c)
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.logout().catch(() => client.close())
  }
}

export async function testImap(c: ImapConfig): Promise<string> {
  return withImap(c, async (client) => {
    const list = await client.list()
    return `Verbindung erfolgreich, ${list.length} Ordner gefunden.`
  })
}

export async function listImapFolders(c: ImapConfig): Promise<SourceFolder[]> {
  return withImap(c, async (client) => {
    const list = await client.list()
    return list
      .filter((m) => !m.flags.has('\\Noselect') && !m.flags.has('\\NonExistent'))
      .map((m) => ({
        path: m.path.split(m.delimiter || '/').join('/'),
        name: m.name,
        // "\All" (Gmail "All Mail") and "\Flagged" only duplicate other folders.
        special: (m.specialUse ? SPECIAL_USE.has(m.specialUse) : false) || isSpecialName(m.name)
      }))
  })
}

// Incremental archiving: per mailbox we remember UIDVALIDITY and the highest UID below which
// every message is either archived or permanently skipped.
export async function* readImap(cfg: ArchiveProfileConfig, ctx: SourceContext, onArchived: (mailbox: string, uid: number, date: number) => void): AsyncGenerator<SourceMessage & { uid: number; mailbox: string }> {
  const c = cfg.imap!
  const client = imapClient(c)
  await client.connect()
  try {
    const boxes = (await client.list()).filter((m) => {
      if (m.flags.has('\\Noselect') || m.flags.has('\\NonExistent')) return false
      const special = (m.specialUse ? SPECIAL_USE.has(m.specialUse) : false) || isSpecialName(m.name)
      return ctx.wantsFolder(m.path.split(m.delimiter || '/').join('/'), special)
    })
    let bi = 0
    for (const box of boxes) {
      bi++
      checkAbort(ctx.signal)
      const folderPath = box.path.split(box.delimiter || '/')
      ctx.log(`Postfach-Ordner ${box.path}`)
      const lock = await client.getMailboxLock(box.path, { readOnly: true })
      try {
        const mb = client.mailbox
        if (!mb || mb.exists === 0) continue
        const key = `uid:${box.path}`
        const [validity, last] = (ctx.getState(key) ?? '0:0').split(':')
        let lastUid = validity === String(mb.uidValidity) ? Number(last) : 0
        const candidates: { uid: number; date: number; unread: boolean }[] = []
        for await (const m of client.fetch(`${lastUid + 1}:*`, { uid: true, flags: true, internalDate: true }, { uid: true })) {
          if (m.uid <= lastUid) continue
          const d = m.internalDate instanceof Date ? m.internalDate.getTime() : Date.parse(String(m.internalDate))
          candidates.push({ uid: m.uid, date: d, unread: !m.flags?.has('\\Seen') })
        }
        candidates.sort((a, b) => a.uid - b.uid)
        const wanted = candidates.filter((m) => ctx.accepts(m.date, m.unread))
        const firstSkipped = candidates.find((m) => !ctx.accepts(m.date, m.unread))?.uid
        let done = 0
        for (let i = 0; i < wanted.length; i += 50) {
          checkAbort(ctx.signal)
          const batch = wanted.slice(i, i + 50)
          const got: (SourceMessage & { uid: number; mailbox: string })[] = []
          for await (const m of client.fetch(batch.map((b) => b.uid).join(','), { uid: true, source: true }, { uid: true })) {
            const meta = batch.find((b) => b.uid === m.uid)!
            if (m.source) got.push({ raw: m.source, folderPath, date: meta.date, unread: meta.unread, uid: m.uid, mailbox: box.path })
          }
          for (const g of got) {
            yield g
            onArchived(box.path, g.uid, g.date ?? 0)
            done++
          }
          ctx.progress(done, wanted.length, `${box.path} (${bi}/${boxes.length})`)
        }
        const maxUid = candidates.length ? candidates[candidates.length - 1].uid : lastUid
        lastUid = firstSkipped !== undefined ? firstSkipped - 1 : maxUid
        ctx.setState(key, `${mb.uidValidity}:${lastUid}`)
      } finally {
        lock.release()
      }
    }
  } finally {
    await client.logout().catch(() => client.close())
  }
}

export async function deleteImapMessages(c: ImapConfig, byMailbox: Map<string, number[]>, log: (s: string) => void): Promise<void> {
  if (!byMailbox.size) return
  await withImap(c, async (client) => {
    for (const [box, uids] of byMailbox) {
      if (!uids.length) continue
      const lock = await client.getMailboxLock(box)
      try {
        await client.messageDelete(uids.join(','), { uid: true })
        log(`${uids.length} Nachricht(en) in ${box} gelöscht`)
      } finally {
        lock.release()
      }
    }
  })
}

// Export / "an IMAP-Postfach senden": APPEND into the target folder, creating it on demand.
export class ImapWriter {
  private known = new Set<string>()
  private delimiter = '/'
  constructor(private client: ImapFlow) {}

  static async open(c: ImapConfig): Promise<ImapWriter> {
    const client = imapClient(c)
    await client.connect()
    const w = new ImapWriter(client)
    const list = await client.list()
    w.delimiter = list[0]?.delimiter || '/'
    for (const m of list) w.known.add(m.path)
    return w
  }

  async append(segments: string[], raw: Buffer, date: number): Promise<void> {
    const path = segments.join(this.delimiter) || 'INBOX'
    if (!this.known.has(path)) {
      for (let i = 1; i <= segments.length; i++) {
        const p = segments.slice(0, i).join(this.delimiter)
        if (!this.known.has(p)) {
          await this.client.mailboxCreate(p).catch(() => undefined)
          this.known.add(p)
        }
      }
    }
    await this.client.append(path, raw, ['\\Seen'], new Date(date))
  }

  async close(): Promise<void> {
    await this.client.logout().catch(() => this.client.close())
  }
}
