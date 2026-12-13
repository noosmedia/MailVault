import { useEffect, useLayoutEffect, useRef, useState } from 'react'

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

function Menu({ x, y, items, close, parentLeft }: State & { close: () => void; parentLeft?: number }): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const [sub, setSub] = useState<{ i: number; left: number; x: number; y: number } | null>(null)
  const openSub = (i: number, button: HTMLButtonElement): void => {
    const rect = button.getBoundingClientRect()
    setSub({ i, left: rect.left, x: rect.right, y: rect.top })
  }
  useLayoutEffect(() => {
    const el = box.current!
    const limit = innerWidth - el.offsetWidth - 6
    const left = parentLeft !== undefined && x > limit ? parentLeft - el.offsetWidth : x
    el.style.left = Math.max(6, Math.min(left, limit)) + 'px'
    el.style.top = Math.max(6, Math.min(y, innerHeight - el.offsetHeight - 6)) + 'px'
    setSub(null)
  }, [x, y, parentLeft, items])
  return (
    <>
      <div className="ctx" ref={box} onScroll={() => setSub(null)} onMouseDown={(e) => e.stopPropagation()}>
        {items.map((it, i) =>
          'sep' in it ? <hr key={i} /> : 'submenu' in it ? (
            <button key={i} onMouseEnter={(e) => openSub(i, e.currentTarget)} onClick={(e) => openSub(i, e.currentTarget)}>
              <span>{it.label}</span><span>▸</span>
            </button>
          ) : (
            <button key={i} disabled={it.disabled} className={it.danger ? 'error' : ''} onMouseEnter={() => setSub(null)} onClick={() => { close(); it.onClick() }}>
              <span>{it.label}</span>{it.key && <span className="key">{it.key}</span>}
            </button>
          )
        )}
      </div>
      {sub && items[sub.i] && 'submenu' in items[sub.i] && (
        <Menu x={sub.x} parentLeft={sub.left} y={sub.y} items={(items[sub.i] as { submenu: MenuItem[] }).submenu} close={close} />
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
    const escape = (e: KeyboardEvent): void => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', escape)
    window.addEventListener('resize', close)
    return () => {
      open = null
      window.removeEventListener('mousedown', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', escape)
      window.removeEventListener('resize', close)
    }
  }, [])
  return state ? <Menu {...state} close={() => setState(null)} /> : null
}
