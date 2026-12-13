import { UI_SCALES, type HeroMode, type UiSettings } from '@shared/types'
import { call } from '../api'
import { useApp } from '../state'
import { ACCENTS } from '../theme'
import { guard } from './Dialog'
import { HERO_MODES, HeroBackground } from './HeroBackground'
import { ColorField } from './Pickers'
import { Icon } from './Icon'

const THEMES: { v: UiSettings['theme']; label: string }[] = [
  { v: 'light', label: 'Hell' },
  { v: 'dark', label: 'Dunkel' },
  { v: 'system', label: 'Wie das Betriebssystem' }
]

export function AppearanceSettings(): React.JSX.Element {
  const { ui, heroImageUrl, updateUi, setUi, go } = useApp()
  const choice = (mode: HeroMode, label: string): React.JSX.Element => (
    <button key={mode} type="button" className="heroChoice" aria-pressed={ui.heroMode === mode}
      onClick={() => void guard(() => updateUi({ heroMode: mode }))}>
      <div className="pv">
        <HeroBackground mode={mode} image={heroImageUrl} accent={ui.accent} />
        {ui.heroMode === mode && <span className="heroCheck"><Icon name="check" size={16} /></span>}
      </div>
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
            <label id="scaleLabel">Ansichtsgröße:</label>
            <div className="scaleChoice" role="group" aria-labelledby="scaleLabel">
              {UI_SCALES.map((scale) => (
                <button key={scale} type="button" aria-pressed={scale === ui.scale} onClick={() => void updateUi({ scale })}>
                  {scale} %
                </button>
              ))}
            </div>
            <label>Akzentfarbe:</label>
            <div className="swatches">
              {ACCENTS.map((a) => (
                <button key={a.hex} className={`swatch${ui.accent.toLowerCase() === a.hex ? ' on' : ''}`} style={{ background: a.hex }} data-tip={a.name} aria-label={a.name} onClick={() => void updateUi({ accent: a.hex })} />
              ))}
              <ColorField value={ui.accent} onChange={(accent) => void updateUi({ accent })} />
            </div>
          </div>
          <div className="col">
            <div className="row heroHeading">
              <span id="backgroundTitle">Hintergrund für Startseite und Archivspalte</span>
              <button type="button" className="link small" onClick={() => go({ kind: 'start' })}>Startseite ansehen</button>
            </div>
            <div className="heroChoices" role="group" aria-labelledby="backgroundTitle">
              {HERO_MODES.map(m => choice(m.mode, m.label))}
              {ui.heroImage && heroImageUrl && choice('image', 'Eigenes Bild')}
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
