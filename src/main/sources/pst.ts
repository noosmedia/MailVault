import { PSTFile, PSTFolder, PSTMessage, PSTAttachment } from 'pst-extractor'
import type { SourceFolder } from '@shared/types'
import type { SourceContext, SourceMessage } from './common'
import { checkAbort, isSpecialName } from './common'
import { composeMime } from './msg'

function walk(folder: PSTFolder, path: string[], out: { folder: PSTFolder; path: string[] }[]): void {
  if (folder.hasSubfolders) {
    for (const sub of folder.getSubFolders()) {
      const p = [...path, sub.displayName]
      out.push({ folder: sub, path: p })
      walk(sub, p, out)
    }
  }
}

function allFolders(file: string): { folder: PSTFolder; path: string[] }[] {
  const pst = new PSTFile(file)
  const out: { folder: PSTFolder; path: string[] }[] = []
  walk(pst.getRootFolder(), [], out)
  // The first level usually is the store root ("Oberste Ebene des Outlook-Datendatei"); hide it.
  if (out.length && out.every((f) => f.path[0] === out[0].path[0])) {
    return out.filter((f) => f.path.length > 1).map((f) => ({ folder: f.folder, path: f.path.slice(1) }))
  }
  return out
}

export function listPstFolders(file: string): SourceFolder[] {
  return allFolders(file).map((f) => ({ path: f.path.join('/'), name: f.path[f.path.length - 1], special: isSpecialName(f.path[f.path.length - 1]) }))
}

function attachmentData(a: PSTAttachment): Buffer {
  const stream = a.fileInputStream
  if (!stream) return Buffer.alloc(0)
  const parts: Buffer[] = []
  const chunk = Buffer.alloc(8176)
  for (;;) {
    const n = stream.read(chunk)
    if (n <= 0) break
    parts.push(Buffer.from(chunk.subarray(0, n)))
    if (n < chunk.length) break
  }
  return Buffer.concat(parts)
}

async function toMime(m: PSTMessage): Promise<Buffer> {
  const to: { name?: string; address: string }[] = []
  const cc: typeof to = []
  const bcc: typeof to = []
  for (let i = 0; i < m.numberOfRecipients; i++) {
    const r = m.getRecipient(i)
    if (!r) continue
    const addr = { name: r.displayName, address: r.smtpAddress || r.emailAddress }
    ;(r.recipientType === 2 ? cc : r.recipientType === 3 ? bcc : to).push(addr)
  }
  const attachments: { filename: string; content: Buffer; contentType?: string; cid?: string }[] = []
  for (let i = 0; i < m.numberOfAttachments; i++) {
    const a = m.getAttachment(i)
    attachments.push({ filename: a.longFilename || a.filename || `anhang-${i + 1}`, content: attachmentData(a), contentType: a.mimeTag || undefined, cid: a.contentId || undefined })
  }
  const msgId = /^Message-ID:\s*(.*)$/im.exec(m.transportMessageHeaders ?? '')?.[1]?.trim()
  return composeMime({
    from: { name: m.senderName, address: m.senderEmailAddress },
    to, cc, bcc,
    subject: m.subject,
    date: m.messageDeliveryTime ?? m.clientSubmitTime ?? undefined,
    messageId: msgId,
    text: m.body || undefined,
    html: m.bodyHTML || undefined,
    attachments
  })
}

export async function* readPst(file: string, ctx: SourceContext): AsyncGenerator<SourceMessage> {
  const list = allFolders(file).filter((f) => ctx.wantsFolder(f.path.join('/'), isSpecialName(f.path[f.path.length - 1])))
  let i = 0
  for (const f of list) {
    i++
    ctx.progress(i, list.length, `Ordner ${f.path.join('/')}`)
    if (f.folder.contentCount <= 0) continue
    ctx.log(`Lese Ordner ${f.path.join('/')} (${f.folder.contentCount} Elemente)`)
    for (let child = f.folder.getNextChild(); child; child = f.folder.getNextChild()) {
      checkAbort(ctx.signal)
      if (!(child instanceof PSTMessage) || !/^IPM\.Note/i.test(child.messageClass)) continue
      const date = (child.messageDeliveryTime ?? child.clientSubmitTime)?.getTime()
      if (!ctx.accepts(date, !child.isRead)) continue
      try {
        yield { raw: await toMime(child), folderPath: f.path, date, unread: !child.isRead }
      } catch (e) {
        ctx.log(`Warnung: Nachricht „${child.subject}" übersprungen (${(e as Error).message})`)
      }
    }
  }
}
