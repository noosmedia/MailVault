import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { SourceFolder } from '@shared/types'
import type { SourceContext, SourceMessage } from './common'
import { checkAbort, isSpecialName, walkFiles } from './common'
import { msgToMime } from './msg'

// EML/MSG files from a directory tree; subdirectories become archive folders.
export async function* readMessageFiles(
  dir: string,
  opts: { recursive: boolean; keepStructure: boolean; customExtensions?: string },
  ctx: SourceContext
): AsyncGenerator<SourceMessage> {
  const exts = new Set(['eml', 'msg'])
  for (const e of (opts.customExtensions ?? '').split(/[\s,;]+/)) if (e) exts.add(e.replace(/^\./, '').toLowerCase())
  const files: { path: string; rel: string[] }[] = []
  for await (const f of walkFiles(dir, opts.recursive, exts)) files.push(f)
  let i = 0
  for (const f of files) {
    checkAbort(ctx.signal)
    i++
    if (i % 20 === 0 || i === files.length) ctx.progress(i, files.length, 'Lese Dateien')
    if (!ctx.wantsFolder(f.rel.join('/'), f.rel.length > 0 && isSpecialName(f.rel[f.rel.length - 1]))) continue
    try {
      const data = await readFile(f.path)
      const raw = f.path.toLowerCase().endsWith('.msg') ? await msgToMime(data) : data
      yield { raw, folderPath: opts.keepStructure ? f.rel : [] }
    } catch (e) {
      ctx.log(`Warnung: ${f.path} konnte nicht gelesen werden (${(e as Error).message})`)
    }
  }
}

export async function listDirFolders(dir: string): Promise<SourceFolder[]> {
  const out: SourceFolder[] = []
  const walk = async (d: string, rel: string[]): Promise<void> => {
    let entries
    try {
      entries = await readdir(d, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue
      const r = [...rel, e.name]
      out.push({ path: r.join('/'), name: e.name, special: isSpecialName(e.name) })
      await walk(join(d, e.name), r)
    }
  }
  await walk(dir, [])
  return out
}

export function windowsLiveMailDir(): string {
  return join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Microsoft', 'Windows Live Mail')
}

export function outlookPstCandidates(): string[] {
  const h = homedir()
  return [
    join(process.env.LOCALAPPDATA ?? join(h, 'AppData', 'Local'), 'Microsoft', 'Outlook'),
    join(h, 'Documents', 'Outlook-Dateien'),
    join(h, 'Documents', 'Outlook Files')
  ]
}
