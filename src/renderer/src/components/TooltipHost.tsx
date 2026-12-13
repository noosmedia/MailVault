import { useEffect, useLayoutEffect, useRef, useState } from 'react'

// One tooltip for all views, including dialogs mounted outside the main root.
export function TooltipHost(): React.JSX.Element | null {
  const [target, setTarget] = useState<HTMLElement | null>(null)
  const tip = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let timer: number
    let current: HTMLElement | null = null
    const hide = (): void => {
      clearTimeout(timer)
      current = null
      setTarget(null)
    }
    const show = (event: Event): void => {
      const el = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-tip]') : null
      if (el === current) return
      hide()
      if (!el?.dataset.tip || (event instanceof MouseEvent && event.buttons)) return
      if (event.type === 'focusin' && !el.matches(':focus-visible')) return
      current = el
      timer = window.setTimeout(() => { if (el.isConnected) setTarget(el) }, event.type === 'focusin' ? 100 : 420)
    }
    const leave = (e: MouseEvent): void => {
      if (!(e.relatedTarget instanceof Node && current?.contains(e.relatedTarget))) hide()
    }
    const events = ['blur', 'resize', 'scroll', 'pointerdown', 'keydown', 'focusout']
    document.addEventListener('pointerover', show)
    document.addEventListener('pointerout', leave)
    document.addEventListener('focusin', show)
    events.forEach(name => window.addEventListener(name, hide, true))
    return () => {
      clearTimeout(timer)
      document.removeEventListener('pointerover', show)
      document.removeEventListener('pointerout', leave)
      document.removeEventListener('focusin', show)
      events.forEach(name => window.removeEventListener(name, hide, true))
    }
  }, [])

  useLayoutEffect(() => {
    const box = tip.current
    if (!target || !box) return
    const rect = target.getBoundingClientRect()
    const above = rect.top - box.offsetHeight - 8
    box.style.left = Math.max(8, Math.min(innerWidth - box.offsetWidth - 8, rect.left + (rect.width - box.offsetWidth) / 2)) + 'px'
    box.style.top = (above >= 8 ? above : Math.min(innerHeight - box.offsetHeight - 8, rect.bottom + 8)) + 'px'
    target.setAttribute('aria-describedby', box.id)
    return () => target.removeAttribute('aria-describedby')
  }, [target])
  return target ? <div ref={tip} id="mv-tip" role="tooltip">{target.dataset.tip}</div> : null
}
