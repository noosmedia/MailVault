import { dirname } from 'node:path'

// Linux desktop entry: decides whether this MailVault may take over the existing
// ~/.local/share/applications entry. The entry decides which program (and therefore which
// MailVaultData folder) the start menu opens, so a test start of another copy must not
// redirect it to a different archive.

export function execTarget(entry: string): string | null {
  const m = /^Exec="([^"]+)"/m.exec(entry)
  return m ? m[1] : null
}

// true: leave the existing entry alone. It points to another MailVault that still exists and
// uses a different data folder (another directory, or this copy runs with MAILVAULT_DATA).
// A copy in the same directory uses the same MailVaultData, so it may take over (upgrade).
export function keepForeignEntry(existing: string | null, current: string, dataOverride: boolean, exists: (path: string) => boolean): boolean {
  if (!existing) return false
  const target = execTarget(existing)
  if (!target || target === current || !exists(target)) return false
  return dataOverride || dirname(target) !== dirname(current)
}
