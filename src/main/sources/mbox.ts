import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import type { SourceContext, SourceMessage } from './common'
import { checkAbort } from './common'

export interface MboxEntry {
  raw: Buffer
  separator: string // the "From " line
}

// Streams an mbox file message by message. Separator lines ("From ...") are removed and
// mboxrd/mboxo escaping (">From ") is undone.
export async function* readMbox(path: string): AsyncGenerator<MboxEntry> {
  const stream = createReadStream(path, { highWaterMark: 1 << 20 })
  let buf: Buffer = Buffer.alloc(0)
  let current: Buffer[] = []
  let separator = ''
  let started = false

  const flush = (): MboxEntry | null => {
    if (!started) return null
    let raw = Buffer.concat(current)
    current = []
    // drop the blank line that precedes the next separator
    if (raw.length && raw[raw.length - 1] === 0x0a) raw = raw.subarray(0, raw.length - (raw[raw.length - 2] === 0x0d ? 2 : 1))
    return raw.length ? { raw, separator } : null
  }

  for await (const chunk of stream as AsyncIterable<Buffer>) {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
    let start = 0
    for (;;) {
      const nl = buf.indexOf(0x0a, start)
      if (nl < 0) break
      const line = buf.subarray(start, nl + 1)
      start = nl + 1
      if (isSeparator(line)) {
        const e = flush()
        if (e) yield e
        separator = line.toString('latin1').trimEnd()
        started = true
      } else if (started) {
        current.push(unescapeFrom(line))
      }
    }
    buf = buf.subarray(start)
  }
  if (buf.length && started) current.push(unescapeFrom(buf))
  const e = flush()
  if (e) yield e
}

function isSeparator(line: Buffer): boolean {
  return line.length >= 5 && line[0] === 0x46 && line.subarray(0, 5).toString('latin1') === 'From '
}

function unescapeFrom(line: Buffer): Buffer {
  if (line[0] !== 0x3e) return line
  let i = 0
  while (line[i] === 0x3e) i++
  return line.subarray(i, i + 5).toString('latin1') === 'From ' ? line.subarray(1) : line
}

// Thunderbird/SeaMonkey bookkeeping headers change when a message is read; removing them
// keeps the content hash stable so re-archiving does not create duplicates.
export function stripMozillaHeaders(raw: Buffer): { raw: Buffer; status: number } {
  const headerEnd = findHeaderEnd(raw)
  const head = raw.subarray(0, headerEnd).toString('latin1')
  let status = 0
  const m = /^X-Mozilla-Status: *([0-9a-fA-F]+)/m.exec(head)
  if (m) status = parseInt(m[1], 16)
  if (!/^X-Mozilla-/m.test(head)) return { raw, status }
  const cleaned = head.replace(/^X-Mozilla-(Status|Status2|Keys):.*(\r?\n[ \t].*)*\r?\n/gm, '')
  return { raw: Buffer.concat([Buffer.from(cleaned, 'latin1'), raw.subarray(headerEnd)]), status }
}

function findHeaderEnd(raw: Buffer): number {
  const a = raw.indexOf('\r\n\r\n')
  const b = raw.indexOf('\n\n')
  if (a < 0 && b < 0) return raw.length
  if (a < 0) return b
  if (b < 0) return a
  return Math.min(a, b)
}

export const MOZ_READ = 0x0001
export const MOZ_EXPUNGED = 0x0008

// Generic mbox file source (one file = one folder named after the file).
export async function* readMboxSource(path: string, ctx: SourceContext): AsyncGenerator<SourceMessage> {
  const name = basename(path).replace(/\.mbox$/i, '')
  const size = (await stat(path)).size
  let seen = 0
  let n = 0
  for await (const e of readMbox(path)) {
    checkAbort(ctx.signal)
    seen += e.raw.length
    n++
    if (n % 25 === 0) ctx.progress(seen, size, `Lese ${name}`)
    const { raw, status } = stripMozillaHeaders(e.raw)
    if (status & MOZ_EXPUNGED) continue
    yield { raw, folderPath: [name], unread: status ? !(status & MOZ_READ) : undefined }
  }
}

export function mboxSeparator(date: number): string {
  return `From - ${new Date(date).toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) ([\d:]+) GMT$/, '$1 $3 $2 $5 $4')}`
}

export function escapeForMbox(raw: Buffer): Buffer {
  const text = raw.toString('latin1').replace(/^(>*From )/gm, '>$1')
  return Buffer.from(text.endsWith('\n') ? text : text + '\n', 'latin1')
}
