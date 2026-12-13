import JSZip from 'jszip'
import type { AttachmentIndexSettings } from '@shared/types'

// Text extraction from attachments for the search index, limited to the extensions
// enabled under Verwaltung → Suchindex.

const GROUPS = {
  text: ['txt', 'csv'],
  pdf: ['pdf'],
  office97: ['doc', 'dot', 'ppt', 'pot', 'pps', 'xls', 'xlt'],
  officeXml: ['docx', 'dotx', 'pptx', 'xlsx'],
  openDocument: ['odt', 'ods', 'odp']
} as const

const MAX_TEXT = 200_000

export function enabledExtensions(s: AttachmentIndexSettings): Set<string> {
  const out = new Set<string>()
  for (const k of Object.keys(GROUPS) as (keyof typeof GROUPS)[]) if (s[k]) GROUPS[k].forEach((e) => out.add(e))
  for (const e of s.other.split(/[\s,;]+/)) if (e) out.add(e.replace(/^\./, '').toLowerCase())
  return out
}

export async function extractAttachmentText(filename: string, data: Buffer, exts: Set<string>): Promise<string> {
  const ext = filename.toLowerCase().split('.').pop() ?? ''
  if (!exts.has(ext)) return ''
  try {
    let text: string
    if (ext === 'pdf') text = await pdfText(data)
    else if ((GROUPS.officeXml as readonly string[]).includes(ext)) text = await zipXmlText(data, ['word/document.xml', /^ppt\/slides\/slide\d+\.xml$/, 'xl/sharedStrings.xml'])
    else if ((GROUPS.openDocument as readonly string[]).includes(ext)) text = await zipXmlText(data, ['content.xml'])
    else if ((GROUPS.office97 as readonly string[]).includes(ext)) text = binaryStrings(data)
    else if (ext === 'html' || ext === 'htm') text = stripTags(data.toString('utf8'))
    else if (ext === 'rtf') text = data.toString('latin1').replace(/\\[a-z]+-?\d* ?|[{}]/g, ' ')
    else text = decodeText(data)
    return text.replace(/\s+/g, ' ').slice(0, MAX_TEXT)
  } catch {
    return ''
  }
}

async function pdfText(data: Buffer): Promise<string> {
  const { extractText, getDocumentProxy } = await import('unpdf')
  const pdf = await getDocumentProxy(new Uint8Array(data))
  const { text } = await extractText(pdf, { mergePages: true })
  return text
}

async function zipXmlText(data: Buffer, entries: (string | RegExp)[]): Promise<string> {
  const zip = await JSZip.loadAsync(data)
  const parts: string[] = []
  for (const name of Object.keys(zip.files)) {
    if (entries.some((e) => (typeof e === 'string' ? e === name : e.test(name)))) parts.push(stripTags(await zip.files[name].async('string')))
  }
  return parts.join(' ')
}

// Old binary Office formats keep their text as UTF-16LE or 8-bit runs; collecting
// readable runs is enough for search purposes.
function binaryStrings(data: Buffer): string {
  const out: string[] = []
  const utf16 = data.toString('utf16le').match(/[\p{L}\p{N}][\p{L}\p{N}\p{P}\p{Zs}]{3,}/gu) ?? []
  out.push(...utf16)
  const ascii = data.toString('latin1').match(/[A-Za-zÄÖÜäöüß0-9][A-Za-zÄÖÜäöüß0-9 .,:;!?()\-]{3,}/g) ?? []
  out.push(...ascii)
  return out.join(' ')
}

export function stripTags(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
}

function decodeText(data: Buffer): string {
  const utf8 = data.toString('utf8')
  return utf8.includes('�') ? data.toString('latin1') : utf8
}
