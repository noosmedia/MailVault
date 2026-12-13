import { useEffect, useState } from 'react'
import { call } from '../api'
import { alertDialog, confirmDialog, Dialog, guard } from './Dialog'
import { Icon } from './Icon'

export function PasswordDialog({ onClose }: { onClose: () => void }): React.JSX.Element | null {
  const [prot, setProt] = useState<boolean | null>(null)
  const [cur, setCur] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [remove, setRemove] = useState(false)
  useEffect(() => {
    void call<{ protected: boolean }>('app:status').then((s) => setProt(s.protected))
  }, [])
  if (prot === null) return null
  const mismatch = pw2 !== '' && pw !== pw2
  const valid = remove ? !!cur : pw.length >= 4 && pw === pw2 && (!prot || !!cur)

  const submit = (): void => void guard(async () => {
    // changing or removing requires the current password; a change is one step, so the key is
    // never stored without protection in between
    if (remove) await call('password:remove', cur)
    else await call('password:set', pw, prot ? cur : undefined)
    onClose()
    await alertDialog(remove ? 'Der Kennwortschutz wurde entfernt.' : 'Das Kennwort wurde gesetzt. Es wird beim nächsten Start von MailVault abgefragt.\n\nWichtig: Ohne dieses Kennwort lässt sich das Archiv nicht mehr öffnen.')
  })

  return (
    <Dialog title={prot ? 'Kennwortschutz ändern' : 'Kennwortschutz aktivieren'} onClose={onClose} footer={<><span /><div className="row"><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn primary" disabled={!valid} onClick={submit}>OK</button></div></>}>
      <h2><Icon name="lock" size={30} />{prot ? 'Kennwort ändern' : 'Kennwort setzen'}</h2>
      <p>{prot ? 'Das Archiv ist bereits durch ein Kennwort geschützt.' : 'Legen Sie ein Kennwort fest, um Ihr Archiv vor unberechtigtem Zugriff zu schützen.'}</p>
      <p className="muted small">Das Kennwort schützt die E-Mails selbst (Text und Anhänge). Betreff, Absender und Empfänger, Anhangnamen sowie die Wörter im Suchindex bleiben in der Archivdatei lesbar, damit Suche und Sortierung schnell bleiben. Für vollständigen Schutz zusätzlich das Laufwerk oder den USB-Stick verschlüsseln.</p>
      <form className="formGrid" onSubmit={(e) => { e.preventDefault(); if (valid) submit() }}>
        {prot && <><label>Aktuelles Kennwort:</label><input type="password" autoFocus value={cur} onChange={(e) => setCur(e.target.value)} /></>}
        {prot && <><span /><label className="check"><input type="checkbox" checked={remove} onChange={(e) => setRemove(e.target.checked)} />Kennwortschutz entfernen</label></>}
        {!remove && <>
          <label>Neues Kennwort:</label><input type="password" autoFocus={!prot} value={pw} onChange={(e) => setPw(e.target.value)} />
          <label>Kennwort wiederholen:</label><input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
        </>}
        {mismatch && <div className="full error small">Die Kennwörter stimmen nicht überein.</div>}
        {!remove && pw && pw.length < 4 && <div className="full error small">Mindestens 4 Zeichen.</div>}
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}

export function BackupDialog({ onClose, onRestored }: { onClose: () => void; onRestored: (locked: boolean) => void }): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  return (
    <Dialog title="Datensicherung" onClose={() => !busy && onClose()} footer={<><span /><button className="btn" disabled={busy} onClick={onClose}>Schließen</button></>}>
      <h2><Icon name="drive" size={30} />Datensicherung auf HDD/USB</h2>
      <p>Die Sicherung enthält das vollständige Archiv (Datenbank und Schlüsseldatei) im Unterordner <b>MailVaultData</b> des gewählten Ziels. Ein kennwortgeschütztes Archiv bleibt in der Sicherung geschützt.</p>
      <div className="row" style={{ marginBottom: 18 }}>
        <button className="btn primary" disabled={busy} onClick={() => void guard(async () => {
          const target = await call<string | null>('dialog:openDir', 'Zielordner für die Datensicherung wählen')
          if (!target) return
          setBusy(true)
          try {
            const dest = await call<string>('backup:run', target)
            await alertDialog(`Die Datensicherung wurde erstellt:\n${dest}`)
          } finally {
            setBusy(false)
          }
        })}>{busy ? 'Sichere…' : 'Datensicherung erstellen…'}</button>
      </div>
      <div className="section" style={{ fontSize: 14 }}>Wiederherstellung</div>
      <p className="small">Ersetzt das aktuelle Archiv vollständig durch eine frühere Sicherung.</p>
      <button className="btn danger" disabled={busy} onClick={() => void guard(async () => {
        const src = await call<string | null>('dialog:openDir', 'Ordner der Datensicherung wählen')
        if (!src) return
        if (!(await confirmDialog('Das aktuelle Archiv wird durch die Sicherung ersetzt. Alle seitdem archivierten E-Mails gehen verloren. Fortfahren?', 'Wiederherstellen', 'Wiederherstellen'))) return
        const r = await call<{ locked: boolean }>('backup:restore', src)
        onClose()
        onRestored(r.locked)
      })}>Aus Sicherung wiederherstellen…</button>
    </Dialog>
  )
}
