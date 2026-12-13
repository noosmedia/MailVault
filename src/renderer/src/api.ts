import type { JobProgress } from '@shared/types'
import type { InvokeChannel } from '@shared/channels'

declare global {
  interface Window {
    mailvault: {
      invoke(channel: string, ...args: unknown[]): Promise<unknown>
      on(channel: string, cb: (payload: unknown) => void): () => void
      platform: string
    }
  }
}

export function call<T = void>(channel: InvokeChannel, ...args: unknown[]): Promise<T> {
  return window.mailvault.invoke(channel, ...args).catch((e: Error) => {
    throw new Error(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
  }) as Promise<T>
}

export function onJobProgress(cb: (p: JobProgress) => void): () => void {
  return window.mailvault.on('job:progress', (p) => cb(p as JobProgress))
}

export function fmtDate(ms: number, withTime = true): string {
  if (!ms) return ''
  const d = new Date(ms)
  return withTime
    ? d.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

// '"Anna Becker" <anna@x.de>, bob@y.de' → 'Anna Becker, bob@y.de'
export function displayNames(addrs: string): string {
  return addrs
    .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
    .map((a) => {
      const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(a)
      return (m ? m[1].trim() || m[2] : a).trim()
    })
    .filter(Boolean)
    .join(', ')
}

export function fmtBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toLocaleString('de-DE', { maximumFractionDigits: 2 })} GB`
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2).toLocaleString('de-DE')} MB`
  if (n >= 1024) return `${Math.round(n / 1024).toLocaleString('de-DE')} KB`
  return `${n} B`
}

export function fmtNum(n: number): string {
  return n.toLocaleString('de-DE')
}

export const STATUS_LABEL: Record<string, string> = {
  success: 'Erfolgreich',
  warning: 'Mit Warnungen',
  error: 'Fehlgeschlagen',
  cancelled: 'Abgebrochen'
}
