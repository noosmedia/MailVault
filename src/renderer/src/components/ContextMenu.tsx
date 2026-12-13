import { useEffect, useState } from 'react'

export type MenuItem =
  | { label: string; onClick: () => void; disabled?: boolean; key?: string; danger?: boolean }
  | { sep: true }
  | { label: string; submenu: MenuItem[] }

interface State { x: number; y: number; items: MenuItem[] }

let open: ((s: State | null) => void) | null = null

export function showMenu(e: { clientX: number; clientY: number; preventDefault(): void }, items: MenuItem[]): void {
  e.preventDefault()
  open?.({ x: e.clientX, y: e.clientY, items })
}

function Menu({ x, y, items, close }: State & { close: () => void }): React.JSX.Element {
  const [sub, setSub] = useState<{ i: number; y: number } | null>(null)
  const left = Math.min(x, window.innerWidth - 230)
  const top = Math.min(y, window.innerHeight - items.length * 28 - 10)
  return (
    <>
      <div className="ctx" style={{ left, top }} onMouseDown={(e) => e.stopPropagation()}>
        {items.map((it, i) =>
          'sep' in it ? <hr key={i} /> : 'submenu' in it ? (
            <button key={i} onMouseEnter={(e) => setSub({ i, y: (e.currentTarget as HTMLElement).getBoundingClientRect().top })} onClick={(e) => setSub({ i, y: (e.currentTarget as HTMLElement).getBoundingClientRect().top })}>
              <span>{it.label}</span><span>▸</span>
            </button>
          ) : (
            <button key={i} disabled={it.disabled} className={it.danger ? 'error' : ''} onMouseEnter={() => setSub(null)} onClick={() => { close(); it.onClick() }}>
              <span>{it.label}</span>{it.key && <span className="key">{it.key}</span>}
            </button>
          )
        )}
      </div>
      {sub && 'submenu' in items[sub.i] && (
        <Menu x={left + 220} y={sub.y} items={(items[sub.i] as { submenu: MenuItem[] }).submenu} close={close} />
      )}
    </>
  )
}

export function ContextMenuHost(): React.JSX.Element | null {
  const [state, setState] = useState<State | null>(null)
  useEffect(() => {
    open = setState
    const close = (): void => setState(null)
    window.addEventListener('mousedown', close)
    window.addEventListener('blur', close)
    window.addEventListener('keydown', (e) => e.key === 'Escape' && close())
    return () => {
      open = null
      window.removeEventListener('mousedown', close)
      window.removeEventListener('blur', close)
    }
  }, [])
  return state ? <Menu {...state} close={() => setState(null)} /> : null
}
