import { app } from 'electron'
import { accessSync, constants, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

// Portable data location: a "MailVaultData" folder next to the executable the user started.
// - Windows portable .exe: electron-builder sets PORTABLE_EXECUTABLE_DIR (the .exe extracts to temp).
// - Linux AppImage: APPIMAGE points at the image file.
// - macOS: next to MailVault.app.
// - Unpacked zip/tar.gz: next to the executable.
// Falls back to the OS user data dir if that location is not writable (e.g. read-only DMG).
function portableBaseDir(): string {
  if (process.env.MAILVAULT_DATA) return dirname(process.env.MAILVAULT_DATA)
  if (process.env.PORTABLE_EXECUTABLE_DIR) return process.env.PORTABLE_EXECUTABLE_DIR
  if (process.env.APPIMAGE) return dirname(process.env.APPIMAGE)
  if (!app.isPackaged) return process.cwd()
  const exe = app.getPath('exe')
  if (process.platform === 'darwin') {
    const i = exe.indexOf('.app/')
    if (i > 0) return dirname(exe.slice(0, i + 4))
  }
  return dirname(exe)
}

let resolved: string | null = null

export function dataDir(): string {
  if (resolved) return resolved
  const candidate = process.env.MAILVAULT_DATA ?? join(portableBaseDir(), 'MailVaultData')
  try {
    mkdirSync(candidate, { recursive: true })
    accessSync(candidate, constants.W_OK)
    resolved = candidate
  } catch {
    resolved = join(app.getPath('userData'), 'MailVaultData')
    mkdirSync(resolved, { recursive: true })
  }
  return resolved
}

// The executable a desktop shortcut should launch.
export function launcherPath(): string {
  return process.env.PORTABLE_EXECUTABLE_FILE ?? process.env.APPIMAGE ?? app.getPath('exe')
}
