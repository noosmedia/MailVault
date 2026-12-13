import { connect as netConnect, type Socket } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import type { Pop3Config } from '@shared/types'
import type { SourceContext, SourceMessage } from './common'
import { checkAbort } from './common'

// Minimal POP3 client (RFC 1939 + STLS, RFC 2595): USER/PASS, UIDL, RETR, DELE, QUIT.
class Pop3 {
  private buf = Buffer.alloc(0)
  private waiters: (() => void)[] = []
  private closed = false

  private constructor(private sock: Socket) {
    this.attach(sock)
  }

  private attach(sock: Socket): void {
    sock.on('data', (d: Buffer) => {
      this.buf = Buffer.concat([this.buf, d])
      this.waiters.splice(0).forEach((w) => w())
    })
    sock.on('close', () => {
      this.closed = true
      this.waiters.splice(0).forEach((w) => w())
    })
    sock.on('error', () => undefined)
  }

  static async open(c: Pop3Config): Promise<Pop3> {
    const tlsOpts = { host: c.host, port: c.port, servername: c.host, rejectUnauthorized: !c.acceptAllCerts }
    const sock = await new Promise<Socket>((resolve, reject) => {
      const s = c.security === 'tls' ? tlsConnect(tlsOpts, () => resolve(s)) : netConnect({ host: c.host, port: c.port }, () => resolve(s))
      s.once('error', reject)
      s.setTimeout(60000, () => s.destroy(new Error('Zeitüberschreitung')))
    })
    const p = new Pop3(sock)
    await p.status()
    if (c.security === 'starttls') {
      await p.cmd('STLS')
      sock.removeAllListeners('data')
      const secure = await new Promise<Socket>((resolve, reject) => {
        const s = tlsConnect({ ...tlsOpts, socket: sock }, () => resolve(s))
        s.once('error', reject)
      })
      p.sock = secure
      p.buf = Buffer.alloc(0)
      p.attach(secure)
    }
    await p.cmd(`USER ${c.user}`)
    await p.cmd(`PASS ${c.password}`)
    return p
  }

  private async readUntil(term: Buffer): Promise<Buffer> {
    for (;;) {
      const i = this.buf.indexOf(term)
      if (i >= 0) {
        const out = this.buf.subarray(0, i + term.length)
        this.buf = this.buf.subarray(i + term.length)
        return out
      }
      if (this.closed) throw new Error('Verbindung vom Server getrennt')
      await new Promise<void>((r) => this.waiters.push(r))
    }
  }

  private async status(): Promise<string> {
    const line = (await this.readUntil(Buffer.from('\r\n'))).toString('latin1').trim()
    if (!line.startsWith('+OK')) throw new Error(`POP3: ${line}`)
    return line
  }

  async cmd(c: string): Promise<string> {
    this.sock.write(c + '\r\n')
    return this.status()
  }

  async multi(c: string): Promise<Buffer> {
    await this.cmd(c)
    // The status line's CRLF is already consumed, so an empty listing is just ".\r\n".
    this.buf = Buffer.concat([Buffer.from('\r\n'), this.buf])
    const body = await this.readUntil(Buffer.from('\r\n.\r\n'))
    const content = body.subarray(2, Math.max(2, body.length - 3))
    // undo dot-stuffing
    return Buffer.from(content.toString('latin1').replace(/^\.\./gm, '.'), 'latin1')
  }

  async uidl(): Promise<{ n: number; uid: string }[]> {
    const text = (await this.multi('UIDL')).toString('latin1')
    return text.split('\r\n').filter(Boolean).map((l) => {
      const [n, uid] = l.split(' ')
      return { n: Number(n), uid }
    })
  }

  // Drop the connection without QUIT: the server then discards all DELE marks (RFC 1939, section 6).
  close(): void {
    this.sock.destroy()
  }

  async quit(): Promise<void> {
    try {
      await this.cmd('QUIT')
    } finally {
      this.sock.destroy()
    }
  }
}

export async function testPop3(c: Pop3Config): Promise<string> {
  const p = await Pop3.open(c)
  const stat = await p.cmd('STAT')
  await p.quit()
  return `Verbindung erfolgreich (${stat.replace('+OK', '').trim()}).`
}

// Deletes the messages with the given UIDLs on the server (new session; message numbers are looked up
// again via UIDL). The deletion only takes effect with QUIT, so a broken connection deletes nothing.
export async function deletePop3Messages(c: Pop3Config, uids: Set<string>, log: (s: string) => void): Promise<void> {
  if (!uids.size) return
  const p = await Pop3.open(c)
  let n = 0
  try {
    for (const m of await p.uidl()) {
      if (!uids.has(m.uid)) continue
      await p.cmd(`DELE ${m.n}`)
      n++
    }
    await p.quit()
  } catch (e) {
    p.close()
    throw e
  }
  if (n) log(`${n} Nachricht(en) auf dem Server gelöscht`)
}

export async function* readPop3(c: Pop3Config, ctx: SourceContext): AsyncGenerator<SourceMessage> {
  const p = await Pop3.open(c)
  const seen = new Set<string>(JSON.parse(ctx.getState('uidl') ?? '[]') as string[])
  try {
    const list = await p.uidl()
    const fresh = list.filter((m) => !seen.has(m.uid))
    let i = 0
    for (const m of fresh) {
      checkAbort(ctx.signal)
      i++
      ctx.progress(i, fresh.length, 'Lade Nachrichten')
      const raw = await p.multi(`RETR ${m.n}`)
      yield { raw, folderPath: ['Posteingang'], ref: m.uid }
      seen.add(m.uid)
    }
    // Deleting on the server ("deleteAfterArchive") is done by the job afterwards, see deletePop3Messages:
    // only for messages that are verifiably stored in the archive, and only after they have been committed.
    ctx.setState('uidl', JSON.stringify([...seen].filter((u) => list.some((m) => m.uid === u))))
  } finally {
    await p.quit().catch(() => undefined)
  }
}
