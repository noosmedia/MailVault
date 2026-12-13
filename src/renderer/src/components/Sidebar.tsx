import { useState } from 'react'
import type { ExportTargetType, FolderNode } from '@shared/types'
import { call } from '../api'
import { useApp, emptyQuery, type View } from '../state'
import { showMenu, type MenuItem } from './ContextMenu'
import { confirmDialog, guard, promptDialog } from './Dialog'
import { pickFolder } from './FolderPicker'
import { Brand } from './Brand'
import { HeroBackground } from './HeroBackground'
import { Icon } from './Icon'

export const EXPORT_TARGETS: { type: ExportTargetType; label: string; preset?: string }[] = [
  { type: 'imap', label: 'Microsoft Exchange / 365', preset: 'exchange' },
  { type: 'imap', label: 'Gmail', preset: 'gmail' },
  { type: 'imap', label: 'IMAP-Postfach' },
  { type: 'thunderbird', label: 'Mozilla Thunderbird' },
  { type: 'seamonkey', label: 'Mozilla SeaMonkey' },
  { type: 'directory', label: 'Verzeichnis (EML-Dateien)' },
  { type: 'mbox', label: 'MBOX-Dateien' }
]

function same(a: View, b: View): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'folder' && b.kind === 'folder') return a.id === b.id
  if (a.kind === 'searchFolder' && b.kind === 'searchFolder') return a.id === b.id
  return true
}

export function folderMenu(f: FolderNode, ctx: ReturnType<typeof useApp>): MenuItem[] {
  const isRoot = f.parentId === null
  return [
    { label: 'Ansicht aktualisieren', key: 'F5', onClick: () => ctx.refresh() },
    { label: 'Hier suchen…', onClick: () => ctx.go({ kind: 'search', folderId: f.id }) },
    { sep: true },
    { label: 'Exportieren nach', submenu: EXPORT_TARGETS.map((t) => ({ label: t.label, onClick: () => ctx.startExport([f.id], t.type, t.preset) })) },
    { sep: true },
    { label: 'Neuer Ordner…', onClick: () => void guard(async () => {
      const name = await promptDialog('Neuer Ordner')
      if (name) { await call('folders:create', f.id, name); ctx.refresh() }
    }) },
    { label: 'Umbenennen…', key: 'F2', disabled: isRoot, onClick: () => void renameFolder(f, ctx) },
    { label: 'Verschieben nach…', disabled: isRoot, onClick: () => void guard(async () => {
      const target = await pickFolder('Ordner verschieben nach', ctx.tree!)
      if (target !== null) { await call('folders:move', f.id, target); ctx.refresh() }
    }) },
    { label: 'Löschen', key: 'Entf', disabled: isRoot, danger: true, onClick: () => void deleteFolder(f, ctx) }
  ]
}

async function renameFolder(f: FolderNode, ctx: ReturnType<typeof useApp>): Promise<void> {
  await guard(async () => {
    const name = await promptDialog('Ordner umbenennen', f.name)
    if (name && name !== f.name) { await call('folders:rename', f.id, name); ctx.refresh() }
  })
}

async function deleteFolder(f: FolderNode, ctx: ReturnType<typeof useApp>): Promise<void> {
  await guard(async () => {
    if (!(await confirmDialog(`Soll der Ordner „${f.name}" mit allen Unterordnern und E-Mails endgültig aus dem Archiv gelöscht werden?`, 'Ordner löschen', 'Löschen'))) return
    await call('folders:delete', f.id)
    if (ctx.view.kind === 'folder' && ctx.view.id === f.id) ctx.go({ kind: 'start' })
    ctx.refresh()
  })
}

function FolderRow({ f, depth, open, toggle }: { f: FolderNode; depth: number; open: Set<number>; toggle: (id: number) => void }): React.JSX.Element {
  const ctx = useApp()
  const [drop, setDrop] = useState(false)
  const active = ctx.view.kind === 'folder' && ctx.view.id === f.id
  const isOpen = open.has(f.id)
  return (
    <>
      <div
        className={`treeRow${active ? ' active' : ''}${drop ? ' dropTarget' : ''}`}
        style={{ paddingLeft: 6 + depth * 16 }}
        tabIndex={0}
        onClick={() => ctx.go({ kind: 'folder', id: f.id })}
        onDoubleClick={() => toggle(f.id)}
        onContextMenu={(e) => showMenu(e, folderMenu(f, ctx))}
        onKeyDown={(e) => {
          if (e.key === 'F2' && f.parentId !== null) void renameFolder(f, ctx)
          if (e.key === 'Delete' && f.parentId !== null) void deleteFolder(f, ctx)
          if (e.key === 'F5') ctx.refresh()
        }}
        onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-mailvault-ids')) { e.preventDefault(); setDrop(true) } }}
        onDragLeave={() => setDrop(false)}
        onDrop={(e) => {
          setDrop(false)
          const ids = JSON.parse(e.dataTransfer.getData('application/x-mailvault-ids') || '[]') as number[]
          if (ids.length) void guard(async () => { await call('messages:move', ids, f.id); ctx.refresh() })
        }}
      >
        <span className="twisty" onClick={(e) => { e.stopPropagation(); toggle(f.id) }}>{f.children.length ? (isOpen ? '▾' : '▸') : ''}</span>
        <Icon name="folder" />
        <span className="tname" data-tip={f.name}>{f.name}</span>
        {f.count > 0 && <span className="count">{f.count.toLocaleString('de-DE')}</span>}
      </div>
      {isOpen && f.children.map((c) => <FolderRow key={c.id} f={c} depth={depth + 1} open={open} toggle={toggle} />)}
    </>
  )
}

function NavRow({ icon, label, view, depth = 0, twisty }: { icon: string; label: string; view: View; depth?: number; twisty?: React.ReactNode }): React.JSX.Element {
  const ctx = useApp()
  return (
    <div className={`treeRow${same(ctx.view, view) ? ' active' : ''}`} style={{ paddingLeft: 6 + depth * 16 }} onClick={() => ctx.go(view)}>
      <span className="twisty">{twisty}</span>
      <Icon name={icon} />
      <span>{label}</span>
    </div>
  )
}

export function Sidebar(): React.JSX.Element {
  const ctx = useApp()
  const [q, setQ] = useState('')
  // Collapsed at start so the archived mailboxes are not on screen right away.
  const [open, setOpen] = useState<Set<number>>(new Set())
  const [searchOpen, setSearchOpen] = useState(true)
  const toggle = (id: number): void => setOpen((s) => {
    const n = new Set(s)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    return n
  })
  const quick = (): void => {
    if (q.trim()) ctx.go({ kind: 'searchResults', query: emptyQuery(q.trim()), title: `Schnellsuche: ${q.trim()}` })
  }
  return (
    <aside className="side">
      <div className="sideArt" aria-hidden="true">
        <HeroBackground mode={ctx.ui.heroMode} image={ctx.heroImageUrl} accent={ctx.ui.accent} />
      </div>
      <div className="paneTitle">
        <Brand />
        Archiv
      </div>
      <form className="quick" onSubmit={(e) => { e.preventDefault(); quick() }}>
        <input type="text" placeholder="Schnellsuche im Archiv" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn small" type="submit" data-tip="Suchen" aria-label="Suchen"><Icon name="search" size={18} /></button>
      </form>
      <div className="tree">
        <NavRow icon="home" label="Startseite" view={{ kind: 'start' }} />
        {ctx.tree && <FolderRow f={ctx.tree} depth={0} open={open} toggle={toggle} />}
        <div className={`treeRow${ctx.view.kind === 'search' ? ' active' : ''}`} style={{ paddingLeft: 6 }} onClick={() => ctx.go({ kind: 'search' })}>
          <span className="twisty" onClick={(e) => { e.stopPropagation(); setSearchOpen(!searchOpen) }}>{ctx.searchFolders.length ? (searchOpen ? '▾' : '▸') : ''}</span>
          <Icon name="search" />
          <span>E-Mails suchen</span>
        </div>
        {searchOpen && ctx.searchFolders.map((s) => (
          <div key={s.id} className={`treeRow${ctx.view.kind === 'searchFolder' && ctx.view.id === s.id ? ' active' : ''}`} style={{ paddingLeft: 22 }}
            onClick={() => ctx.go({ kind: 'searchFolder', id: s.id })}
            onContextMenu={(e) => showMenu(e, [
              { label: 'Suchabfrage bearbeiten…', onClick: () => ctx.go({ kind: 'search', query: s.query }) },
              { label: 'Umbenennen…', onClick: () => void guard(async () => {
                const name = await promptDialog('Suchordner umbenennen', s.name)
                if (name) { await call('searchFolders:save', name, s.query, s.id); ctx.refresh() }
              }) },
              { label: 'Löschen', danger: true, onClick: () => void guard(async () => {
                if (await confirmDialog(`Suchordner „${s.name}" löschen? Die E-Mails bleiben im Archiv.`)) { await call('searchFolders:delete', s.id); ctx.refresh() }
              }) }
            ])}>
            <span className="twisty" />
            <Icon name="search" />
            <span className="tname" data-tip={s.name}>{s.name}</span>
          </div>
        ))}
        <NavRow icon="archive" label="E-Mails archivieren" view={{ kind: 'archive' }} />
        <NavRow icon="export" label="E-Mails exportieren" view={{ kind: 'export' }} />
        <NavRow icon="results" label="Letzte Ergebnisse" view={{ kind: 'results' }} />
        <NavRow icon="admin" label="Verwaltung" view={{ kind: 'admin' }} />
        <NavRow icon="info" label="Über MailVault" view={{ kind: 'about' }} />
      </div>
    </aside>
  )
}
