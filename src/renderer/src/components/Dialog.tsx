import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'

// Open dialogs, innermost last: Escape only closes the topmost one.
const stack: symbol[] = []

export function Dialog({ title, children, footer, onClose, wide }: { title: string; children: ReactNode; footer?: ReactNode; onClose: () => void; wide?: boolean }): React.JSX.Element {
  const [me] = useState(() => Symbol('dialog'))
  useEffect(() => {
    stack.push(me)
    return () => {
      stack.splice(stack.indexOf(me), 1)
    }
  }, [me])
  useEffect(() => {
    const k = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector(':popover-open, select:open') && stack[stack.length - 1] === me) onClose()
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose, me])
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog${wide ? ' wide' : ''}`} role="dialog" aria-label={title}>
        <div className="dialogTitle">
          <span>{title}</span>
          <button onClick={onClose} aria-label="Schließen">×</button>
        </div>
        <div className="dialogBody">{children}</div>
        {footer && <div className="dialogFoot">{footer}</div>}
      </div>
    </div>
  )
}

// Imperative helpers for simple prompts (rendered into a temporary root).
function mount<T>(render: (done: (v: T) => void) => ReactNode): Promise<T> {
  return new Promise((resolve) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const done = (v: T): void => {
      root.unmount()
      host.remove()
      resolve(v)
    }
    root.render(render(done))
  })
}

export function confirmDialog(message: string, title = 'MailVault', okLabel = 'OK'): Promise<boolean> {
  return mount<boolean>((done) => (
    <Dialog title={title} onClose={() => done(false)} footer={<><span /><div className="row"><button className="btn primary" autoFocus onClick={() => done(true)}>{okLabel}</button><button className="btn" onClick={() => done(false)}>Abbrechen</button></div></>}>
      <div style={{ whiteSpace: 'pre-wrap' }}>{message}</div>
    </Dialog>
  ))
}

export function alertDialog(message: string, title = 'MailVault'): Promise<void> {
  return mount<void>((done) => (
    <Dialog title={title} onClose={() => done()} footer={<><span /><button className="btn primary" autoFocus onClick={() => done()}>OK</button></>}>
      <div style={{ whiteSpace: 'pre-wrap' }}>{message}</div>
    </Dialog>
  ))
}

function PromptBody({ label, initial, done }: { label: string; initial: string; done: (v: string | null) => void }): React.JSX.Element {
  const [v, setV] = useState(initial)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => ref.current?.select(), [])
  return (
    <Dialog title={label} onClose={() => done(null)} footer={<><span /><div className="row"><button className="btn primary" disabled={!v.trim()} onClick={() => done(v.trim())}>OK</button><button className="btn" onClick={() => done(null)}>Abbrechen</button></div></>}>
      <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) done(v.trim()) }}>
        <input ref={ref} type="text" style={{ width: '100%' }} value={v} onChange={(e) => setV(e.target.value)} autoFocus />
      </form>
    </Dialog>
  )
}

export function promptDialog(label: string, initial = ''): Promise<string | null> {
  return mount<string | null>((done) => <PromptBody label={label} initial={initial} done={done} />)
}

export async function guard(fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn()
  } catch (e) {
    await alertDialog((e as Error).message, 'Fehler')
  }
}
