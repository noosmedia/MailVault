import { DateTimeField, NumberField } from '../components/Pickers'
import { useState } from 'react'
import type { DateRange, SearchQuery } from '@shared/types'
import { call } from '../api'
import { guard, promptDialog } from '../components/Dialog'
import { pickFolder } from '../components/FolderPicker'
import { Icon } from '../components/Icon'
import { emptyQuery, folderPathOf, useApp } from '../state'

const DAY = 86400000

function RangeInput({ value, onChange }: { value: DateRange; onChange: (r: DateRange) => void }): React.JSX.Element {
  const mode = value.kind === 'lastDays' ? `last${value.days}` : value.kind
  const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 10)
  return (
    <div className="row">
      <select value={mode} onChange={(e) => {
        const v = e.target.value
        if (v === 'none') onChange({ kind: 'none' })
        else if (v === 'between') onChange({ kind: 'between', from: Date.now() - 30 * DAY, to: Date.now() })
        else onChange({ kind: 'lastDays', days: Number(v.slice(4)) })
      }} style={{ width: 225 }}>
        <option value="none">Keine Einschränkung</option>
        <option value="last1">Heute und gestern</option>
        <option value="last7">Letzte 7 Tage</option>
        <option value="last30">Letzte 30 Tage</option>
        <option value="last365">Letztes Jahr</option>
        <option value="between">Benutzerdefiniert…</option>
      </select>
      {value.kind === 'between' && (
        <>
          <DateTimeField label="Von" value={iso(value.from)} onChange={(next) => onChange({ ...value, from: new Date(next).getTime() })} />
          <span>bis</span>
          <DateTimeField label="Bis" value={iso(value.to)} onChange={(next) => onChange({ ...value, to: new Date(next).getTime() + DAY - 1 })} />
        </>
      )}
    </div>
  )
}

export function SearchPage({ folderId, initial }: { folderId?: number; initial?: SearchQuery }): React.JSX.Element {
  const { tree, go, refresh } = useApp()
  const [q, setQ] = useState<SearchQuery>(() => initial ?? { ...emptyQuery(), folderId: folderId ?? null })
  const set = (patch: Partial<SearchQuery>): void => setQ({ ...q, ...patch })
  const folderLabel = q.folderId === null ? '(Alle Ordner)' : (folderPathOf(tree, q.folderId) ?? []).join('/') || 'Eigenes Archiv'
  const size = q.size
  const run = (): void => go({ kind: 'searchResults', query: q, title: q.text ? `Suche: ${q.text}` : 'Suchergebnis' })

  return (
    <div className="page">
      <div className="intro">
        <Icon name="search" size={48} className="bigIcon" />
        <div>Um nach Wortbestandteilen zu suchen, verwenden Sie Wildcards. Beispiel: <b>Auto*</b> findet Automatisch, Autoreparatur und Automobil. Mehrere Begriffe müssen alle vorkommen; Wortgruppen setzen Sie in Anführungszeichen. Groß-/Kleinschreibung und Akzente spielen keine Rolle.</div>
      </div>
      <form onSubmit={(e) => { e.preventDefault(); run() }}>
        <div className="section">Suchen</div>
        <div className="formGrid">
          <label>Suchen nach:</label>
          <input type="text" autoFocus value={q.text} onChange={(e) => set({ text: e.target.value })} />
          <span />
          <div className="row" style={{ flexWrap: 'wrap', gap: '6px 22px' }}>
            <label className="check"><input type="checkbox" checked={q.inSubject} onChange={(e) => set({ inSubject: e.target.checked })} />Betreff</label>
            <label className="check"><input type="checkbox" checked={q.inAddresses} onChange={(e) => set({ inAddresses: e.target.checked })} />Absender/Empfänger</label>
            <label className="check"><input type="checkbox" checked={q.inBody} onChange={(e) => set({ inBody: e.target.checked })} />Nachrichteninhalt</label>
            <label className="check"><input type="checkbox" checked={q.inAttachmentNames} onChange={(e) => set({ inAttachmentNames: e.target.checked })} />Anhangdateinamen</label>
            <label className="check"><input type="checkbox" checked={q.inAttachmentContents} onChange={(e) => set({ inAttachmentContents: e.target.checked })} />Anhanginhalte</label>
          </div>
        </div>
        <div className="section">Allgemein</div>
        <div className="formGrid">
          <label>Ordner:</label>
          <div className="row">
            <input type="text" className="grow" readOnly value={folderLabel} />
            <button type="button" className="btn" onClick={async () => { const f = await pickFolder('Ordner auswählen', tree!); if (f !== null) set({ folderId: f }) }}>…</button>
            {q.folderId !== null && <button type="button" className="btn" onClick={() => set({ folderId: null })}>Alle</button>}
          </div>
          <span />
          <label className="check"><input type="checkbox" checked={q.includeSubfolders} onChange={(e) => set({ includeSubfolders: e.target.checked })} />Unterordner einschließen</label>
          <label>Von:</label>
          <input type="text" value={q.from} onChange={(e) => set({ from: e.target.value })} />
          <label>An/Cc/Bcc:</label>
          <input type="text" value={q.to} onChange={(e) => set({ to: e.target.value })} />
          <label>Datum:</label>
          <RangeInput value={q.date} onChange={(date) => set({ date })} />
          <label>Archivierungsdatum:</label>
          <RangeInput value={q.archivedDate} onChange={(archivedDate) => set({ archivedDate })} />
        </div>
        <div className="section">Erweitert</div>
        <div className="formGrid">
          <label>Nachrichten:</label>
          <div className="row" style={{ gap: 22 }}>
            <label className="check"><input type="checkbox" checked={q.withAttachments} onChange={(e) => set({ withAttachments: e.target.checked })} />mit Anhängen</label>
            <label className="check"><input type="checkbox" checked={q.withoutAttachments} onChange={(e) => set({ withoutAttachments: e.target.checked })} />ohne Anhänge</label>
          </div>
          <label>Größe:</label>
          <div className="row">
            <select style={{ width: 225 }} value={size.kind} onChange={(e) => {
              const k = e.target.value
              set({ size: k === 'none' ? { kind: 'none' } : k === 'between' ? { kind: 'between', minKb: 0, maxKb: 1024 } : { kind: k as 'atLeast', kb: 100 } })
            }}>
              <option value="none">Keine Einschränkung</option>
              <option value="atLeast">Mindestens</option>
              <option value="atMost">Höchstens</option>
              <option value="between">Zwischen</option>
            </select>
            {(size.kind === 'atLeast' || size.kind === 'atMost') && <><NumberField min={0} style={{ width: 90 }} value={size.kb} onChange={(e) => set({ size: { ...size, kb: Number(e.target.value) } })} /> KB</>}
            {size.kind === 'between' && <><NumberField min={0} style={{ width: 90 }} value={size.minKb} onChange={(e) => set({ size: { ...size, minKb: Number(e.target.value) } })} /> und <NumberField min={0} style={{ width: 90 }} value={size.maxKb} onChange={(e) => set({ size: { ...size, maxKb: Number(e.target.value) } })} /> KB</>}
          </div>
          <label>Wichtigkeit:</label>
          <div className="row" style={{ gap: 18 }}>
            {(['all', 'low', 'normal', 'high'] as const).map((p) => (
              <label key={p} className="check"><input type="radio" checked={q.priority === p} onChange={() => set({ priority: p })} />{{ all: 'Alle', low: 'Niedrig', normal: 'Normal', high: 'Hoch' }[p]}</label>
            ))}
          </div>
        </div>
        <div className="row" style={{ marginTop: 22 }}>
          <button type="button" className="btn" onClick={() => setQ({ ...emptyQuery(), folderId: null })}>Neue Suchabfrage</button>
          <button type="button" className="btn" onClick={() => void guard(async () => {
            const name = await promptDialog('Name des Suchordners', q.text || 'Neuer Suchordner')
            if (!name) return
            const id = await call<number>('searchFolders:save', name, q)
            refresh()
            go({ kind: 'searchFolder', id })
          })}>Suchordner erstellen…</button>
          <span className="grow" />
          <button type="submit" className="btn primary" style={{ minWidth: 120 }}>Suchen</button>
        </div>
      </form>
    </div>
  )
}
