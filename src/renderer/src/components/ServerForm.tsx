import { NumberField } from './Pickers'
import { useState } from 'react'
import type { ImapConfig, Pop3Config } from '@shared/types'
import { call } from '../api'

type Cfg = ImapConfig | Pop3Config

const SECURITY: Record<'imap' | 'pop3', { v: Cfg['security']; label: string; port: number }[]> = {
  imap: [
    { v: 'tls', label: 'IMAP-TLS (SSL, Port 993)', port: 993 },
    { v: 'starttls', label: 'IMAP mit STARTTLS (Port 143)', port: 143 },
    { v: 'none', label: 'IMAP unverschlüsselt (Port 143)', port: 143 }
  ],
  pop3: [
    { v: 'tls', label: 'POP3-TLS (SSL, Port 995)', port: 995 },
    { v: 'starttls', label: 'POP3 mit STARTTLS (Port 110)', port: 110 },
    { v: 'none', label: 'POP3 unverschlüsselt (Port 110)', port: 110 }
  ]
}

export function ServerForm<T extends Cfg>({ kind, cfg, onChange, showToken, note }: { kind: 'imap' | 'pop3'; cfg: T; onChange: (c: T) => void; showToken?: boolean; note?: string }): React.JSX.Element {
  const [test, setTest] = useState<{ ok: boolean; msg: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<T>): void => onChange({ ...cfg, ...patch })
  return (
    <div className="formGrid">
      <label>E-Mail-Adresse:</label>
      <input type="email" value={cfg.email} onChange={(e) => set({ email: e.target.value, user: cfg.user === cfg.email ? e.target.value : cfg.user } as Partial<T>)} />
      <label>Servername:</label>
      <div className="row">
        <input type="text" className="grow" value={cfg.host} onChange={(e) => set({ host: e.target.value } as Partial<T>)} />
        <span>Port</span>
        <NumberField style={{ width: 70 }} value={cfg.port} onChange={(e) => set({ port: Number(e.target.value) } as Partial<T>)} />
      </div>
      <label>Zugriff via:</label>
      <div className="serverAccess">
        <select value={cfg.security} onChange={(e) => {
          const s = SECURITY[kind].find((x) => x.v === e.target.value)!
          set({ security: s.v, port: s.port } as Partial<T>)
        }}>
          {SECURITY[kind].map((s) => <option key={s.v} value={s.v}>{s.label}</option>)}
        </select>
        <label className="check"><input type="checkbox" checked={cfg.acceptAllCerts} onChange={(e) => set({ acceptAllCerts: e.target.checked } as Partial<T>)} />Alle Zertifikate akzeptieren</label>
      </div>
      <label>Benutzername:</label>
      <input type="text" value={cfg.user} onChange={(e) => set({ user: e.target.value } as Partial<T>)} />
      <label>Kennwort:</label>
      <div className="row">
        <input type="password" className="grow" value={cfg.password} onChange={(e) => set({ password: e.target.value } as Partial<T>)} />
        <button className="btn" disabled={busy || !cfg.host} onClick={async () => {
          setBusy(true)
          setTest(null)
          try {
            setTest({ ok: true, msg: await call<string>('sources:test', kind, cfg) })
          } catch (e) {
            setTest({ ok: false, msg: (e as Error).message })
          } finally {
            setBusy(false)
          }
        }}>{busy ? 'Teste…' : 'Test'}</button>
      </div>
      {showToken && kind === 'imap' && (
        <>
          <label>OAuth2-Token (optional):</label>
          <input type="password" placeholder="nur für Microsoft 365 / Exchange Online" value={(cfg as ImapConfig).accessToken ?? ''} onChange={(e) => set({ accessToken: e.target.value || undefined } as unknown as Partial<T>)} />
        </>
      )}
      {note && <div className="full muted small">{note}</div>}
      {test && <div className={`full small ${test.ok ? 'ok' : 'error'}`}>{test.msg}</div>}
    </div>
  )
}

export function emptyImap(email = ''): ImapConfig {
  return { email, host: '', port: 993, security: 'tls', acceptAllCerts: false, user: email, password: '' }
}

export function emptyPop3(email = ''): Pop3Config {
  return { email, host: '', port: 995, security: 'tls', acceptAllCerts: false, user: email, password: '', deleteAfterArchive: false }
}
