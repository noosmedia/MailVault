import { existsSync } from 'node:fs'
import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ExportProfileConfig } from '@shared/types'
import { escapeForMbox, mboxSeparator } from './sources/mbox'
import { ImapWriter } from './sources/imap'

export interface ExportItem {
  raw: Buffer
  folderPath: string[] // archive path below "Eigenes Archiv"
  date: number
  subject: string
  id: number
}

export interface Exporter {
  write(item: ExportItem): Promise<void>
  close(): Promise<void>
}

export function safeName(s: string, max = 80): string {
  const cleaned = s.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '')
  return (cleaned || 'ohne Betreff').slice(0, max)
}

function stamp(date: number): string {
  const d = new Date(date)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`
}

class EmlDirExporter implements Exporter {
  constructor(private root: string) {}
  async write(it: ExportItem): Promise<void> {
    const dir = join(this.root, ...it.folderPath.map((s) => safeName(s)))
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, `${stamp(it.date)}_${safeName(it.subject, 60)}_${it.id}.eml`), it.raw)
  }
  async close(): Promise<void> {}
}

// One mbox file per archive folder (<root>/<a>/<b>.mbox).
class MboxDirExporter implements Exporter {
  constructor(private root: string) {}
  async write(it: ExportItem): Promise<void> {
    const segs = it.folderPath.map((s) => safeName(s))
    const dir = join(this.root, ...segs.slice(0, -1))
    await mkdir(dir, { recursive: true })
    const file = join(dir, `${segs[segs.length - 1] ?? 'Archiv'}.mbox`)
    await appendFile(file, Buffer.concat([Buffer.from(mboxSeparator(it.date) + '\n'), escapeForMbox(it.raw), Buffer.from('\n')]))
  }
  async close(): Promise<void> {}
}

// Thunderbird/SeaMonkey "Lokale Ordner": <profile>/Mail/Local Folders/<target>.sbd/<a>.sbd/<b>
// Every folder is an mbox file; subfolders live in a sibling "<name>.sbd" directory.
class MozLocalFolderExporter implements Exporter {
  private base: string
  private target: string
  constructor(profile: string, target: string) {
    const local = join(profile, 'Mail', 'Local Folders')
    if (!existsSync(local)) throw new Error('Im Profil wurde kein Ordner „Local Folders" gefunden')
    this.base = local
    this.target = safeName(target || 'MailVault Export')
  }
  async write(it: ExportItem): Promise<void> {
    const segs = [this.target, ...it.folderPath.map((s) => safeName(s))]
    let dir = this.base
    for (let i = 0; i < segs.length - 1; i++) {
      const mbox = join(dir, segs[i])
      if (!existsSync(mbox)) await writeFile(mbox, '')
      dir = join(dir, `${segs[i]}.sbd`)
      await mkdir(dir, { recursive: true })
    }
    await appendFile(join(dir, segs[segs.length - 1]), Buffer.concat([Buffer.from(mboxSeparator(it.date) + '\n'), escapeForMbox(it.raw), Buffer.from('\n')]))
  }
  async close(): Promise<void> {}
}

class ImapExporter implements Exporter {
  constructor(private w: ImapWriter, private prefix: string[]) {}
  async write(it: ExportItem): Promise<void> {
    await this.w.append([...this.prefix, ...it.folderPath], it.raw, it.date)
  }
  async close(): Promise<void> {
    await this.w.close()
  }
}

export async function openExporter(cfg: ExportProfileConfig): Promise<Exporter> {
  switch (cfg.type) {
    case 'directory':
      await mkdir(cfg.path!, { recursive: true })
      return cfg.format === 'mbox' ? new MboxDirExporter(cfg.path!) : new EmlDirExporter(cfg.path!)
    case 'mbox':
      await mkdir(cfg.path!, { recursive: true })
      return new MboxDirExporter(cfg.path!)
    case 'thunderbird':
    case 'seamonkey':
      return new MozLocalFolderExporter(cfg.path!, cfg.targetFolderName ?? '')
    case 'imap':
      return new ImapExporter(await ImapWriter.open(cfg.imap!), cfg.targetFolderName ? [cfg.targetFolderName] : [])
  }
}
