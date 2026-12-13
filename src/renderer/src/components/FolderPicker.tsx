import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { FolderNode } from '@shared/types'
import { Dialog } from './Dialog'
import { Icon } from './Icon'

// Tree with single (radio) or multiple (checkbox) selection of archive folders.
export function FolderTree({ root, selected, onToggle, multi }: { root: FolderNode; selected: Set<number>; onToggle: (id: number) => void; multi?: boolean }): React.JSX.Element {
  const [open, setOpen] = useState<Set<number>>(new Set([root.id]))
  const row = (f: FolderNode, depth: number): React.JSX.Element => (
    <div key={f.id}>
      <div className={`treeRow${!multi && selected.has(f.id) ? ' active' : ''}`} style={{ paddingLeft: 4 + depth * 16 }} onClick={() => !multi && onToggle(f.id)}>
        <span className="twisty" onClick={(e) => { e.stopPropagation(); setOpen((s) => { const n = new Set(s); if (n.has(f.id)) n.delete(f.id); else n.add(f.id); return n }) }}>
          {f.children.length ? (open.has(f.id) ? '▾' : '▸') : ''}
        </span>
        {multi && <input type="checkbox" checked={selected.has(f.id)} onChange={() => onToggle(f.id)} />}
        <Icon name="folder" />
        <span>{f.name}</span>
      </div>
      {open.has(f.id) && f.children.map((c) => row(c, depth + 1))}
    </div>
  )
  return <div className="folderBox">{row(root, 0)}</div>
}

function Picker({ title, root, done }: { title: string; root: FolderNode; done: (id: number | null) => void }): React.JSX.Element {
  const [sel, setSel] = useState<number | null>(null)
  return (
    <Dialog title={title} onClose={() => done(null)} footer={<><span /><div className="row"><button className="btn primary" disabled={sel === null} onClick={() => done(sel)}>OK</button><button className="btn" onClick={() => done(null)}>Abbrechen</button></div></>}>
      <FolderTree root={root} selected={new Set(sel === null ? [] : [sel])} onToggle={setSel} />
    </Dialog>
  )
}

export function pickFolder(title: string, root: FolderNode): Promise<number | null> {
  return new Promise((resolve) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const r = createRoot(host)
    r.render(<Picker title={title} root={root} done={(v) => { r.unmount(); host.remove(); resolve(v) }} />)
  })
}
