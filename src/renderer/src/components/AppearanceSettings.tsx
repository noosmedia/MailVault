import type { UiSettings } from '@shared/types'
import { call } from '../api'
import { useApp } from '../state'
import { ACCENTS } from '../theme'
import { guard } from './Dialog'
import { HERO_MODES, HeroBackground, useHeroImage } from './HeroBackground'
import { Icon } from './Icon'

const THEMES: { v: UiSettings['theme']; label: string }[] = [
  { v: 'light', label: 'Hell' },
  { v: 'dark', label: 'Dunkel' },
  { v: 'system', label: 'Wie das Betriebssystem' }
]

export function AppearanceSettings(): React.JSX.Element {
  const { ui, updateUi, setUi } = useApp()
  const image = useHeroImage(ui.heroImage)
  const choice = (key: string, label: string, on: boolean, preview: React.ReactNode, onClick: () => void): React.JSX.Element => (
    <button key={key} className={`heroChoice${on ? ' on' : ''}`} onClick={onClick}>
      <div className="pv">{preview}</div>
      <div className="lbl">{label}</div>
    </button>
  )
  return (
    <>
      <div className="section">Darstellung</div>
      <div className="intro">
        <Icon name="palette" size={40} className="bigIcon" />
        <div className="grow col" style={{ gap: 14 }}>
          <div className="formGrid">
            <label>Design:</label>
            <div className="row" style={{ gap: 18 }}>
              {THEMES.map((t) => (
                <label key={t.v} className="check"><input type="radio" checked={ui.theme === t.v} onChange={() => void updateUi({ theme: t.v })} />{t.label}</label>
              ))}
            </div>
            <label>Akzentfarbe:</label>
            <div className="swatches">
              {ACCENTS.map((a) => (
                <button key={a.hex} className={`swatch${ui.accent.toLowerCase() === a.hex ? ' on' : ''}`} style={{ background: a.hex }} title={a.name} onClick={() => void updateUi({ accent: a.hex })} />
              ))}
              <label className="check small" title="Eigene Farbe wählen">
                <input type="color" value={ui.accent} onChange={(e) => void updateUi({ accent: e.target.value })} style={{ width: 34, height: 26, padding: 0, border: 'none', background: 'none' }} />
                Eigene Farbe
              </label>
            </div>
          </div>
          <div className="col">
            <span>Hintergrund der Startseite (die Varianten passen sich der Akzentfarbe an):</span>
            <div className="heroChoices">
              {HERO_MODES.map((m) => choice(m.mode, m.label, ui.heroMode === m.mode, <HeroBackground mode={m.mode} accent={ui.accent} />, () => void updateUi({ heroMode: m.mode })))}
              {ui.heroImage && image && choice('image', 'Eigenes Bild', ui.heroMode === 'image', <HeroBackground mode="image" image={image} accent={ui.accent} />, () => void updateUi({ heroMode: 'image' }))}
            </div>
            <div className="row">
              <button className="btn" onClick={() => void guard(async () => {
                const s = await call<UiSettings | null>('ui:pickHero')
                if (s) setUi(s)
              })}>{ui.heroImage ? 'Anderes Bild wählen…' : 'Eigenes Bild wählen…'}</button>
              {ui.heroImage && <button className="btn" onClick={() => void guard(async () => setUi(await call<UiSettings>('ui:clearHero')))}>Bild entfernen</button>}
              <span className="small muted">Das Bild wird in den Datenordner kopiert und reist mit der portablen App mit.</span>
            </div>
          </div>
          <div className="small muted">Die Breite der Archivspalte ändern Sie, indem Sie deren rechten Rand ziehen (Doppelklick setzt sie zurück).</div>
        </div>
      </div>
    </>
  )
}
