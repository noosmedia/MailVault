import MsgReader from '@kenjiuno/msgreader'
import MailComposer from 'nodemailer/lib/mail-composer'

interface Addr { name?: string; address: string }

export function composeMime(m: {
  from?: Addr
  to: Addr[]
  cc: Addr[]
  bcc: Addr[]
  subject: string
  date?: Date
  messageId?: string
  text?: string
  html?: string
  attachments: { filename: string; content: Buffer; contentType?: string; cid?: string }[]
}): Promise<Buffer> {
  const mail = new MailComposer({
    from: m.from,
    to: m.to,
    cc: m.cc,
    bcc: m.bcc,
    subject: m.subject,
    date: m.date,
    messageId: m.messageId,
    text: m.text,
    html: m.html,
    attachments: m.attachments
  })
  const node = mail.compile()
  node.keepBcc = true
  return new Promise((resolve, reject) => node.build((err, buf) => (err ? reject(err) : resolve(buf))))
}

// Outlook .msg → RFC 822. The transport headers (if present) provide Message-ID and date.
export async function msgToMime(data: Buffer): Promise<Buffer> {
  const reader = new MsgReader(new DataView(data.buffer, data.byteOffset, data.byteLength))
  const info = reader.getFileData()
  const headers = info.headers ?? ''
  const header = (n: string): string | undefined => new RegExp(`^${n}:\\s*(.*(?:\\r?\\n[ \\t].*)*)`, 'im').exec(headers)?.[1]?.replace(/\r?\n[ \t]+/g, ' ')
  const recips = (type: string): Addr[] =>
    (info.recipients ?? []).filter((r) => (r.recipType ?? 'to') === type).map((r) => ({ name: r.name, address: r.smtpAddress ?? r.email ?? '' }))
  const attachments = (info.attachments ?? []).map((a) => {
    const file = reader.getAttachment(a)
    return { filename: file.fileName, content: Buffer.from(file.content), contentType: a.attachMimeTag, cid: a.pidContentId }
  })
  const dateStr = header('Date') ?? info.messageDeliveryTime ?? info.clientSubmitTime
  const html = info.bodyHtml ?? (info.html ? Buffer.from(info.html).toString('utf8') : undefined)
  return composeMime({
    from: { name: info.senderName, address: info.senderSmtpAddress ?? info.senderEmail ?? '' },
    to: recips('to'),
    cc: recips('cc'),
    bcc: recips('bcc'),
    subject: info.subject ?? '',
    date: dateStr ? new Date(dateStr) : undefined,
    messageId: header('Message-ID'),
    text: info.body,
    html,
    attachments
  })
}
