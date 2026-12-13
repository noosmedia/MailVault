import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { KeyStore } from '../src/main/crypto'
import { Archive } from '../src/main/archive'
import { ftsExpression, ROOT_FOLDER } from '../src/main/store'
import { prepareMessage, hashRaw } from '../src/main/parse'
import { readMbox, stripMozillaHeaders, escapeForMbox, mboxSeparator } from '../src/main/sources/mbox'
import { JobRunner } from '../src/main/jobs'
import { verifyIntegrity, compact, rebuildIndex } from '../src/main/maintenance'
import { listMozFolders } from '../src/main/sources/mozilla'
import { sanitizeHtml, messageDetail } from '../src/main/viewer'
import { readPop3 } from '../src/main/sources/pop3'
import { ProfileQueue } from '../src/main/queue'
import { nextRunAfter, describeSchedule } from '../src/shared/schedule'
import { buildHighlighter, splitMatches } from '../src/renderer/src/highlight'
import { DEFAULT_UI, UiStore, zoomFactor } from '../src/main/ui'
import { isRiskyAttachment, removeStaleTempFiles, removeTempFiles, writeTempFile } from '../src/main/safety'
import { installSendmaPlugin, refreshSendmaPlugin, sendmaStatus, uninstallSendmaPlugin } from '../src/main/sendmaPlugin'
import * as sendmaPluginServer from '../src/sendma-plugin/server'
import { accountFolder, accountKey, Vault, VaultError } from '../src/sendma-plugin/vault'
import { DatabaseSync } from 'node:sqlite'
import { createDecipheriv } from 'node:crypto'
import { copyFileSync, renameSync, statSync } from 'node:fs'
import { createServer } from 'node:net'
import type { ArchiveProfileConfig, Profile, SearchQuery } from '../src/shared/types'

const tmp = (): string => mkdtempSync(join(tmpdir(), 'mv-test-'))

function mail(n: number, extra: { subject?: string; from?: string; body?: string; date?: string; attach?: { name: string; text: string } } = {}): Buffer {
  const boundary = 'b0und'
  const head = [
    `From: ${extra.from ?? `Sender ${n} <s${n}@example.org>`}`,
    `To: Empfänger <me@example.org>`,
    `Subject: ${extra.subject ?? `Testnachricht ${n}`}`,
    `Date: ${extra.date ?? 'Tue, 03 Mar 2020 10:00:00 +0100'}`,
    `Message-ID: <m${n}@example.org>`,
    'MIME-Version: 1.0'
  ]
  if (!extra.attach) return Buffer.from([...head, 'Content-Type: text/plain; charset=utf-8', '', extra.body ?? `Inhalt ${n}`, ''].join('\r\n'))
  return Buffer.from([
    ...head, `Content-Type: multipart/mixed; boundary="${boundary}"`, '',
    `--${boundary}`, 'Content-Type: text/plain; charset=utf-8', '', extra.body ?? `Inhalt ${n}`,
    `--${boundary}`, `Content-Type: text/plain; name="${extra.attach.name}"`, `Content-Disposition: attachment; filename="${extra.attach.name}"`, '', extra.attach.text,
    `--${boundary}--`, ''
  ].join('\r\n'))
}

const q = (text: string, patch: Partial<SearchQuery> = {}): SearchQuery => ({
  text, inSubject: true, inAddresses: true, inBody: true, inAttachmentNames: true, inAttachmentContents: true, folderId: null, includeSubfolders: true,
  from: '', to: '', date: { kind: 'none' }, archivedDate: { kind: 'none' }, withAttachments: true, withoutAttachments: true, size: { kind: 'none' }, priority: 'all', ...patch
})

test('KeyStore: seal/open, Kennwort setzen, entsperren, entfernen', () => {
  const dir = tmp()
  const ks = new KeyStore(join(dir, 'k'))
  const sealed = ks.seal(Buffer.from('geheim'))
  assert.notEqual(sealed.toString(), 'geheim')
  assert.equal(ks.open(sealed).toString(), 'geheim')
  ks.setPassword('passwort1')
  const locked = new KeyStore(join(dir, 'k'))
  assert.equal(locked.isUnlocked, false)
  assert.throws(() => locked.open(sealed))
  assert.equal(locked.unlock('falsch'), false)
  assert.equal(locked.verifyPassword('passwort1'), true)
  assert.equal(locked.unlock('passwort1'), true)
  assert.equal(locked.open(sealed).toString(), 'geheim')
  locked.removePassword()
  assert.equal(new KeyStore(join(dir, 'k')).isUnlocked, true)
})

test('FTS-Ausdruck: Wildcards, Phrasen, Spalten, Operatoren bleiben wörtlich', () => {
  const base = q('')
  assert.equal(ftsExpression({ ...base, text: 'auto* "neue adresse" OR' }), '{subject addrs body attnames atttext} : ("auto"* AND "neue adresse" AND "OR")')
  assert.equal(ftsExpression({ ...base, text: 'x', inBody: false, inAddresses: false, inAttachmentNames: false, inAttachmentContents: false }), '{subject} : ("x")')
  assert.equal(ftsExpression({ ...base, text: '   ' }), null)
})

test('Store: Archivieren, Duplikate, Liste, Suche mit Umlauten und Anhanginhalt', async () => {
  const a = new Archive(tmp())
  const s = a.store
  a.store.setMeta('attachmentIndex', JSON.stringify({ text: true, pdf: false, office97: false, officeXml: false, openDocument: false, other: '' }))
  const exts = new Set(['txt', 'csv'])
  const f = s.ensureFolderPath(ROOT_FOLDER, ['IMAP me', 'INBOX'])
  assert.equal(s.addMessage(await prepareMessage(mail(1, { subject: 'Überweisung März' }), f, exts)), true)
  assert.equal(s.addMessage(await prepareMessage(mail(1, { subject: 'Überweisung März' }), f, exts)), false, 'Duplikat wird erkannt')
  assert.equal(s.addMessage(await prepareMessage(mail(2, { attach: { name: 'rechnung.txt', text: 'Kundennummer 4711 Zahlungsziel' } }), f, exts)), true)
  assert.equal(s.addMessage(await prepareMessage(mail(3, { from: 'Anna <anna@firma.de>' }), f, exts)), true)
  assert.equal(s.list({ folderId: f, sort: 'date', desc: true, offset: 0, limit: 10 }).total, 3)
  assert.equal(s.search(q('uberweisung'), 'date', true, 10, 0).total, 1, 'Akzente/Umlaute werden ignoriert')
  assert.equal(s.search(q('Überw*'), 'date', true, 10, 0).total, 1, 'Präfixsuche')
  assert.equal(s.search(q('Zahlungsziel'), 'date', true, 10, 0).total, 1, 'Anhanginhalt')
  assert.equal(s.search(q('Zahlungsziel', { inAttachmentContents: false }), 'date', true, 10, 0).total, 0)
  assert.equal(s.search(q('rechnung.txt'), 'date', true, 10, 0).total, 1, 'Anhangname')
  assert.equal(s.search(q('', { from: 'anna@' }), 'date', true, 10, 0).total, 1, 'Von-Filter')
  assert.equal(s.search(q('', { withoutAttachments: false }), 'date', true, 10, 0).total, 1, 'nur mit Anhängen')
  const tree = s.folderTree()
  assert.equal(tree.children[0].name, 'IMAP me')
  assert.equal(tree.children[0].children[0].count, 3)

  // view, move, delete
  const id = s.search(q('Zahlungsziel'), 'date', true, 10, 0).items[0].id
  const d = await messageDetail(s, id)
  assert.equal(d.attachments.length, 1)
  assert.equal(d.folderPath, 'IMAP me/INBOX')
  const other = s.childFolder(ROOT_FOLDER, 'Ablage')
  s.moveMessages([id], other)
  assert.equal(s.list({ folderId: other, sort: 'date', desc: true, offset: 0, limit: 10 }).total, 1)
  s.deleteFolder(other)
  assert.equal(s.search(q('Zahlungsziel'), 'date', true, 10, 0).total, 0, 'FTS-Eintrag mitgelöscht')
  assert.equal(s.orphanBlobCount(), 1)
  a.close()
})

test('Profile werden verschlüsselt gespeichert', () => {
  const dir = tmp()
  const a = new Archive(dir)
  a.store.saveProfile({ kind: 'archive', name: 'p', config: { type: 'imap', imap: { password: 'SuperGeheim123' } } as unknown as ArchiveProfileConfig })
  a.store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  assert.equal(readFileSync(join(dir, 'archive.db')).includes('SuperGeheim123'), false)
  assert.equal((a.store.profiles('archive')[0].config as ArchiveProfileConfig).imap?.password, 'SuperGeheim123')
  a.close()
})

test('mbox: lesen, From-Escaping, Mozilla-Header entfernen', async () => {
  const dir = tmp()
  const m1 = Buffer.from('X-Mozilla-Status: 0001\r\nX-Mozilla-Status2: 00000000\r\nSubject: a\r\n\r\nFrom here we go\r\n')
  const file = join(dir, 'INBOX')
  writeFileSync(file, Buffer.concat([
    Buffer.from(mboxSeparator(Date.UTC(2020, 0, 1)) + '\n'), escapeForMbox(m1), Buffer.from('\n'),
    Buffer.from('From - Wed Jan 01 00:00:00 2020\n'), Buffer.from('X-Mozilla-Status: 0009\nSubject: deleted\n\nbody\n')
  ]))
  const all = []
  for await (const e of readMbox(file)) all.push(e.raw)
  assert.equal(all.length, 2)
  assert.ok(all[0].toString().includes('\r\nFrom here we go'), 'Escaping rückgängig gemacht')
  const s1 = stripMozillaHeaders(all[0])
  assert.equal(s1.status, 1)
  assert.equal(s1.raw.toString().startsWith('Subject: a'), true)
  assert.equal(stripMozillaHeaders(all[1]).status & 8, 8)
})

test('Job: Thunderbird-Profil archivieren, erneut ohne Duplikate, Export als EML und MBOX', async () => {
  // fake Thunderbird profile
  const prof = tmp()
  writeFileSync(join(prof, 'prefs.js'), 'user_pref("mail.server.server1.directory-rel", "[ProfD]ImapMail/imap.example.org");\nuser_pref("mail.server.server1.name", "me@example.org");\n')
  const acc = join(prof, 'ImapMail', 'imap.example.org')
  mkdirSync(join(acc, 'INBOX.sbd'), { recursive: true })
  const box = (msgs: Buffer[]): Buffer => Buffer.concat(msgs.flatMap((m, i) => [Buffer.from(`From - Thu Jan 0${i + 1} 00:00:00 2020\n`), escapeForMbox(m), Buffer.from('\n')]))
  writeFileSync(join(acc, 'INBOX'), box([mail(1), mail(2), Buffer.concat([Buffer.from('X-Mozilla-Status: 0008\r\n'), mail(3)])]))
  writeFileSync(join(acc, 'INBOX.msf'), '')
  writeFileSync(join(acc, 'INBOX.sbd', 'Projekte'), box([mail(4)]))
  writeFileSync(join(acc, 'Trash'), box([mail(5)]))
  writeFileSync(join(acc, 'Trash.msf'), '')

  const folders = await listMozFolders(prof)
  assert.deepEqual(folders.map((f) => f.path).sort(), ['me@example.org/INBOX', 'me@example.org/INBOX/Projekte', 'me@example.org/Trash'])
  assert.equal(folders.find((f) => f.name === 'Trash')?.special, true)

  const archive = new Archive(tmp())
  const jobs = new JobRunner(archive, () => undefined)
  const cfg: ArchiveProfileConfig = {
    type: 'thunderbird', path: prof, folders: { mode: 'all', excludeSpecial: true, selected: [] },
    filter: { includeUnread: true, olderThan: { kind: 'none' } }, targetFolderName: 'Thunderbird'
  }
  const id = archive.store.saveProfile({ kind: 'archive', name: 'TB', config: cfg })
  const p = archive.store.profile(id) as Profile
  assert.equal(await jobs.runArchiveProfile(p), 'success')
  assert.equal(archive.store.stats().messages, 3, 'gelöschte (expunged) und Papierkorb-Nachrichten fehlen')
  assert.equal(await jobs.runArchiveProfile(p), 'success')
  assert.equal(archive.store.stats().messages, 3, 'zweiter Lauf erzeugt keine Duplikate')
  const tree = archive.store.folderTree()
  assert.equal(tree.children[0].name, 'Thunderbird me@example.org')
  assert.equal(archive.store.results({ from: 0, to: Date.now() + 1, profileId: id, status: 'all' }).length, 2)

  const out = tmp()
  await jobs.run('Export', 'export', null, (s, l, pr, c) => jobs.exportMessages({ type: 'directory', format: 'eml', path: join(out, 'eml'), sourceFolderIds: [] }, s, l, pr, c))
  const inbox = join(out, 'eml', 'Thunderbird me@example.org', 'INBOX')
  assert.equal(readdirSync(inbox).filter((f) => f.endsWith('.eml')).length, 2)
  assert.equal(readdirSync(join(inbox, 'Projekte')).length, 1)
  const exported = readFileSync(join(inbox, readdirSync(inbox).find((f) => f.endsWith('.eml'))!))
  assert.ok(exported.toString().includes('Message-ID: <m'))

  await jobs.run('Export', 'export', null, (s, l, pr, c) => jobs.exportMessages({ type: 'mbox', path: join(out, 'mbox'), sourceFolderIds: [] }, s, l, pr, c))
  const mboxFile = join(out, 'mbox', 'Thunderbird me@example.org', 'INBOX.mbox')
  assert.ok(existsSync(mboxFile))
  let n = 0
  for await (const e of readMbox(mboxFile)) { n++; assert.ok(hashRaw(e.raw)) }
  assert.equal(n, 2)

  // re-import exported EML directory into a second archive
  const second = new Archive(tmp())
  const j2 = new JobRunner(second, () => undefined)
  const emlId = second.store.saveProfile({ kind: 'archive', name: 'EML', config: { ...cfg, type: 'eml', path: join(out, 'eml'), includeSubdirs: true, readExportHeaders: true, targetFolderName: 'Import' } })
  assert.equal(await j2.runArchiveProfile(second.store.profile(emlId)!), 'success')
  assert.equal(second.store.stats().messages, 3)

  // maintenance
  assert.equal(await jobs.run('Prüfen', 'maintenance', null, (s, l, pr) => verifyIntegrity(archive, s, l, pr)), 'success')
  await jobs.run('Index', 'maintenance', null, (s, l, pr) => rebuildIndex(archive, s, l, pr))
  assert.equal(archive.store.search(q('Testnachricht'), 'date', true, 10, 0).total, 3)
  await jobs.run('Kompakt', 'maintenance', null, (_s, l, pr) => compact(archive, l, pr))

  // backup + restore
  const bk = tmp()
  archive.backupTo(bk)
  archive.store.deleteMessages(archive.store.allMessageIds())
  assert.equal(archive.store.stats().messages, 0)
  archive.restoreFrom(bk)
  assert.equal(archive.store.stats().messages, 3)
  archive.close()
  second.close()
})

test('POP3: Anmeldung, UIDL, RETR mit Dot-Stuffing, inkrementell', async () => {
  const msgs = [mail(1), Buffer.from('Subject: dots\r\n\r\n.leading dot\r\nend\r\n')]
  const server = createServer((sock) => {
    sock.write('+OK ready\r\n')
    let buf = ''
    sock.on('data', (d) => {
      buf += d.toString()
      let i
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i)
        buf = buf.slice(i + 2)
        const [cmd, arg] = line.split(' ')
        if (cmd === 'USER' || cmd === 'PASS' || cmd === 'DELE') sock.write('+OK\r\n')
        else if (cmd === 'UIDL') sock.write(`+OK\r\n${msgs.map((_, n) => `${n + 1} uid${n + 1}`).join('\r\n')}\r\n.\r\n`)
        else if (cmd === 'RETR') sock.write(`+OK\r\n${msgs[Number(arg) - 1].toString().replace(/^\./gm, '..')}.\r\n`)
        else if (cmd === 'QUIT') { sock.write('+OK bye\r\n'); sock.end() }
        else sock.write('-ERR\r\n')
      }
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as { port: number }).port
  const state = new Map<string, string>()
  const ctx = {
    signal: new AbortController().signal, log: () => undefined, progress: () => undefined,
    getState: (k: string) => state.get(k) ?? null, setState: (k: string, v: string) => void state.set(k, v), wantsFolder: () => true, accepts: () => true
  }
  const cfg = { email: 'a@b', host: '127.0.0.1', port, security: 'none' as const, acceptAllCerts: false, user: 'a', password: 'p', deleteAfterArchive: false }
  const got: Buffer[] = []
  for await (const m of readPop3(cfg, ctx)) got.push(m.raw)
  assert.equal(got.length, 2)
  assert.equal(got[1].toString(), 'Subject: dots\r\n\r\n.leading dot\r\nend\r\n')
  assert.equal(hashRaw(got[0]), hashRaw(msgs[0]))
  const again: Buffer[] = []
  for await (const m of readPop3(cfg, ctx)) again.push(m.raw)
  assert.equal(again.length, 0, 'bereits geladene UIDLs werden übersprungen')
  server.close()
})

test('Zeitplan: nächste Ausführung für Intervall und feste Uhrzeiten', () => {
  const mon = new Date(2026, 9, 26, 10, 0).getTime() // Montag 10:00
  assert.equal(nextRunAfter({ enabled: true, kind: 'interval', minutes: 30 }, mon), mon + 30 * 60000)
  const daily = { enabled: true, kind: 'daily' as const, times: ['18:30', '07:00'], days: [1, 3] }
  assert.equal(nextRunAfter(daily, mon), new Date(2026, 9, 26, 18, 30).getTime(), 'heute 18:30')
  assert.equal(nextRunAfter(daily, new Date(2026, 9, 26, 18, 30).getTime()), new Date(2026, 9, 28, 7, 0).getTime(), 'Mittwoch 07:00')
  assert.equal(nextRunAfter({ ...daily, days: [] }, mon), null)
  assert.equal(nextRunAfter({ ...daily, enabled: false }, mon), null)
  assert.equal(describeSchedule({ enabled: true, kind: 'interval', minutes: 120 }), 'Alle 2 Stunden')
  assert.equal(describeSchedule({ enabled: true, kind: 'daily', times: ['08:00'], days: [0, 1] }), 'Mo, So um 08:00 Uhr')
})

test('Warteschlange: alle Postfächer nacheinander, fällige Zeitpläne, keine Doppelten', async () => {
  const src = tmp()
  mkdirSync(join(src, 'a'))
  mkdirSync(join(src, 'b'))
  writeFileSync(join(src, 'a', '1.eml'), mail(1))
  writeFileSync(join(src, 'b', '2.eml'), mail(2))
  const archive = new Archive(tmp())
  const jobs = new JobRunner(archive, (p) => { if (!p.running) setTimeout(() => void queue.pump(), 0) })
  const queue = new ProfileQueue(archive, jobs, () => undefined)
  const base: ArchiveProfileConfig = { type: 'wlm', includeSubdirs: true, readExportHeaders: true, folders: { mode: 'all', excludeSpecial: true, selected: [] }, filter: { includeUnread: true, olderThan: { kind: 'none' } }, targetFolderName: '' }
  const a = archive.store.saveProfile({ kind: 'archive', name: 'A', config: { ...base, path: join(src, 'a'), targetFolderName: 'A' } })
  const b = archive.store.saveProfile({ kind: 'archive', name: 'B', config: { ...base, path: join(src, 'b'), targetFolderName: 'B' } })
  archive.store.saveProfile({ kind: 'archive', name: 'PST-Import', config: { ...base, type: 'pst', path: 'x.pst' } })
  assert.deepEqual(queue.refreshableIds().sort(), [a, b].sort(), 'einmalige Datei-Importe gehören nicht dazu')
  assert.equal(queue.add([a, b, a]), 2)
  const waitIdle = async (): Promise<void> => { while (jobs.busy || queue.names.length) await new Promise((r) => setTimeout(r, 20)) }
  await waitIdle()
  assert.equal(archive.store.stats().messages, 2)
  assert.ok(archive.store.profile(a)!.lastRun && archive.store.profile(b)!.lastRun)

  archive.store.setSchedule(a, { enabled: true, kind: 'interval', minutes: 60 }, Date.now() - 1000)
  queue.tick()
  await waitIdle()
  assert.equal(archive.store.results({ from: 0, to: Date.now() + 1, profileId: a, status: 'all' }).length, 2, 'fälliger Zeitplan ausgeführt')
  assert.ok(archive.store.profile(a)!.nextRun! > Date.now() + 59 * 60000, 'nächster Termin neu berechnet')
  queue.tick()
  assert.equal(queue.names.length, 0, 'nicht fällig → nichts eingereiht')

  // shared schedule for all mailboxes
  queue.setAllSchedule({ enabled: true, kind: 'interval', minutes: 30 }, Date.now() - 31 * 60000)
  queue.tick()
  await waitIdle()
  assert.equal(archive.store.results({ from: 0, to: Date.now() + 1, profileId: b, status: 'all' }).length, 2, 'Zeitplan „alle" startet alle Postfächer')
  assert.ok(queue.allSchedule().nextRun! > Date.now() + 29 * 60000)
  queue.setAllSchedule(null)
  assert.deepEqual(queue.allSchedule(), { schedule: null, nextRun: null })
  archive.close()
})

test('Hervorhebung: wie die Suche – Akzente egal, ganze Wörter, Präfix, Phrase', () => {
  const hits = (q: string, t: string): string[] => splitMatches(t, buildHighlighter(q)).filter((p) => p.hit).map((p) => p.t)
  assert.deepEqual(hits('uberweisung', 'Ihre Überweisung ist da. ÜBERWEISUNG!'), ['Überweisung', 'ÜBERWEISUNG'])
  assert.deepEqual(hits('rechnung', 'Rechnung und Rechnungen'), ['Rechnung'], 'ohne * nur ganze Wörter')
  assert.deepEqual(hits('rechn*', 'Rechnung und Rechnungen, Brechnung'), ['Rechnung', 'Rechnungen'])
  assert.deepEqual(hits('"neue adresse"', 'Unsere neue  Adresse ab Mai, neue Nummer'), ['neue  Adresse'])
  assert.deepEqual(hits('a.b (c)', 'a.b (c) x'), ['a.b', 'c'], 'Sonderzeichen werden nicht als Regex gelesen')
  assert.equal(buildHighlighter('  '), null)
})

test('Ansichtsgröße: 100 Prozent entsprechen der bisherigen 90-Prozent-Ansicht', () => {
  assert.equal(zoomFactor(DEFAULT_UI.scale), 0.9)
  assert.deepEqual(([80, 90, 100, 110, 120] as const).map(zoomFactor), [0.72, 0.81, 0.9, 0.99, 1.08])
})

test('Ansichtsgröße: alte Einstellungen, Neustart und ungültige Werte', () => {
  const dir = tmp()
  const file = join(dir, 'ui.json')
  writeFileSync(file, JSON.stringify({ theme: 'dark', sidebarWidth: 315 }))
  const ui = new UiStore(dir)
  assert.equal(ui.get().scale, 100)
  for (const scale of [80, 90, 100, 110, 120] as const) {
    ui.set({ scale })
    const saved = new UiStore(dir).get()
    assert.equal(saved.scale, scale)
    assert.equal(saved.theme, 'dark')
    assert.equal(saved.sidebarWidth, 315)
  }
  assert.equal(ui.set(JSON.parse('{"scale":0}')).scale, 100)
  writeFileSync(file, JSON.stringify({ scale: 9999 }))
  assert.equal(ui.get().scale, 100)
})

test('Hintergrundauswahl bleibt nach Akzentwechsel und Neustart erhalten', () => {
  const dir = tmp()
  const ui = new UiStore(dir)
  for (const heroMode of ['gradient', 'waves', 'particles', 'aurora', 'default'] as const) {
    ui.set({ heroMode })
    ui.set({ accent: '#4b5563' })
    assert.equal(new UiStore(dir).get().heroMode, heroMode)
  }
})

test('Darstellung: ui.json mit Standardwerten, Prüfung, Hintergrundbild', () => {
  const dir = tmp()
  const ui = new UiStore(dir)
  assert.equal(ui.get().theme, 'system')
  const s = ui.set({ theme: 'dark', accent: 'kaputt', sidebarWidth: 5000 })
  assert.equal(s.theme, 'dark')
  assert.equal(s.accent, '#1f6f8b', 'ungültige Farbe → Standard')
  assert.equal(s.sidebarWidth, 700, 'Breite begrenzt')
  const img = join(tmp(), 'bild.png')
  writeFileSync(img, Buffer.from('89504e47', 'hex'))
  const withImg = ui.setHeroImage(img)
  assert.equal(withImg.heroMode, 'image')
  assert.ok(existsSync(join(dir, withImg.heroImage!)))
  assert.ok(ui.heroImageDataUrl()!.startsWith('data:image/png;base64,'))
  assert.throws(() => ui.setHeroImage(join(dir, 'x.txt')))
  const cleared = ui.clearHeroImage()
  assert.equal(cleared.heroMode, 'default')
  assert.equal(existsSync(join(dir, withImg.heroImage!)), false)
})

test('HTML wird entschärft', () => {
  const out = sanitizeHtml('<p onclick="x()">Hi</p><script>alert(1)</script><a href="javascript:evil()">x</a><iframe src="a"></iframe><img src="cid:1">')
  assert.ok(!/script|onclick|javascript:|iframe/i.test(out))
  assert.ok(out.includes('<img src="cid:1">'))
})

test('Anhänge: gefährliche Dateitypen werden erkannt', () => {
  for (const n of ['setup.exe', 'Rechnung.pdf.exe', 'RECHNUNG.EXE', 'rechnung.exe. ', 'skript.ps1', 'link.lnk', 'makro.docm', 'start.sh', 'app.AppImage', 'x.desktop'])
    assert.equal(isRiskyAttachment(n), true, n)
  for (const n of ['rechnung.pdf', 'foto.jpg', 'brief.docx', 'tabelle.xlsx', 'notiz.txt', 'ohne-endung', 'exe'])
    assert.equal(isRiskyAttachment(n), false, n)
})

test('Temp-Dateien: geschützt angelegt, beim Beenden und beim nächsten Start entfernt', async () => {
  const base = tmp()
  const p = await writeTempFile('Anhang.txt', Buffer.from('vertraulich'), base)
  assert.equal(readFileSync(p, 'utf8'), 'vertraulich')
  if (process.platform !== 'win32') assert.equal(statSync(p).mode & 0o077, 0, 'nur für den eigenen Benutzer lesbar')
  const session = readdirSync(base).filter((n) => n.startsWith('mailvault-'))
  assert.equal(session.length, 1)
  removeTempFiles()
  assert.equal(existsSync(p), false)
  assert.equal(readdirSync(base).filter((n) => n.startsWith('mailvault-')).length, 0)
  // left behind by a crash
  mkdirSync(join(base, 'mailvault-alt', 'f-1'), { recursive: true })
  writeFileSync(join(base, 'mailvault-alt', 'f-1', 'x.eml'), 'x')
  mkdirSync(join(base, 'anderes-programm'))
  removeStaleTempFiles(base)
  assert.equal(existsSync(join(base, 'mailvault-alt')), false)
  assert.equal(existsSync(join(base, 'anderes-programm')), true, 'fremde Ordner bleiben')
})

async function archiveWithData(dir: string): Promise<{ a: Archive; id: number; raw: string }> {
  const a = new Archive(dir)
  const f = a.store.ensureFolderPath(ROOT_FOLDER, ['Test'])
  a.store.addMessage(await prepareMessage(mail(1, { subject: 'Kontoauszug' }), f, new Set()))
  a.store.saveProfile({ kind: 'archive', name: 'p', config: { type: 'imap', imap: { password: 'SuperGeheim123' } } as unknown as ArchiveProfileConfig })
  const id = a.store.list({ folderId: f, sort: 'date', desc: true, offset: 0, limit: 10 }).items[0].id
  return { a, id, raw: a.store.rawMessage(id).toString() }
}

test('Kennwort setzen tauscht den Schlüssel aus: alte Schlüsseldatei öffnet das Archiv nicht mehr', async () => {
  const dir = tmp()
  const { a, id, raw } = await archiveWithData(dir)
  copyFileSync(join(dir, 'vault.key'), join(dir, 'alter.key')) // e.g. an old backup without password
  const oldId = a.keys.keyId
  a.changePassword('passwort1')
  assert.notEqual(a.keys.keyId, oldId)
  assert.equal(a.store.getMeta('keyId'), a.keys.keyId)
  assert.equal(existsSync(join(dir, 'vault.key.new')), false)
  const blob = (a.store.db.prepare('SELECT data FROM blobs').get() as { data: Uint8Array }).data
  assert.throws(() => new KeyStore(join(dir, 'alter.key')).open(blob), 'alter Schlüssel entschlüsselt nicht mehr')
  a.close()

  const b = new Archive(dir)
  assert.equal(b.isOpen, false, 'gesperrt')
  assert.equal(b.unlock('passwort1'), true)
  assert.equal(b.store.rawMessage(id).toString(), raw, 'Nachricht unverändert lesbar')
  assert.equal((b.store.profiles('archive')[0].config as ArchiveProfileConfig).imap?.password, 'SuperGeheim123', 'Profil lesbar')
  b.close()
})

test('Kennwort ändern nur mit dem aktuellen Kennwort', async () => {
  const dir = tmp()
  const { a, id, raw } = await archiveWithData(dir)
  a.changePassword('passwort1')
  assert.throws(() => a.changePassword('passwort2'), /aktuelle Kennwort ist falsch/)
  assert.throws(() => a.changePassword('passwort2', 'falsch'), /aktuelle Kennwort ist falsch/)
  assert.throws(() => a.changePassword('abc', 'passwort1'), /mindestens 4 Zeichen/)
  a.changePassword('passwort2', 'passwort1')
  a.close()
  const b = new Archive(dir)
  assert.equal(b.unlock('passwort1'), false)
  assert.equal(b.unlock('passwort2'), true)
  assert.equal(b.store.rawMessage(id).toString(), raw)
  b.close()
})

test('Abgebrochener Schlüsseltausch wird beim Start aufgelöst', async () => {
  // committed in the database, but the new key file was not renamed yet
  const dir = tmp()
  const { a, id, raw } = await archiveWithData(dir)
  copyFileSync(join(dir, 'vault.key'), join(dir, 'vorher.key'))
  a.changePassword('passwort1')
  a.close()
  renameSync(join(dir, 'vault.key'), join(dir, 'vault.key.new'))
  copyFileSync(join(dir, 'vorher.key'), join(dir, 'vault.key'))
  const b = new Archive(dir)
  assert.equal(existsSync(join(dir, 'vault.key.new')), false)
  assert.equal(b.unlock('passwort1'), true, 'neuer Schlüssel wurde übernommen')
  assert.equal(b.store.rawMessage(id).toString(), raw)
  b.close()

  // not committed: the new key file is dropped, the old key stays valid
  const dir2 = tmp()
  const c = (await archiveWithData(dir2)).a
  const pending = c.keys.createPendingKey('passwort1')
  c.keys.writePending(pending)
  c.close()
  const d = new Archive(dir2)
  assert.equal(existsSync(join(dir2, 'vault.key.new')), false)
  assert.equal(d.isOpen, true, 'altes Archiv ohne Kennwort weiter nutzbar')
  d.close()
})

test('Kanalliste: Backend meldet genau die erlaubten Kanäle an, die Oberfläche nutzt nur diese', async () => {
  const { INVOKE_CHANNELS, isInvokeChannel, isEventChannel } = await import('../src/shared/channels')
  const allowed = new Set<string>(INVOKE_CHANNELS)
  assert.equal(allowed.size, INVOKE_CHANNELS.length, 'doppelter Eintrag in der Kanalliste')
  const main = readFileSync(join('src', 'main', 'index.ts'), 'utf8')
  const registered = new Set([...main.matchAll(/\bhandle\(\s*'([^']+)'/g)].map((m) => m[1]))
  assert.deepEqual([...registered].sort(), [...allowed].sort())
  const rendererDir = join('src', 'renderer', 'src')
  const files = readdirSync(rendererDir, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))
  for (const f of files) {
    for (const m of readFileSync(join(rendererDir, f), 'utf8').matchAll(/\bcall(?:<[^(]*>)?\(\s*'([^']+)'/g)) {
      assert.ok(allowed.has(m[1]), `${f}: Kanal ${m[1]} fehlt in der Liste`)
    }
  }
  assert.equal(isInvokeChannel('messages:list'), true)
  assert.equal(isInvokeChannel('irgendwas:anderes'), false)
  assert.equal(isInvokeChannel(42), false)
  assert.equal(isEventChannel('job:progress'), true)
  assert.equal(isEventChannel('app:status'), false)
})

test('Startmenü-Eintrag: ein zweites MailVault mit anderem Archiv übernimmt ihn nicht', async () => {
  const { execTarget, keepForeignEntry } = await import('../src/main/desktopEntry')
  const entry = (exe: string): string => `[Desktop Entry]\nType=Application\nName=MailVault\nExec="${exe}" %U\n`
  const echt = '/home/u/Dokumente/MailVault/mailvault'
  const exists = (p: string): boolean => p === echt
  assert.equal(execTarget(entry(echt)), echt)
  // kein Eintrag, kaputter Eintrag oder derselbe Pfad: anlegen bzw. aktualisieren
  assert.equal(keepForeignEntry(null, '/x/MailVault.AppImage', false, exists), false)
  assert.equal(keepForeignEntry('[Desktop Entry]\n', '/x/MailVault.AppImage', false, exists), false)
  assert.equal(keepForeignEntry(entry(echt), echt, false, exists), false)
  // Probestart aus einem anderen Ordner (anderes Archiv): Eintrag bleibt
  assert.equal(keepForeignEntry(entry(echt), '/projekt/release/MailVault-1.2.0.AppImage', false, exists), true)
  // neue Version im selben Ordner (gleiches Archiv): darf übernehmen
  assert.equal(keepForeignEntry(entry(echt), '/home/u/Dokumente/MailVault/MailVault-1.2.0.AppImage', false, exists), false)
  // mit MAILVAULT_DATA (anderer Datenordner): Eintrag bleibt, auch im selben Ordner
  assert.equal(keepForeignEntry(entry(echt), '/home/u/Dokumente/MailVault/MailVault-1.2.0.AppImage', true, exists), true)
  // altes Programm gibt es nicht mehr (App verschoben): übernehmen
  assert.equal(keepForeignEntry(entry('/weg/mailvault'), '/neu/MailVault.AppImage', false, exists), false)
})

test('POP3: „nach Archivierung löschen“ löscht nur Archiviertes und erst nach dem Speichern', async () => {
  const msgs = [mail(11), mail(12, { date: new Date().toUTCString() })] // alt, neu
  const archive = new Archive(tmp())
  const dele: { n: number; archived: boolean; openTx: boolean }[] = []
  let quitAfterDele = false
  const server = createServer((sock) => {
    sock.write('+OK ready\r\n')
    let buf = ''
    let marked = 0
    sock.on('data', (d) => {
      buf += d.toString()
      let i
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i)
        buf = buf.slice(i + 2)
        const [cmd, arg] = line.split(' ')
        if (cmd === 'USER' || cmd === 'PASS') sock.write('+OK\r\n')
        else if (cmd === 'DELE') {
          marked++
          dele.push({ n: Number(arg), archived: archive.store.hasArchivedHash(hashRaw(msgs[Number(arg) - 1])), openTx: archive.store.db.isTransaction })
          sock.write('+OK\r\n')
        } else if (cmd === 'UIDL') sock.write(`+OK\r\n${msgs.map((_, n) => `${n + 1} uid${n + 1}`).join('\r\n')}\r\n.\r\n`)
        else if (cmd === 'RETR') sock.write(`+OK\r\n${msgs[Number(arg) - 1].toString().replace(/^\./gm, '..')}.\r\n`)
        else if (cmd === 'QUIT') { if (marked) quitAfterDele = true; sock.write('+OK bye\r\n'); sock.end() }
        else sock.write('-ERR\r\n')
      }
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as { port: number }).port
  const jobs = new JobRunner(archive, () => undefined)
  const cfg: ArchiveProfileConfig = {
    type: 'pop3', pop3: { email: 'a@b', host: '127.0.0.1', port, security: 'none', acceptAllCerts: false, user: 'a', password: 'p', deleteAfterArchive: true },
    folders: { mode: 'all', excludeSpecial: true, selected: [] },
    filter: { includeUnread: true, olderThan: { kind: 'period', amount: 1, unit: 'months' } }, targetFolderName: 'POP3'
  }
  const id = archive.store.saveProfile({ kind: 'archive', name: 'POP3', config: cfg })
  assert.equal(await jobs.runArchiveProfile(archive.store.profile(id)!), 'success')
  assert.equal(archive.store.stats().messages, 1, 'nur die alte Nachricht wird archiviert')
  assert.deepEqual(dele, [{ n: 1, archived: true, openTx: false }], 'nur die archivierte (alte) Nachricht wird gelöscht, und erst wenn sie gespeichert ist')
  assert.ok(quitAfterDele, 'Löschen wird mit QUIT bestätigt')
  server.close()
  archive.close()
})

// Läuft nur mit einem IMAP-Testserver, z. B. GreenMail:
//   docker run -d --rm --name mv-greenmail -p 3143:3143 -e GREENMAIL_OPTS='-Dgreenmail.setup.test.imap -Dgreenmail.hostname=0.0.0.0 -Dgreenmail.auth.disabled' greenmail/standalone:2.1.3
//   MV_TEST_IMAP=127.0.0.1:3143 npm test
test('IMAP: Löschen auf dem Server – später alt genug, Markierte bleiben, nur Archiviertes', { skip: !process.env.MV_TEST_IMAP }, async () => {
  const { ImapFlow } = await import('imapflow')
  const [host, portStr] = String(process.env.MV_TEST_IMAP).split(':')
  const user = `mv${Date.now()}@example.org`
  const imap = { email: user, host, port: Number(portStr), security: 'none' as const, acceptAllCerts: false, user, password: 'x' }
  const client = new ImapFlow({ host, port: Number(portStr), secure: false, doSTARTTLS: false, auth: { user, pass: 'x' }, logger: false })
  await client.connect()
  const old = new Date('2020-03-03T10:00:00Z')
  const noId = Buffer.from('From: a@example.org\r\nTo: b@example.org\r\nSubject: ohne ID\r\nDate: Tue, 03 Mar 2020 10:00:00 +0000\r\n\r\nkeine Message-ID\r\n')
  await client.append('INBOX', mail(21), ['\\Seen'], old) // A: alt, gelesen -> wird gelöscht
  await client.append('INBOX', mail(22), ['\\Seen', '\\Flagged'], old) // B: alt, markiert -> bleibt
  await client.append('INBOX', mail(23, { date: new Date().toUTCString() }), ['\\Seen'], new Date()) // C: neu -> bleibt
  await client.append('INBOX', mail(24), [], old) // E: alt, ungelesen, wird nicht archiviert -> bleibt
  await client.append('INBOX', noId, ['\\Seen'], old) // G: alt, ohne Message-ID -> Inhaltsvergleich, wird gelöscht

  const archive = new Archive(tmp())
  const jobs = new JobRunner(archive, () => undefined)
  const cfg: ArchiveProfileConfig = {
    type: 'imap', imap, folders: { mode: 'all', excludeSpecial: true, selected: [] },
    filter: { includeUnread: false, olderThan: { kind: 'none' } }, targetFolderName: 'IMAP',
    deleteFromSource: { enabled: false, olderThanDays: 30 }
  }
  const id = archive.store.saveProfile({ kind: 'archive', name: 'IMAP', config: cfg })
  assert.equal(await jobs.runArchiveProfile(archive.store.profile(id)!), 'success')
  assert.equal(archive.store.stats().messages, 4, 'A, B, C, G archiviert; E (ungelesen) nicht')

  await client.append('INBOX', mail(25), ['\\Seen'], old) // H: kommt nach dem ersten Lauf -> wird im zweiten Lauf archiviert und gelöscht
  archive.store.saveProfile({ id, kind: 'archive', name: 'IMAP', config: { ...cfg, deleteFromSource: { enabled: true, olderThanDays: 30 } } })
  assert.equal(await jobs.runArchiveProfile(archive.store.profile(id)!), 'success')
  assert.equal(archive.store.stats().messages, 5)

  const left: string[] = []
  await client.mailboxOpen('INBOX')
  for await (const m of client.fetch('1:*', { envelope: true })) left.push(m.envelope?.subject ?? '')
  await client.logout()
  assert.deepEqual(left.sort(), ['Testnachricht 22', 'Testnachricht 23', 'Testnachricht 24'], 'übrig: markiert (B), neu (C), nicht archiviert (E)')
  archive.close()
})

test('IMAP: Herkunft, nachtragen, verschobene und kopierte Mails ohne neuen Download', { skip: !process.env.MV_TEST_IMAP }, async () => {
  const { ImapFlow } = await import('imapflow')
  const [host, portStr] = String(process.env.MV_TEST_IMAP).split(':')
  const user = `mvh${Date.now()}@example.org`
  const imap = { email: user, host, port: Number(portStr), security: 'none' as const, acceptAllCerts: false, user, password: 'x' }
  const client = new ImapFlow({ host, port: Number(portStr), secure: false, doSTARTTLS: false, auth: { user, pass: 'x' }, logger: false })
  await client.connect()
  await client.mailboxCreate('Projekte')
  await client.append('INBOX', mail(31), ['\\Seen'])
  await client.append('INBOX', mail(32), ['\\Seen'])

  const archive = new Archive(tmp())
  const jobs = new JobRunner(archive, () => undefined)
  const store = archive.store
  const cfg: ArchiveProfileConfig = {
    type: 'imap', imap, folders: { mode: 'all', excludeSpecial: true, selected: [] },
    filter: { includeUnread: true, olderThan: { kind: 'none' } }, targetFolderName: 'IMAP'
  }
  const id = store.saveProfile({ kind: 'archive', name: 'IMAP', config: cfg })
  const run = async (): Promise<void> => assert.equal(await jobs.runArchiveProfile(store.profile(id)!), 'success')
  const idOf = (n: number): number[] => (store.db.prepare("SELECT id FROM messages WHERE message_id = ? ORDER BY id").all(`<m${n}@example.org>`) as { id: number }[]).map((r) => Number(r.id))

  await run()
  assert.equal(store.stats().messages, 2)
  const o31 = store.originsOf(idOf(31)[0])
  assert.equal(o31.length, 1)
  assert.equal(o31[0].mailbox, 'INBOX')
  assert.equal(o31[0].account, user.toLowerCase() + '@' + host)
  assert.equal(o31[0].verified, true, 'aus den heruntergeladenen Bytes erfasst')

  // Archiv wie vor dieser Version: keine Herkunft gespeichert -> wird einmalig aus den Kopfdaten nachgetragen
  store.db.exec("DELETE FROM origins; DELETE FROM source_state WHERE key LIKE 'origins:%'")
  await run()
  assert.equal(store.stats().messages, 2, 'nichts doppelt')
  assert.equal(store.originsOf(idOf(31)[0]).length, 1)
  assert.equal(store.originsOf(idOf(31)[0])[0].verified, false, 'nachgetragen über Message-ID und Größe')

  // auf dem Server: 31 nach „Projekte“ verschieben, 32 nach „Projekte“ kopieren
  await client.mailboxOpen('INBOX')
  const uids = (await client.search({ all: true }, { uid: true })) as number[]
  let subj31 = 0
  for await (const m of client.fetch(uids.join(','), { uid: true, envelope: true }, { uid: true })) if (m.envelope?.subject === 'Testnachricht 31') subj31 = m.uid
  await client.messageMove(String(subj31), 'Projekte', { uid: true })
  await client.messageCopy(String(uids.find((u) => u !== subj31)), 'Projekte', { uid: true })

  let localReads = 0
  const orig = store.rawByHash.bind(store)
  store.rawByHash = (h: string) => { localReads++; return orig(h) }
  await run()
  store.rawByHash = orig
  assert.equal(localReads, 2, 'verschobene und kopierte Mail kommen aus dem Archiv, nicht vom Server')
  assert.equal(idOf(31).length, 1, 'verschobene Mail liegt nur einmal im Archiv')
  assert.equal(store.folderPath(Number(store.messageRow(idOf(31)[0])!.folder_id)), 'IMAP/Projekte', 'im Archiv mitverschoben')
  const after = store.originsOf(idOf(31)[0])
  assert.deepEqual(after.map((o) => [o.mailbox, o.goneAt === null]), [['Projekte', true], ['INBOX', false]])
  assert.equal(idOf(32).length, 2, 'Kopie auf dem Server = zweiter Eintrag im Ordner Projekte')
  assert.equal(store.stats().messages, 3)
  const log = store.results({ from: 0, to: Date.now() + 1, profileId: id, status: 'all' })[0]
  assert.match(String((log as { log?: string }).log ?? ''), /1 auf dem Server verschobene Nachricht/)

  // erneuter Lauf: nichts Neues, nichts heruntergeladen
  await run()
  assert.equal(store.stats().messages, 3)
  await client.logout()
  archive.close()
})


// ---- MailVault-Plugin für Sendma ----

function sendmaDecrypt(cfgDir: string, b64: string): string {
  const key = readFileSync(join(cfgDir, 'secret.key')).subarray(0, 32)
  const b = Buffer.from(b64, 'base64')
  const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12))
  d.setAuthTag(b.subarray(12, 28))
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
}

function fakePluginSource(version: string): string {
  const src = tmp()
  writeFileSync(join(src, 'plugin.json'), JSON.stringify({ id: 'mailvault', name: 'MailVault', version, server: 'server.mjs', client: 'client.js' }))
  writeFileSync(join(src, 'server.mjs'), 'export function activate() {}')
  writeFileSync(join(src, 'client.js'), 'export function activate() {}')
  return src
}

test('Sendma-Plugin: Installieren, Schlüssel nur verschlüsselt, Kennwortwechsel, Entfernen', () => {
  const cfg = tmp()
  const old = process.env.SENDMA_CONFIG
  process.env.SENDMA_CONFIG = cfg
  try {
    const archive = new Archive(tmp())
    archive.changePassword('geheim1')
    assert.equal(sendmaStatus('2.0.0').pluginInstalled, false)
    installSendmaPlugin(fakePluginSource('2.0.0'), archive, '2.0.0')
    const st = sendmaStatus('2.0.0')
    assert.equal(st.pluginInstalled, true)
    assert.equal(st.pluginVersion, '2.0.0')
    assert.equal(st.upToDate, true)
    assert.ok(existsSync(join(cfg, 'plugins', 'mailvault', 'server.mjs')))
    assert.deepEqual(readdirSync(join(cfg, 'plugins')), ['mailvault'], 'kein halbfertiger Ordner bleibt liegen')
    const confFile = join(cfg, 'plugin-data', 'mailvault', 'config.json')
    if (process.platform !== 'win32') assert.equal(statSync(confFile).mode & 0o077, 0, 'nur für den eigenen Benutzer lesbar')
    const conf = JSON.parse(readFileSync(confFile, 'utf8'))
    assert.equal(conf.dataDir, archive.dir)
    assert.equal(conf.keyId, archive.keys.keyId)
    const master = archive.keys.exportKey().toString('base64')
    assert.ok(!readFileSync(confFile, 'utf8').includes(master), 'Schlüssel steht nicht im Klartext in der Datei')
    assert.equal(sendmaDecrypt(cfg, conf.key), master, 'mit Sendmas Schlüssel lesbar')

    // Kennwort geändert → neuer Schlüssel wird nachgereicht
    archive.changePassword('geheim2', 'geheim1')
    refreshSendmaPlugin(fakePluginSource('2.0.0'), archive, '2.0.0')
    const conf2 = JSON.parse(readFileSync(confFile, 'utf8'))
    assert.equal(conf2.keyId, archive.keys.keyId)
    assert.notEqual(conf2.keyId, conf.keyId)
    assert.equal(sendmaDecrypt(cfg, conf2.key), archive.keys.exportKey().toString('base64'))

    // neue MailVault-Version → Plugin wird aktualisiert, Einstellungen bleiben
    writeFileSync(join(cfg, 'plugin-data', 'mailvault', 'settings.json'), '{"accounts":{}}')
    refreshSendmaPlugin(fakePluginSource('2.1.0'), archive, '2.1.0')
    assert.equal(sendmaStatus('2.1.0').pluginVersion, '2.1.0')
    assert.ok(existsSync(join(cfg, 'plugin-data', 'mailvault', 'settings.json')))

    uninstallSendmaPlugin()
    assert.equal(sendmaStatus('2.1.0').pluginInstalled, false)
    assert.ok(!existsSync(join(cfg, 'plugin-data', 'mailvault')), 'Schlüssel wird mit entfernt')
    archive.close()
  } finally {
    if (old === undefined) delete process.env.SENDMA_CONFIG
    else process.env.SENDMA_CONFIG = old
  }
})

interface FakeRes { code: number; body: unknown }

test('Sendma-Plugin: Archiv ohne laufendes MailVault öffnen, archivieren ohne Duplikate, zurücklegen, löschen nur mit Archivkopie', async () => {
  const cfg = tmp()
  const old = process.env.SENDMA_CONFIG
  process.env.SENDMA_CONFIG = cfg
  const archive = new Archive(tmp())
  archive.changePassword('geheim1')
  installSendmaPlugin(fakePluginSource('2.0.0'), archive, '2.0.0')
  // MailVault ist „geschlossen“: das Plugin öffnet das Archiv selbst
  archive.close()

  // Sendmas Datenbank (nur die Spalten, die das Plugin liest)
  const sdb = new DatabaseSync(':memory:')
  sdb.exec(`CREATE TABLE accounts (id INTEGER PRIMARY KEY, email TEXT, username TEXT, imap_host TEXT, sort INTEGER DEFAULT 0);
    CREATE TABLE folders (id INTEGER PRIMARY KEY, account_id INTEGER, path TEXT, delimiter TEXT, uidvalidity TEXT, special TEXT, noselect INTEGER DEFAULT 0);
    CREATE TABLE messages (id INTEGER PRIMARY KEY, account_id INTEGER, folder_id INTEGER, uid INTEGER, size INTEGER, date INTEGER);`)
  sdb.exec(`INSERT INTO accounts VALUES (1, 'ich@mail.example', 'Ich@Mail.Example', 'imap.mail.example', 0);
    INSERT INTO folders VALUES (10, 1, 'INBOX', '/', '777', 'inbox', 0), (11, 1, 'Projekte/Alt', '/', '778', NULL, 0), (12, 1, 'Trash', '/', '779', 'trash', 0);`)
  const day = 86400000
  const raws = new Map<number, Buffer>()
  const addMail = (id: number, folder: number, uid: number, ageDays: number, n: number): void => {
    const raw = mail(n, { date: new Date(Date.now() - ageDays * day).toUTCString() })
    raws.set(id, raw)
    sdb.prepare('INSERT INTO messages VALUES (?, 1, ?, ?, ?, ?)').run(id, folder, uid, raw.length, Date.now() - ageDays * day)
  }
  addMail(1, 10, 1, 400, 501)
  addMail(2, 11, 1, 800, 502)
  addMail(3, 10, 2, 5, 503) // jung
  addMail(4, 12, 1, 900, 504) // Papierkorb
  const appended: { folderId: number; raw: Buffer }[] = []
  const purged: number[] = []
  const downloads: number[] = []
  const uploadDir = tmp()
  const events: string[] = []
  const host = {
    id: 'mailvault', dataDir: join(cfg, 'plugin-data', 'mailvault'), uploadDir, db: sdb,
    account: () => ({
      partBuffer: async (id: number) => { downloads.push(id); return raws.get(id)! },
      appendToFolder: async (folderId: number, raw: Buffer) => { appended.push({ folderId, raw }) },
      purge: async (ids: number[]) => { purged.push(...ids) }
    }),
    decrypt: (s: string) => sendmaDecrypt(cfg, s),
    emit: (type: string) => { events.push(type) },
    log: () => undefined,
    saveToDownloads: (name: string) => join(uploadDir, name),
    openFile: (name: string) => join(uploadDir, name)
  }
  const call = async (method: string, path: string, body: Record<string, unknown> = {}): Promise<FakeRes> => {
    const out: FakeRes = { code: 0, body: null }
    const [p, qs] = path.split('?')
    await sendmaPluginServer.handle({ method } as never, {} as never, p, new URLSearchParams(qs ?? ''), {
      json: (_r, data, code = 200) => { out.code = code; out.body = data },
      fail: (_r, message, code = 400) => { out.code = code; out.body = { error: message } },
      send: (_r, code, b) => { out.code = code; out.body = b },
      readJson: async () => body
    })
    return out
  }
  await sendmaPluginServer.activate(host)
  try {
    const status = await call('GET', '/status')
    assert.equal((status.body as { ready: boolean }).ready, true, 'Archiv ist ohne MailVault lesbar')

    // „Jetzt archivieren“ zweimal: nur einmal im Archiv
    let r = await sendmaPluginServer.archiveNow([1, 2], false)
    assert.equal(r.archived, 2)
    r = await sendmaPluginServer.archiveNow([1, 2], false)
    assert.equal(r.archived, 0)
    assert.equal(r.known, 2)
    assert.deepEqual([...downloads].sort(), [1, 2], 'bereits archivierte Mails werden nicht noch einmal heruntergeladen')
    assert.ok(events.includes('changed'))

    // Ordner im Archiv wie bei MailVaults eigenen Profilen: Konto/Postfach-Pfad
    const tree = (await call('GET', '/folders')).body as { children: { name: string; children: { name: string; children: { name: string }[] }[] }[] }
    const acc = tree.children.find((c) => c.name === 'ich@mail.example')!
    assert.ok(acc, 'Ordner nach der E-Mail-Adresse')
    assert.deepEqual(acc.children.map((c) => c.name).sort(), ['INBOX', 'Projekte'])
    assert.equal(acc.children.find((c) => c.name === 'Projekte')!.children[0].name, 'Alt')

    // Suche und Lesen
    const found = (await call('GET', '/search?q=Testnachricht 502')).body as { total: number; items: { id: number }[] }
    assert.equal(found.total, 1)
    const id502 = found.items[0].id
    const detail = (await call('GET', `/messages/${id502}`)).body as { subject: string; origins: { account: string; mailbox: string }[] }
    assert.equal(detail.subject, 'Testnachricht 502')
    assert.deepEqual(detail.origins.map((o) => [o.account, o.mailbox]), [['ich@mail.example@imap.mail.example', 'Projekte/Alt']])

    // Weiterleiten: Anhänge landen als Upload bei Sendma, Absender ist strukturiert
    const comp = (await call('GET', `/messages/${id502}/compose`)).body as { from_addr: string; to: { address: string }[]; msgid: string; id: number }
    assert.equal(comp.from_addr, 's502@example.org')
    assert.equal(comp.to[0].address, 'me@example.org')
    assert.equal(comp.msgid, 'm502@example.org')
    assert.equal(comp.id, 0, 'keine Sendma-Nachricht wird als beantwortet markiert')

    // Zurücklegen: ursprünglicher Ort ist bekannt
    const info = (await call('POST', '/restore/info', { ids: [id502] })).body as { original: { folderId: number } | null }[]
    assert.equal(info[0].original?.folderId, 11)
    const res = (await call('POST', '/restore', { ids: [id502], mode: 'original' })).body as { restored: number }
    assert.equal(res.restored, 1)
    assert.equal(appended[0].folderId, 11)
    assert.equal(hashRaw(appended[0].raw), hashRaw(raws.get(2)!), 'unverändert zurückgelegt')
    // in einen gewählten Ordner
    await call('POST', '/restore', { ids: [id502], mode: 'folder', folderId: 10 })
    assert.equal(appended[1].folderId, 10)

    // Automatisch nach Alter: älter als 300 Tage archivieren, älter als 600 Tage löschen
    await call('PUT', '/settings', { accounts: { 1: { enabled: true, olderThanDays: 300, deleteAfterDays: 600 } } })
    await sendmaPluginServer.autoArchive()
    assert.ok(!downloads.includes(3), 'junge Mail bleibt')
    assert.ok(!downloads.includes(4), 'Papierkorb wird nicht archiviert')
    assert.deepEqual(purged, [], 'zurückgelegte Mail wird nicht wieder gelöscht, Mail 1 ist jünger als 600 Tage')
    const st = (await call('GET', '/status')).body as { lastResult: string }
    assert.match(st.lastResult, /0 archiviert/)

    // „Archivieren und löschen“: nur mit Archivkopie
    raws.set(5, mail(505))
    sdb.prepare('INSERT INTO messages VALUES (5, 1, 10, 3, ?, ?)').run(raws.get(5)!.length, Date.now())
    r = await sendmaPluginServer.archiveNow([5], true)
    assert.equal(r.archived, 1)
    assert.deepEqual(purged, [5])
  } finally {
    await sendmaPluginServer.deactivate()
    if (old === undefined) delete process.env.SENDMA_CONFIG
    else process.env.SENDMA_CONFIG = old
  }
})

test('Sendma-Plugin: Konto mit eigenem MailVault-IMAP-Profil landet im Profilordner, falscher Schlüssel wird abgewiesen', () => {
  const archive = new Archive(tmp())
  const store = archive.store
  const cfgImap = { type: 'imap', imap: { email: 'ich@mail.example', host: 'IMAP.mail.example', port: 993, security: 'tls', acceptAllCerts: false, user: 'ich@mail.example', password: 'x' }, folders: { mode: 'all' }, targetFolderName: 'Mein Postfach' } as unknown as ArchiveProfileConfig
  store.saveProfile({ kind: 'archive', name: 'Profil 1', config: cfgImap })
  const a = { id: 1, email: 'ich@mail.example', username: 'ich@mail.example', imap_host: 'imap.mail.example' }
  assert.equal(accountKey(a), 'ich@mail.example@imap.mail.example')
  const f = accountFolder(store, a)
  assert.equal(store.folderPath(f), 'Mein Postfach')
  const other = accountFolder(store, { ...a, email: 'du@mail.example', username: 'du@mail.example' })
  assert.equal(store.folderPath(other), 'du@mail.example')

  archive.changePassword('geheim1')
  const keyId = archive.keys.keyId
  archive.close()
  const wrong = new Vault(() => ({ dataDir: archive.dir, keyId, key: Buffer.alloc(32, 7).toString('base64') }), (s) => s)
  assert.throws(() => wrong.open(), (e: unknown) => e instanceof VaultError && e.code === 'key')
  const stale = new Vault(() => ({ dataDir: archive.dir, keyId: 'alt', key: Buffer.alloc(32, 7).toString('base64') }), (s) => s)
  assert.throws(() => stale.open(), (e: unknown) => e instanceof VaultError && e.code === 'key')
})
