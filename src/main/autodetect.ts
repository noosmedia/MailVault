import type { AutodetectResult } from '@shared/types'

type Server = { host: string; port: number; security: 'tls' | 'starttls' | 'none' }

// Server presets for the "Erweitert" menu and for well-known domains.
export const PRESETS: Record<string, { label: string; imap: Server; domains?: string[]; note?: string }> = {
  gmail: { label: 'Gmail', imap: { host: 'imap.gmail.com', port: 993, security: 'tls' }, domains: ['gmail.com', 'googlemail.com'], note: 'Gmail erfordert ein App-Passwort (Google-Konto → Sicherheit → App-Passwörter).' },
  exchange: { label: 'Microsoft Exchange / Microsoft 365', imap: { host: 'outlook.office365.com', port: 993, security: 'tls' }, domains: ['outlook.com', 'hotmail.com', 'hotmail.de', 'live.com', 'live.de', 'msn.com'], note: 'Exchange Online erlaubt IMAP nur mit OAuth2. Tragen Sie ein Zugriffstoken ein, oder nutzen Sie bei einem eigenen Exchange-Server dessen IMAP-Adresse.' },
  mdaemon: { label: 'MDaemon Email Server', imap: { host: '', port: 993, security: 'tls' } },
  kerio: { label: 'Kerio Connect', imap: { host: '', port: 993, security: 'tls' } },
  icewarp: { label: 'IceWarp Mail Server', imap: { host: '', port: 993, security: 'tls' } },
  gmx: { label: 'GMX', imap: { host: 'imap.gmx.net', port: 993, security: 'tls' }, domains: ['gmx.de', 'gmx.net', 'gmx.at', 'gmx.ch'] },
  webde: { label: 'WEB.DE', imap: { host: 'imap.web.de', port: 993, security: 'tls' }, domains: ['web.de'] },
  tonline: { label: 'T-Online', imap: { host: 'secureimap.t-online.de', port: 993, security: 'tls' }, domains: ['t-online.de'] },
  yahoo: { label: 'Yahoo', imap: { host: 'imap.mail.yahoo.com', port: 993, security: 'tls' }, domains: ['yahoo.com', 'yahoo.de'] },
  icloud: { label: 'iCloud', imap: { host: 'imap.mail.me.com', port: 993, security: 'tls' }, domains: ['icloud.com', 'me.com', 'mac.com'] },
  posteo: { label: 'Posteo', imap: { host: 'posteo.de', port: 993, security: 'tls' }, domains: ['posteo.de', 'posteo.net'] },
  mailbox: { label: 'mailbox.org', imap: { host: 'imap.mailbox.org', port: 993, security: 'tls' }, domains: ['mailbox.org'] },
  ionos: { label: 'IONOS', imap: { host: 'imap.ionos.de', port: 993, security: 'tls' }, domains: ['ionos.de'] }
}

function securityOf(socketType: string): Server['security'] {
  const t = socketType.toUpperCase()
  return t === 'SSL' ? 'tls' : t === 'STARTTLS' ? 'starttls' : 'none'
}

// 1. Known providers. 2. Mozilla ISPDB / provider autoconfig. 3. Guess imap.<domain>:993.
export async function autodetect(email: string): Promise<AutodetectResult> {
  const domain = email.split('@')[1]?.trim().toLowerCase()
  if (!domain) throw new Error('Bitte eine gültige E-Mail-Adresse eingeben')
  for (const p of Object.values(PRESETS)) {
    if (p.domains?.includes(domain)) return { imap: { ...p.imap }, source: p.label }
  }
  const urls = [
    `https://autoconfig.${domain}/mail/config-v1.1.xml?emailaddress=${encodeURIComponent(email)}`,
    `https://autoconfig.thunderbird.net/v1.1/${domain}`
  ]
  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) })
      if (!res.ok) continue
      const xml = await res.text()
      const server = (type: string): Server | undefined => {
        const block = new RegExp(`<incomingServer type="${type}">([\\s\\S]*?)</incomingServer>`).exec(xml)?.[1]
        if (!block) return undefined
        const tag = (n: string): string => new RegExp(`<${n}>([^<]*)</${n}>`).exec(block)?.[1]?.trim() ?? ''
        return { host: tag('hostname').replace('%EMAILDOMAIN%', domain), port: Number(tag('port')), security: securityOf(tag('socketType')) }
      }
      const imap = server('imap')
      const pop3 = server('pop3')
      if (imap || pop3) return { imap, pop3, source: url.includes('thunderbird.net') ? 'Mozilla ISPDB' : `autoconfig.${domain}` }
    } catch {
      // try next
    }
  }
  return { imap: { host: `imap.${domain}`, port: 993, security: 'tls' }, source: 'geschätzt' }
}
