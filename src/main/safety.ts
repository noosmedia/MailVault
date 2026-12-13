import { readdirSync, rmSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { safeName } from './exporters'

// File types that can run code when opened with the system's default program
// (programs, scripts, shortcuts, installers, disk images, Office files with macros).
const RISKY = new Set([
  // Windows
  'exe', 'com', 'bat', 'cmd', 'scr', 'pif', 'msi', 'msp', 'mst', 'msc', 'cpl', 'hta', 'js', 'jse', 'vbs', 'vbe', 'wsf', 'wsh', 'wsc', 'ws',
  'ps1', 'ps1xml', 'ps2', 'psc1', 'psm1', 'psd1', 'reg', 'lnk', 'url', 'scf', 'inf', 'jar', 'application', 'appref-ms', 'gadget', 'dll',
  'sys', 'ocx', 'appx', 'appxbundle', 'msix', 'msixbundle', 'chm', 'hlp', 'iso', 'img', 'vhd', 'vhdx', 'xll', 'settingcontent-ms',
  'library-ms', 'diagcab', 'cab',
  // Office with macros
  'docm', 'dotm', 'xlsm', 'xltm', 'xlam', 'pptm', 'potm', 'ppam', 'ppsm', 'sldm',
  // Linux / macOS
  'sh', 'bash', 'zsh', 'csh', 'ksh', 'run', 'bin', 'appimage', 'desktop', 'deb', 'rpm', 'py', 'pl', 'rb', 'command', 'app', 'pkg', 'dmg',
  'mpkg', 'tool', 'workflow', 'scpt'
])

export function isRiskyAttachment(filename: string): boolean {
  // Windows ignores trailing dots and spaces, so "rechnung.exe. " is an .exe as well.
  const name = filename.trim().replace(/[.\s]+$/, '').toLowerCase()
  const dot = name.lastIndexOf('.')
  return dot >= 0 && RISKY.has(name.slice(dot + 1))
}

// Attachments and messages opened in another program are written unencrypted to a temporary
// folder. All of them live below one folder per session, which is removed on quit; folders left
// behind by a crash are removed on the next start.
const PREFIX = 'mailvault-'
let sessionDir: string | null = null

export async function writeTempFile(name: string, data: Buffer, base = tmpdir()): Promise<string> {
  if (!sessionDir) sessionDir = await mkdtemp(join(base, PREFIX))
  const dir = await mkdtemp(join(sessionDir, 'f-'))
  const p = join(dir, safeName(name, 100))
  await writeFile(p, data, { mode: 0o600 })
  return p
}

export function removeTempFiles(): void {
  if (!sessionDir) return
  try {
    rmSync(sessionDir, { recursive: true, force: true })
  } catch {
    // still opened by another program (Windows); removed on the next start
  }
  sessionDir = null
}

export function removeStaleTempFiles(base = tmpdir()): void {
  let names: string[]
  try {
    names = readdirSync(base)
  } catch {
    return
  }
  for (const n of names) {
    if (!n.startsWith(PREFIX)) continue
    try {
      rmSync(join(base, n), { recursive: true, force: true })
    } catch {
      // not ours or still in use
    }
  }
}
