import { simpleParser, type ParsedMail } from 'mailparser'
import type { AttachmentInfo, MessageDetail } from '@shared/types'
import { addressText, isSigned, priorityOf } from './parse'
import type { Store } from './store'

const REMOTE = /(src|background)\s*=\s*["']?\s*https?:|url\(\s*["']?\s*https?:/i

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

// Removes active content. The renderer additionally shows mail in a sandboxed iframe
// without scripts and with a CSP that blocks remote content until the user allows it.
export function sanitizeHtml(html: string): string {
  return html
    .replace(/<(script|object|embed|applet|iframe|frame|frameset|form)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(script|object|embed|applet|iframe|frame|base|link|meta)\b[^>]*>/gi, (tag) => (/^<link\b[^>]*stylesheet/i.test(tag) ? tag : ''))
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["']?)\s*javascript:[^"'>\s]*/gi, '$1=$2#')
}

function inlineCids(html: string, p: ParsedMail): string {
  const byCid = new Map<string, string>()
  for (const a of p.attachments) {
    if (a.cid) byCid.set(a.cid.replace(/[<>]/g, ''), `data:${a.contentType};base64,${a.content.toString('base64')}`)
  }
  return html.replace(/cid:([^"'\s)>]+)/gi, (m, id) => byCid.get(id) ?? m)
}

export async function messageDetail(store: Store, id: number): Promise<MessageDetail> {
  const row = store.messageRow(id)
  if (!row) throw new Error('Nachricht nicht gefunden')
  const raw = store.rawMessage(id)
  const p = await simpleParser(raw)
  const headerEnd = raw.indexOf('\r\n\r\n') >= 0 ? raw.indexOf('\r\n\r\n') : raw.indexOf('\n\n')
  let html: string | null = null
  if (p.html) html = sanitizeHtml(inlineCids(p.html, p))
  const attachments: AttachmentInfo[] = p.attachments.map((a, index) => ({
    index, filename: a.filename ?? `anhang-${index + 1}`, contentType: a.contentType, size: a.size, inline: !!a.related || (!!a.cid && !a.filename)
  }))
  return {
    id,
    folderId: Number(row.folder_id),
    folderPath: store.folderPath(Number(row.folder_id)),
    subject: p.subject ?? '',
    from: addressText(p.from),
    to: addressText(p.to),
    cc: addressText(p.cc),
    bcc: addressText(p.bcc),
    date: Number(row.date),
    archivedAt: Number(row.archived_at),
    size: raw.length,
    hasAttachments: Number(row.has_attachments) === 1,
    priority: priorityOf(p),
    html,
    text: p.text ?? '',
    hasRemoteContent: html ? REMOTE.test(html) : false,
    attachments,
    headers: raw.subarray(0, headerEnd < 0 ? raw.length : headerEnd).toString('utf8'),
    signed: isSigned(p),
    origins: store.originsOf(id).map((o) => ({ account: o.account, mailbox: o.mailbox, present: o.goneAt === null }))
  }
}

export async function attachmentContent(store: Store, id: number, index: number): Promise<{ filename: string; content: Buffer }> {
  const p = await simpleParser(store.rawMessage(id))
  const a = p.attachments[index]
  if (!a) throw new Error('Anhang nicht gefunden')
  return { filename: a.filename ?? `anhang-${index + 1}`, content: a.content }
}

export async function printableHtml(store: Store, id: number): Promise<string> {
  const d = await messageDetail(store, id)
  const rows = [
    ['Von', d.from], ['An', d.to], ['Cc', d.cc], ['Datum', new Date(d.date).toLocaleString('de-DE')], ['Betreff', d.subject],
    ['Anhänge', d.attachments.filter((a) => !a.inline).map((a) => a.filename).join(', ')]
  ].filter(([, v]) => v)
  const head = rows.map(([k, v]) => `<tr><th>${k}:</th><td>${escapeHtml(v)}</td></tr>`).join('')
  const body = d.html ?? `<pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(d.text)}</pre>`
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<style>body{font-family:Segoe UI,Arial,sans-serif;font-size:12px}table.h{border-collapse:collapse;margin-bottom:12px}
table.h th{text-align:left;padding:2px 8px 2px 0;vertical-align:top}hr{margin:8px 0 14px}</style></head>
<body><table class="h">${head}</table><hr>${body}</body></html>`
}
