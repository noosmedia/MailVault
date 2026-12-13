import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MessageDetail, MessageSummary, Profile, SortField } from '@shared/types'
import { call, displayNames, fmtBytes, fmtDate, fmtNum } from '../api'
import { buildHighlighter, highlightHtml, splitMatches } from '../highlight'
import { useApp } from '../state'
import { Highlight } from './Highlight'
import { showMenu } from './ContextMenu'
import { alertDialog, confirmDialog, Dialog, guard } from './Dialog'
import { pickFolder } from './FolderPicker'
import { Icon } from './Icon'

export type Loader = (offset: number, limit: number, sort: SortField, desc: boolean) => Promise<{ total: number; items: MessageSummary[] }>

const PAGE = 200
const SORT_LABEL: Record<SortField, string> = { date: 'Datum', from: 'Von/An', subject: 'Betreff' }

export function MessageBrowser({ loader, reloadKey, onCount, highlight }: { loader: Loader; reloadKey: string; onCount?: (n: number) => void; highlight?: string }): React.JSX.Element {
  const { tick, refresh, tree } = useApp()
  const re = useMemo(() => buildHighlighter(highlight), [highlight])
  const [sort, setSort] = useState<SortField>('date')
  const [desc, setDesc] = useState(true)
  const [items, setItems] = useState<MessageSummary[]>([])
  const [total, setTotal] = useState(0)
  const [sel, setSel] = useState<number[]>([])
  const [anchor, setAnchor] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const listRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async (offset: number) => {
    setLoading(true)
    try {
      const r = await loader(offset, PAGE, sort, desc)
      setTotal(r.total)
      onCount?.(r.total)
      setItems((old) => (offset === 0 ? r.items : [...old, ...r.items]))
      setError('')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [loader, sort, desc, onCount])

  useEffect(() => {
    void load(0)
    listRef.current?.scrollTo(0, 0)
  }, [reloadKey, sort, desc, tick]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setSel([])
  }, [reloadKey])

  const onScroll = (): void => {
    const el = listRef.current
    if (el && !loading && items.length < total && el.scrollTop + el.clientHeight > el.scrollHeight - 300) void load(items.length)
  }

  const click = (e: React.MouseEvent, id: number, index: number): void => {
    if (e.ctrlKey || e.metaKey) {
      setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
      setAnchor(index)
    } else if (e.shiftKey && anchor !== null) {
      const [a, b] = [Math.min(anchor, index), Math.max(anchor, index)]
      setSel(items.slice(a, b + 1).map((m) => m.id))
    } else {
      setSel([id])
      setAnchor(index)
    }
  }

  const removeSelected = async (ids: number[]): Promise<void> => {
    await guard(async () => {
      if (!(await confirmDialog(`${ids.length === 1 ? 'Die ausgewählte E-Mail' : `${ids.length} E-Mails`} endgültig aus dem Archiv löschen?`, 'Löschen', 'Löschen'))) return
      await call('messages:delete', ids)
      setSel([])
      refresh()
    })
  }

  const moveSelected = async (ids: number[]): Promise<void> => {
    await guard(async () => {
      const target = await pickFolder('E-Mails verschieben nach', tree!)
      if (target !== null) {
        await call('messages:move', ids, target)
        setSel([])
        refresh()
      }
    })
  }

  const onKey = (e: React.KeyboardEvent): void => {
    if (e.key === 'Delete' && sel.length) void removeSelected(sel)
    if (e.key === 'F5') refresh()
    if (e.key === 'a' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); setSel(items.map((m) => m.id)) }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const i = items.findIndex((m) => m.id === sel[sel.length - 1])
      const n = Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))
      if (items[n]) { setSel([items[n].id]); setAnchor(n); listRef.current?.children[n]?.scrollIntoView({ block: 'nearest' }) }
    }
  }

  const current = sel.length === 1 ? sel[0] : null

  return (
    <div className="browser">
      <div className="msgList">
        <div className="msgListHead">
          <button onClick={(e) => showMenu(e, (['date', 'from', 'subject'] as SortField[]).map((f) => ({ label: `${sort === f ? '✓ ' : '   '}${SORT_LABEL[f]}`, onClick: () => setSort(f) })))}>
            Angeordnet nach: {SORT_LABEL[sort]}
          </button>
          <button onClick={() => setDesc(!desc)}>{sort === 'date' ? (desc ? 'Neu nach alt' : 'Alt nach neu') : desc ? 'Z bis A' : 'A bis Z'}</button>
        </div>
        <div className="msgItems" ref={listRef} onScroll={onScroll} tabIndex={0} onKeyDown={onKey}>
          {error && <div className="empty error">{error}</div>}
          {!error && !items.length && !loading && <div className="empty">Keine E-Mails vorhanden.</div>}
          {items.map((m, i) => (
            <div key={m.id} className={`msgItem${sel.includes(m.id) ? ' sel' : ''}`} onClick={(e) => click(e, m.id, i)}
              draggable onDragStart={(e) => {
                const ids = sel.includes(m.id) ? sel : [m.id]
                e.dataTransfer.setData('application/x-mailvault-ids', JSON.stringify(ids))
                e.dataTransfer.effectAllowed = 'move'
              }}
              onDoubleClick={() => void guard(() => call('messages:openDefault', m.id))}
              onContextMenu={(e) => {
                const ids = sel.includes(m.id) ? sel : [m.id]
                if (!sel.includes(m.id)) setSel([m.id])
                showMenu(e, [
                  { label: 'Im Standardprogramm öffnen', disabled: ids.length !== 1, onClick: () => void guard(() => call('messages:openDefault', m.id)) },
                  { label: 'Speichern unter…', disabled: ids.length !== 1, onClick: () => void guard(() => call('messages:saveAs', m.id)) },
                  { sep: true },
                  { label: 'Verschieben nach…', onClick: () => void moveSelected(ids) },
                  { label: 'Löschen', key: 'Entf', danger: true, onClick: () => void removeSelected(ids) }
                ])
              }}>
              <span className="ic"><Icon name={m.hasAttachments ? 'clip' : 'mail'} size={14} /></span>
              <div className="l1"><span data-tip={m.from}><Highlight text={displayNames(m.from) || '(kein Absender)'} re={re} /></span><span>{fmtDate(m.date)}</span></div>
              <div className="l2">{m.priority < 3 && <b className="error">! </b>}<Highlight text={m.subject || '(kein Betreff)'} re={re} /></div>
            </div>
          ))}
          {loading && <div className="empty">Lade…</div>}
        </div>
        <div className="muted small" style={{ padding: '3px 8px', borderTop: '1px solid var(--border-soft)' }}>
          {fmtNum(total)} E-Mail-Nachrichten{sel.length > 1 ? ` · ${sel.length} ausgewählt` : ''}
        </div>
      </div>
      {current ? (
        <MessageView id={current} re={re} onDelete={() => void removeSelected([current])} />
      ) : (
        <div className="viewer"><div className="empty">{sel.length > 1 ? `${sel.length} E-Mails ausgewählt` : 'Wählen Sie eine E-Mail aus.'}</div></div>
      )}
    </div>
  )
}

function frameDoc(html: string, allowRemote: boolean): string {
  const remote = allowRemote ? ' https: http:' : ''
  const csp = `default-src 'none'; img-src data:${remote}; style-src 'unsafe-inline'${remote}; font-src data:${remote}`
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank">
<style>body{font-family:Segoe UI,Arial,sans-serif;font-size:14px;margin:12px 14px;word-wrap:break-word}img{max-width:100%;height:auto}
mark.mv-hl{background:#ffe066 !important;color:#1d232b !important;border-radius:2px;padding:0 1px}</style></head><body>${html}</body></html>`
}

function MessageView({ id, re, onDelete }: { id: number; re: RegExp | null; onDelete: () => void }): React.JSX.Element {
  const [d, setD] = useState<MessageDetail | null>(null)
  const [err, setErr] = useState('')
  const [remote, setRemote] = useState(false)
  const [mode, setMode] = useState<'body' | 'headers' | 'source'>('body')
  const [source, setSource] = useState('')
  const [find, setFind] = useState<string | null>(null)
  const [imapPick, setImapPick] = useState<Profile[] | null>(null)

  useEffect(() => {
    let live = true
    setD(null)
    setErr('')
    setRemote(false)
    setMode('body')
    call<MessageDetail>('messages:get', id).then((r) => live && setD(r), (e: Error) => live && setErr(e.message))
    return () => {
      live = false
    }
  }, [id])

  useEffect(() => {
    if (mode === 'source' && !source) void call<string>('messages:source', id).then(setSource)
  }, [mode, id, source])
  useEffect(() => setSource(''), [id])
  const marked = useMemo(() => (d?.html ? highlightHtml(d.html, re) : null), [d, re])
  const textHits = useMemo(() => (re && d && !d.html ? splitMatches(d.text, re).filter((p) => p.hit).length : 0), [d, re])

  if (err) return <div className="viewer"><div className="empty error">{err}</div></div>
  if (!d) return <div className="viewer"><div className="empty">Lade…</div></div>

  const files = d.attachments.filter((a) => !a.inline)
  const sendToImap = async (): Promise<void> => {
    const all = [...(await call<Profile[]>('profiles:list', 'archive')), ...(await call<Profile[]>('profiles:list', 'export'))].filter((p) => (p.config as { imap?: unknown }).imap)
    if (!all.length) return alertDialog('Es gibt noch kein Profil mit IMAP-Postfach. Legen Sie unter „E-Mails archivieren" oder „E-Mails exportieren" ein IMAP-Profil an.')
    setImapPick(all)
  }

  return (
    <div className="viewer">
      <div className="toolbar">
        <button onClick={() => void guard(() => call('messages:saveAs', id))}><Icon name="save" />Speichern unter…</button>
        <button onClick={() => void guard(() => call('messages:print', id))}><Icon name="print" />Drucken</button>
        <button className={find !== null ? 'on' : ''} onClick={() => { if (find !== null) void call('find:stop'); setFind(find === null ? '' : null) }}><Icon name="search" />Suchen in E-Mail</button>
        <span className="sep" />
        <button className={mode === 'headers' ? 'on' : ''} onClick={() => setMode(mode === 'headers' ? 'body' : 'headers')}><Icon name="headers" />Kopfzeilen</button>
        <button className={mode === 'source' ? 'on' : ''} onClick={() => setMode(mode === 'source' ? 'body' : 'source')}><Icon name="code" />Quelltext</button>
        <button onClick={onDelete}><Icon name="trash" />Löschen</button>
        <span className="sep" />
        <button onClick={(e) => showMenu(e, [
          { label: 'Standardanwendung', onClick: () => void guard(() => call('messages:openDefault', id)) },
          { label: 'An IMAP-Postfach senden…', onClick: () => void guard(sendToImap) }
        ])}><Icon name="open" />E-Mail-Programm ▾</button>
      </div>
      {find !== null && (
        <form className="toolbar" onSubmit={(e) => { e.preventDefault(); void call('find:start', find) }}>
          <input type="text" autoFocus placeholder="Suchbegriff, Enter für weiter" value={find} onChange={(e) => { setFind(e.target.value); void call('find:start', e.target.value) }} style={{ width: 260 }} />
          <button type="submit">Weiter</button>
          <button type="button" onClick={() => { void call('find:stop'); setFind(null) }}>Schließen</button>
        </form>
      )}
      <div className="msgHead">
        <h2><Highlight text={d.subject || '(kein Betreff)'} re={re} /></h2>
        <div><Highlight text={d.from} re={re} /></div>
        <div className="meta">
          <span>Archiviert:</span><span>{fmtDate(d.archivedAt)}</span>
          <span>Gesendet:</span><span>{fmtDate(d.date)}</span>
          <span>An:</span><span><Highlight text={d.to} re={re} /></span>
          {d.cc && <><span>Cc:</span><span><Highlight text={d.cc} re={re} /></span></>}
          {d.bcc && <><span>Bcc:</span><span><Highlight text={d.bcc} re={re} /></span></>}
          <span>Ordner:</span><span>{d.folderPath}</span>
          {d.origins?.[0] && <><span>Herkunft:</span><span data-tip={d.origins[0].present ? 'Liegt noch auf dem Mailserver' : 'Liegt nicht mehr an diesem Ort auf dem Mailserver'}>{d.origins[0].mailbox} · {d.origins[0].account}{d.origins[0].present ? '' : ' (nicht mehr auf dem Server)'}</span></>}
          <span>Größe:</span><span>{fmtBytes(d.size)}{d.signed ? ' · digital signiert' : ''}</span>
          {re && <><span>Treffer:</span><span>{(marked?.hits ?? textHits) > 0 ? <mark className="hl">{marked?.hits ?? textHits} im Text markiert</mark> : 'nicht im Text (z. B. im Anhang)'}</span></>}
        </div>
      </div>
      {files.length > 0 && (
        <div className="attach">
          {files.map((a) => (
            <span key={a.index} className="chip" data-tip={`${a.contentType}, ${fmtBytes(a.size)}`}
              onClick={(e) => showMenu(e, [
                { label: 'Öffnen', onClick: () => void guard(() => call('messages:openAttachment', id, a.index)) },
                { label: 'Speichern unter…', onClick: () => void guard(() => call('messages:saveAttachment', id, a.index)) }
              ])}>
              📎 <Highlight text={a.filename} re={re} /> <span className="muted">({fmtBytes(a.size)})</span>
            </span>
          ))}
        </div>
      )}
      {mode === 'body' && d.html && d.hasRemoteContent && !remote && (
        <div className="notice" onClick={() => setRemote(true)}>
          Klicken Sie hier, um externe Bilder zu laden. Zum Schutz Ihrer Privatsphäre wurde das automatische Laden blockiert.
        </div>
      )}
      <div className="msgBody">
        {mode === 'headers' && <pre>{d.headers}</pre>}
        {mode === 'source' && <pre>{source || 'Lade…'}</pre>}
        {mode === 'body' && (marked
          ? <iframe key={`${id}-${remote}`} sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={frameDoc(marked.html, remote)} title="E-Mail" />
          : <pre style={{ fontFamily: 'inherit', fontSize: 14 }}><Highlight text={d.text} re={re} /></pre>)}
      </div>
      {imapPick && (
        <Dialog title="An IMAP-Postfach senden" onClose={() => setImapPick(null)}>
          <p>Die E-Mail wird in den Posteingang des gewählten Postfachs kopiert:</p>
          <div className="col">
            {imapPick.map((p) => (
              <button key={p.id} className="btn" onClick={() => { setImapPick(null); void guard(async () => { await call('messages:sendToImap', [id], p.id); await alertDialog('Die E-Mail wurde übertragen.') }) }}>
                {p.name}
              </button>
            ))}
          </div>
        </Dialog>
      )}
    </div>
  )
}
