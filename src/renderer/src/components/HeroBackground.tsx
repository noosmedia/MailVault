import { useEffect, useRef, useState } from 'react'
import type { HeroMode } from '@shared/types'
import { Landscape } from './Landscape'
import { call } from '../api'

// Loads the custom start-page picture (as data URL) whenever its file name changes.
export function useHeroImage(name: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    if (!name) setUrl(null)
    else void call<string | null>('ui:heroImage').then((u) => live && setUrl(u))
    return () => {
      live = false
    }
  }, [name])
  return url
}

// Start-page backgrounds. All variants take their colors from the accent CSS variables,
// so they follow the accent color chosen under Verwaltung → Darstellung.

// Period of 500 units, drawn over 2000 so a translateX(-50%) loop is seamless.
const WAVE = 'M0 60 C150 10 350 110 500 60 C650 10 850 110 1000 60 C1150 10 1350 110 1500 60 C1650 10 1850 110 2000 60 V200 H0 Z'

function Particles({ accentKey }: { accentKey: string }): React.JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')!
    let w = 0
    let h = 0
    const resize = (): void => {
      const r = canvas.getBoundingClientRect()
      w = canvas.width = Math.max(1, Math.round(r.width * devicePixelRatio))
      h = canvas.height = Math.max(1, Math.round(r.height * devicePixelRatio))
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    const count = Math.round(Math.min(70, Math.max(18, (w * h) / 9000 / devicePixelRatio)))
    const pts = Array.from({ length: count }, () => ({ x: Math.random() * w, y: Math.random() * h, vx: (Math.random() - 0.5) * 0.35, vy: (Math.random() - 0.5) * 0.35, r: 1 + Math.random() * 2 }))
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let raf = 0
    const link = 120 * devicePixelRatio
    const frame = (): void => {
      ctx.clearRect(0, 0, w, h)
      for (const p of pts) {
        if (!reduce) {
          p.x += p.vx * devicePixelRatio
          p.y += p.vy * devicePixelRatio
          if (p.x < 0 || p.x > w) p.vx *= -1
          if (p.y < 0 || p.y > h) p.vy *= -1
        }
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.r * devicePixelRatio, 0, Math.PI * 2)
        ctx.fillStyle = 'rgba(255,255,255,.75)'
        ctx.fill()
      }
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          const d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y)
          if (d < link) {
            ctx.strokeStyle = `rgba(255,255,255,${(0.35 * (1 - d / link)).toFixed(3)})`
            ctx.lineWidth = devicePixelRatio
            ctx.beginPath()
            ctx.moveTo(pts[i].x, pts[i].y)
            ctx.lineTo(pts[j].x, pts[j].y)
            ctx.stroke()
          }
        }
      }
      if (!reduce) raf = requestAnimationFrame(frame)
    }
    frame()
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [accentKey])
  return <canvas ref={ref} />
}

export function HeroBackground({ mode, image, accent }: { mode: HeroMode; image?: string | null; accent: string }): React.JSX.Element {
  if (mode === 'image' && image) return <div className="heroBg image" style={{ backgroundImage: `url("${image}")` }} />
  if (mode === 'waves') {
    return (
      <div className="heroBg waves">
        {[0, 1, 2].map((i) => (
          <svg key={i} viewBox="0 0 2000 200" preserveAspectRatio="none" aria-hidden="true"><path d={WAVE} fill="#fff" /></svg>
        ))}
      </div>
    )
  }
  if (mode === 'particles') return <div className="heroBg particles"><Particles accentKey={accent} /></div>
  if (mode === 'aurora') return <div className="heroBg aurora"><span /><span /><span /></div>
  if (mode === 'gradient') return <div className="heroBg gradient" />
  return <div className="heroBg default"><Landscape /></div>
}

export const HERO_MODES: { mode: HeroMode; label: string }[] = [
  { mode: 'default', label: 'Standard' },
  { mode: 'gradient', label: 'Farbverlauf (animiert)' },
  { mode: 'waves', label: 'Wellen (animiert)' },
  { mode: 'particles', label: 'Netzwerk (animiert)' },
  { mode: 'aurora', label: 'Polarlicht (animiert)' }
]
