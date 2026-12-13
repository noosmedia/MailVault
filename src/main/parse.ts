import { createHash } from 'node:crypto'
import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser'
import { extractAttachmentText, stripTags } from './attachText'
import type { NewMessage } from './store'

export function hashRaw(raw: Buffer): string {
  return createHash('sha256').update(raw).digest('hex')
}

export function addressText(a: AddressObject | AddressObject[] | undefined): string {
  if (!a) return ''
  return (Array.isArray(a) ? a : [a]).map((x) => x.text).join(', ')
}

export function priorityOf(p: ParsedMail): number {
  const xp = String(p.headers.get('x-priority') ?? '')
  const n = parseInt(xp, 10)
  if (n >= 1 && n <= 5) return n
  const imp = String(p.headers.get('importance') ?? p.headers.get('priority') ?? '').toLowerCase()
  if (imp === 'high' || imp === 'urgent') return 1
  if (imp === 'low' || imp === 'non-urgent') return 5
  return 3
}

export function isSigned(p: ParsedMail): boolean {
  const ct = p.headers.get('content-type') as { value?: string } | undefined
  const v = String(ct?.value ?? '').toLowerCase()
  return v === 'multipart/signed' || p.attachments.some((a) => /pkcs7-signature|x-pkcs7-signature/.test(a.contentType))
}

// Builds the store record (metadata + search text) for a raw RFC 822 message.
export async function prepareMessage(raw: Buffer, folderId: number, indexExts: Set<string>, dateFallback?: number): Promise<NewMessage> {
  const p = await simpleParser(raw, { skipImageLinks: true, skipTextToHtml: true, skipTextLinks: true })
  const files = p.attachments.filter((a) => a.contentDisposition === 'attachment' || (a.filename && !a.related))
  const attTexts: string[] = []
  if (indexExts.size) {
    for (const a of files) if (a.filename) attTexts.push(await extractAttachmentText(a.filename, a.content, indexExts))
  }
  const body = p.text?.trim() ? p.text : p.html ? stripTags(p.html) : ''
  return {
    folderId,
    raw,
    hash: hashRaw(raw),
    messageId: p.messageId ?? '',
    subject: p.subject ?? '',
    from: addressText(p.from),
    to: addressText(p.to),
    cc: addressText(p.cc),
    bcc: addressText(p.bcc),
    date: p.date?.getTime() ?? dateFallback ?? Date.now(),
    hasAttachments: files.length > 0,
    attachmentNames: files.map((a) => a.filename ?? '').filter(Boolean).join(' '),
    priority: priorityOf(p),
    signed: isSigned(p),
    body: body.slice(0, 500_000),
    attachmentText: attTexts.join(' ')
  }
}
