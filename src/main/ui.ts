import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import type { UiSettings } from '@shared/types'

export const DEFAULT_UI: UiSettings = { theme: 'system', accent: '#1f6f8b', sidebarWidth: 270, heroMode: 'default', heroImage: null }

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }

// Appearance settings live in ui.json (not in the encrypted archive) so the lock screen
// already shows the chosen theme.
export class UiStore {
  constructor(private dir: string) {}

  private get file(): string {
    return join(this.dir, 'ui.json')
  }

  get(): UiSettings {
    try {
      return { ...DEFAULT_UI, ...(JSON.parse(readFileSync(this.file, 'utf8')) as Partial<UiSettings>) }
    } catch {
      return { ...DEFAULT_UI }
    }
  }

  set(patch: Partial<UiSettings>): UiSettings {
    const next = { ...this.get(), ...patch }
    if (!/^#[0-9a-f]{6}$/i.test(next.accent)) next.accent = DEFAULT_UI.accent
    next.sidebarWidth = Math.min(700, Math.max(200, Math.round(next.sidebarWidth)))
    writeFileSync(this.file, JSON.stringify(next, null, 2))
    return next
  }

  // Copies the chosen picture next to the archive, so it travels with the portable data folder.
  setHeroImage(source: string): UiSettings {
    const ext = extname(source).toLowerCase()
    if (!MIME[ext]) throw new Error('Bitte ein Bild im Format PNG, JPG, WEBP oder GIF wählen')
    const old = this.get().heroImage
    const name = `hero-${Date.now()}${ext}` // new name per picture so the UI reloads it
    if (old) rmSync(join(this.dir, old), { force: true })
    copyFileSync(source, join(this.dir, name))
    return this.set({ heroImage: name, heroMode: 'image' })
  }

  clearHeroImage(): UiSettings {
    const old = this.get().heroImage
    if (old) rmSync(join(this.dir, old), { force: true })
    const cur = this.get()
    return this.set({ heroImage: null, heroMode: cur.heroMode === 'image' ? 'default' : cur.heroMode })
  }

  heroImageDataUrl(): string | null {
    const name = this.get().heroImage
    if (!name) return null
    const p = join(this.dir, name)
    if (!existsSync(p)) return null
    return `data:${MIME[extname(name).toLowerCase()] ?? 'image/png'};base64,${readFileSync(p).toString('base64')}`
  }
}
