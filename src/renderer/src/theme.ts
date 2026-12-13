import type { UiSettings } from '@shared/types'

export const ACCENTS: { name: string; hex: string }[] = [
  { name: 'Petrol', hex: '#1f6f8b' },
  { name: 'Blau', hex: '#2563b0' },
  { name: 'Indigo', hex: '#4f46c8' },
  { name: 'Violett', hex: '#7c3aad' },
  { name: 'Beere', hex: '#b0306a' },
  { name: 'Rot', hex: '#c23a30' },
  { name: 'Orange', hex: '#c8640f' },
  { name: 'Grün', hex: '#2f7d4a' },
  { name: 'Graphit', hex: '#4b5563' }
]

function hexToHsl(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  const r = ((n >> 16) & 255) / 255
  const g = ((n >> 8) & 255) / 255
  const b = (n & 255) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l * 100]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s * 100, l * 100]
}

const hsl = (h: number, s: number, l: number): string => `hsl(${Math.round(((h % 360) + 360) % 360)} ${Math.round(s)}% ${Math.round(Math.min(95, Math.max(5, l)))}%)`

export function isDark(ui: UiSettings): boolean {
  return ui.theme === 'dark' || (ui.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
}

// Sets data-theme and derives all accent shades used by styles.css from one color.
export function applyUi(ui: UiSettings): void {
  const root = document.documentElement
  const dark = isDark(ui)
  root.dataset.theme = dark ? 'dark' : 'light'
  const [h, s, l] = hexToHsl(ui.accent)
  const set = (k: string, v: string): void => root.style.setProperty(k, v)
  set('--accent', ui.accent)
  set('--accent-dark', hsl(h, s, l - 12))
  set('--accent-light', hsl(h, s, l + 16))
  set('--accent-alt', hsl(h + 40, s, l + 8))
  set('--accent-soft', dark ? hsl(h, Math.min(s, 45), 24) : hsl(h, Math.min(s, 60), 92))
  set('--accent-text', dark ? hsl(h, Math.min(s, 70), 68) : hsl(h, s, l - 10))
  set('--sel', dark ? hsl(h, s, Math.min(l, 40)) : ui.accent)
  set('--sidebar-w', `${ui.sidebarWidth}px`)
}
