import { existsSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { DiscoveredProfile, SourceFolder } from '@shared/types'
import type { SourceContext, SourceMessage } from './common'
import { checkAbort, isSpecialName } from './common'
import { MOZ_EXPUNGED, MOZ_READ, readMbox, stripMozillaHeaders } from './mbox'

// Thunderbird and SeaMonkey share the profile layout: profiles.ini → profile dir →
// Mail/<account>/ and ImapMail/<server>/ containing mbox files (+ "<name>.sbd" subfolder
// directories) or maildir folders (cur/ new/).

export type MozApp = 'thunderbird' | 'seamonkey'

function profileRoots(app: MozApp): string[] {
  const h = homedir()
  const appData = process.env.APPDATA ?? join(h, 'AppData', 'Roaming')
  if (app === 'thunderbird') {
    return [
      join(appData, 'Thunderbird'),
      join(h, '.thunderbird'),
      join(h, 'snap', 'thunderbird', 'common', '.thunderbird'),
      join(h, '.var', 'app', 'org.mozilla.Thunderbird', '.thunderbird'),
      join(h, 'Library', 'Thunderbird')
    ]
  }
  return [join(appData, 'Mozilla', 'SeaMonkey'), join(h, '.mozilla', 'seamonkey'), join(h, 'Library', 'Application Support', 'SeaMonkey')]
}

export async function discoverProfiles(app: MozApp): Promise<DiscoveredProfile[]> {
  const out: DiscoveredProfile[] = []
  for (const root of profileRoots(app)) {
    const ini = join(root, 'profiles.ini')
    if (!existsSync(ini)) continue
    const text = await readFile(ini, 'utf8')
    for (const block of text.split(/^\[/m)) {
      if (!/^Profile\d+\]/.test(block)) continue
      const get = (k: string): string | undefined => new RegExp(`^${k}=(.*)$`, 'm').exec(block)?.[1]?.trim()
      const p = get('Path')
      if (!p) continue
      const path = get('IsRelative') === '1' ? join(root, ...p.split('/')) : p
      if (existsSync(path)) out.push({ name: get('Name') ?? p, path })
    }
  }
  return out
}

interface MozFolder {
  path: string[] // display path: [account, ...folders]
  file: string
  maildir: boolean
}

// Account display names from prefs.js (mail.server.serverN.name ↔ directory).
async function accountNames(profile: string): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  const prefsPath = join(profile, 'prefs.js')
  if (!existsSync(prefsPath)) return names
  const prefs = await readFile(prefsPath, 'utf8')
  const vals = new Map<string, string>()
  for (const m of prefs.matchAll(/user_pref\("mail\.server\.(server\d+)\.(directory-rel|directory|name)",\s*"((?:[^"\\]|\\.)*)"\);/g)) {
    vals.set(`${m[1]}.${m[2]}`, m[3].replace(/\\\\/g, '\\').replace(/\\"/g, '"'))
  }
  for (const [k, v] of vals) {
    if (!k.endsWith('.name')) continue
    const id = k.slice(0, -5)
    let dir = vals.get(`${id}.directory-rel`)?.replace('[ProfD]', '')
    dir = dir ? join(profile, ...dir.split('/')) : vals.get(`${id}.directory`)
    if (dir) names.set(relative(profile, isAbsolute(dir) ? dir : join(profile, dir)).split(sep).join('/'), v)
  }
  return names
}

async function scanDir(dir: string, display: string[], out: MozFolder[]): Promise<void> {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  const names = new Set(entries.map((e) => e.name))
  for (const e of entries) {
    const p = join(dir, e.name)
    if (e.isFile()) {
      if (/\.(msf|dat|json|sqlite|html|js|txt|log|tmp|bak)$/i.test(e.name) || e.name.startsWith('.')) continue
      if (!names.has(`${e.name}.msf`) && (await stat(p)).size === 0) continue
      out.push({ path: [...display, e.name], file: p, maildir: false })
    } else if (e.isDirectory()) {
      if (e.name.endsWith('.sbd')) {
        await scanDir(p, [...display, e.name.slice(0, -4)], out)
      } else if (existsSync(join(p, 'cur'))) {
        out.push({ path: [...display, e.name], file: p, maildir: true })
      }
    }
  }
}

async function folders(profile: string): Promise<MozFolder[]> {
  const names = await accountNames(profile)
  const out: MozFolder[] = []
  for (const top of ['Mail', 'ImapMail']) {
    const base = join(profile, top)
    if (!existsSync(base)) continue
    for (const acc of await readdir(base, { withFileTypes: true })) {
      if (!acc.isDirectory()) continue
      const display = names.get(`${top}/${acc.name}`) ?? acc.name
      await scanDir(join(base, acc.name), [display], out)
    }
  }
  return out
}

export async function listMozFolders(profile: string): Promise<SourceFolder[]> {
  return (await folders(profile)).map((f) => ({ path: f.path.join('/'), name: f.path[f.path.length - 1], special: isSpecialName(f.path[f.path.length - 1]) }))
}

export async function* readMozProfile(profile: string, ctx: SourceContext): AsyncGenerator<SourceMessage> {
  const list = (await folders(profile)).filter((f) => ctx.wantsFolder(f.path.join('/'), isSpecialName(f.path[f.path.length - 1])))
  let i = 0
  for (const f of list) {
    i++
    ctx.progress(i, list.length, `Ordner ${f.path.join('/')}`)
    ctx.log(`Lese Ordner ${f.path.join('/')}`)
    if (f.maildir) {
      for (const sub of ['cur', 'new']) {
        const d = join(f.file, sub)
        if (!existsSync(d)) continue
        for (const name of await readdir(d)) {
          checkAbort(ctx.signal)
          const { raw, status } = stripMozillaHeaders(await readFile(join(d, name)))
          if (status & MOZ_EXPUNGED) continue
          const unread = sub === 'new' || !/:2,.*S/.test(name)
          yield { raw, folderPath: f.path, unread }
        }
      }
      continue
    }
    for await (const e of readMbox(f.file)) {
      checkAbort(ctx.signal)
      const { raw, status } = stripMozillaHeaders(e.raw)
      if (status & MOZ_EXPUNGED) continue
      yield { raw, folderPath: f.path, unread: !(status & MOZ_READ) }
    }
  }
}
