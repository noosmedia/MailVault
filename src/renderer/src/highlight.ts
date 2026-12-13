// Highlighting of search terms, matching the rules of the FTS5 search in store.ts:
// case- and accent-insensitive, whole words, `auto*` as word prefix, "…" as phrase.

const VARIANTS: Record<string, string> = {
  a: 'aàáâãäåā', c: 'cçćč', e: 'eèéêëēė', i: 'iìíîïī', n: 'nñń', o: 'oòóôõöøō', s: 'sśš', u: 'uùúûüū', y: 'yýÿ', z: 'zźżž'
}

function charPattern(ch: string): string {
  const base = ch.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const v = VARIANTS[base]
  return v ? `[${v}${v.toUpperCase()}]` : ch.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&')
}

export function buildHighlighter(text: string | undefined): RegExp | null {
  if (!text?.trim()) return null
  const parts: string[] = []
  const re = /"([^"]+)"|(\S+)/g
  for (let m; (m = re.exec(text)); ) {
    const raw = (m[1] ?? m[2]).trim()
    const prefix = !m[1] && raw.endsWith('*')
    const words = raw.replace(/[*"]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean)
    if (!words.length) continue
    const body = words.map((w) => [...w].map(charPattern).join('')).join('[^\\p{L}\\p{N}]+')
    parts.push(prefix ? `${body}[\\p{L}\\p{N}]*` : `${body}(?![\\p{L}\\p{N}])`)
  }
  return parts.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${parts.join('|')})`, 'giu') : null
}

export function splitMatches(text: string, re: RegExp | null): { t: string; hit: boolean }[] {
  if (!re || !text) return [{ t: text, hit: false }]
  const out: { t: string; hit: boolean }[] = []
  let last = 0
  for (const m of text.matchAll(re)) {
    if (!m[0]) continue
    if (m.index! > last) out.push({ t: text.slice(last, m.index), hit: false })
    out.push({ t: m[0], hit: true })
    last = m.index! + m[0].length
  }
  if (last < text.length) out.push({ t: text.slice(last), hit: false })
  return out
}

// Wraps matches in text nodes of a mail's HTML with <mark class="mv-hl">; markup and
// attributes stay untouched. DOMParser documents are inert, nothing is loaded here.
export function highlightHtml(html: string, re: RegExp | null): { html: string; hits: number } {
  if (!re) return { html, hits: 0 }
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const parent = (n as Text).parentElement?.tagName
    if (parent !== 'SCRIPT' && parent !== 'STYLE' && parent !== 'TITLE') nodes.push(n as Text)
  }
  let hits = 0
  for (const node of nodes) {
    const pieces = splitMatches(node.data, re)
    if (pieces.length === 1 && !pieces[0].hit) continue
    const frag = doc.createDocumentFragment()
    for (const p of pieces) {
      if (p.hit) {
        const mark = doc.createElement('mark')
        mark.className = 'mv-hl'
        mark.textContent = p.t
        frag.appendChild(mark)
        hits++
      } else frag.appendChild(doc.createTextNode(p.t))
    }
    node.replaceWith(frag)
  }
  return { html: doc.body.innerHTML, hits }
}
