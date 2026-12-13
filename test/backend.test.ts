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
import { Connector } from '../src/main/connector'
import { request as httpRequest } from 'node:http'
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

test('Schnittstelle für Mailprogramme: Zugangsschutz, Sperre, Archivieren ohne Duplikate, Suche, Rohdaten', async () => {
  const sendmaDir = tmp()
  process.env.SENDMA_CONFIG = sendmaDir
  const dir = tmp()
  const archive = new Archive(dir)
  let busy = false
  let shown = 0
  const c = new Connector({ archive, busy: () => busy, version: '9.9.9', launcher: '/pfad/MailVault.AppImage', showWindow: () => shown++ })
  try {
    assert.equal(c.list()[0].installed, true)
    assert.equal(c.list()[0].connected, false)
    await c.connect('sendma')
    const file = join(sendmaDir, 'mailvault.json')
    const info = JSON.parse(readFileSync(file, 'utf8')) as { url: string; token: string; launcher: string; apiVersion: number }
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600, 'Verbindungsdatei nur für den Benutzer lesbar')
    assert.equal(info.launcher, '/pfad/MailVault.AppImage')
    assert.equal(info.apiVersion, 1)
    assert.match(info.url, /^http:\/\/127\.0\.0\.1:\d+\/api\/v1$/)
    const call = async (path: string, init: { method?: string; body?: unknown; token?: string } = {}): Promise<{ status: number; json: any; buf: Buffer }> => {
      const r = await fetch(info.url + path, {
        method: init.method ?? 'GET',
        headers: { Authorization: `Bearer ${init.token ?? info.token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
        body: init.body ? JSON.stringify(init.body) : undefined
      })
      const buf = Buffer.from(await r.arrayBuffer())
      let json: any = null
      try { json = JSON.parse(buf.toString('utf8')) } catch { /* binary */ }
      return { status: r.status, json, buf }
    }
    const raw = (path: string, headers: Record<string, string>): Promise<number> => new Promise((resolve, reject) => {
      const u = new URL(info.url + path)
      const req = httpRequest({ host: '127.0.0.1', port: u.port, path: u.pathname, headers }, (res) => { res.resume(); resolve(res.statusCode!) })
      req.on('error', reject)
      req.end()
    })

    // access protection
    assert.equal((await call('/status', { token: 'falsch' })).status, 401)
    assert.equal(await raw('/status', { Authorization: `Bearer ${info.token}`, Host: 'boese.example:80' }), 403, 'fremder Host (DNS-Rebinding)')
    assert.equal(await raw('/status', { Authorization: `Bearer ${info.token}`, Origin: 'http://boese.example' }), 403, 'Aufruf aus einer Webseite')
    const st = await call('/status')
    assert.equal(st.status, 200)
    assert.deepEqual([st.json.app, st.json.locked, st.json.version], ['MailVault', false, '9.9.9'])
    assert.equal((await call('/show', { method: 'POST' })).status, 200)
    assert.equal(shown, 1)

    // archive from the mail program
    const m1 = mail(1, { subject: 'Rechnung Fahrrad', attach: { name: 'beleg.txt', text: 'Belegtext' } })
    const o1 = { account: 'Ich@Mail.Example', mailbox: 'INBOX', uidvalidity: 7, uid: 11 }
    const r1 = await call('/archive', { method: 'POST', body: { raw: m1.toString('base64'), folder: ['ich@mail.example', 'INBOX'], origin: o1, serverSize: m1.length } })
    assert.equal(r1.status, 200)
    assert.equal(r1.json.created, true)
    const id = r1.json.id as number
    const again = await call('/archive', { method: 'POST', body: { raw: m1.toString('base64'), folder: ['ich@mail.example', 'INBOX'], origin: o1 } })
    assert.deepEqual(again.json, { id, created: false }, 'gleiche Server-Mail nicht doppelt')
    const copy = await call('/archive', { method: 'POST', body: { raw: m1.toString('base64'), folder: ['ich@mail.example', 'Projekte'], origin: { ...o1, mailbox: 'Projekte', uid: 3 } } })
    assert.deepEqual(copy.json, { id, created: false }, 'gleicher Inhalt an anderer Stelle nicht doppelt')
    assert.equal(archive.store.stats().messages, 1)
    assert.equal(archive.store.originsOf(id).length, 2, 'beide Fundorte gemerkt')
    assert.equal(archive.store.originsOf(id)[0].account, 'ich@mail.example', 'Konto in Kleinbuchstaben')
    assert.equal(archive.store.folderPath(archive.store.messageRow(id)!.folder_id as number), 'Sendma/ich@mail.example/INBOX')
    assert.equal((await call('/archive', { method: 'POST', body: { raw: '' } })).status, 400)

    // read
    const tree = await call('/folders')
    assert.equal(tree.status, 200)
    assert.equal(tree.json.children[0].name, 'Sendma')
    const list = await call(`/messages?folder=${archive.store.messageRow(id)!.folder_id}`)
    assert.deepEqual(list.json.items.map((x: { id: number }) => x.id), [id])
    const found = await call('/search', { method: 'POST', body: { text: 'Fahrrad', limit: 10 } })
    assert.equal(found.json.total, 1)
    assert.equal((await call('/search', { method: 'POST', body: { text: 'Gibtsnicht' } })).json.total, 0)
    const detail = await call(`/messages/${id}`)
    assert.equal(detail.json.subject, 'Rechnung Fahrrad')
    assert.deepEqual(detail.json.origins.map((o: { mailbox: string }) => o.mailbox).sort(), ['INBOX', 'Projekte'])
    const src = await call(`/messages/${id}/raw`)
    assert.ok(src.buf.equals(m1), 'Rohdaten unverändert')
    const att = await call(`/messages/${id}/attachments/0`)
    assert.equal(att.buf.toString(), 'Belegtext')
    assert.equal((await call('/messages/999999')).status, 404)
    assert.equal((await call('/gibtsnicht')).status, 404)

    // busy: no writes during an archiving job
    busy = true
    const b = await call('/archive', { method: 'POST', body: { raw: mail(2).toString('base64') } })
    assert.equal(b.status, 409)
    assert.equal(archive.store.stats().messages, 1)
    busy = false

    // renew key: old one stops working, the connection file has the new one
    c.renewToken()
    assert.equal((await call('/status')).status, 401)
    const info2 = JSON.parse(readFileSync(file, 'utf8')) as { token: string }
    assert.notEqual(info2.token, info.token)
    info.token = info2.token
    assert.equal((await call('/status')).status, 200)

    // locked archive: only status and "show window"
    archive.changePassword('geheim12')
    archive.close()
    const locked = new Archive(dir)
    const c2 = new Connector({ archive: locked, busy: () => false, version: '9.9.9', launcher: '/x', showWindow: () => shown++ })
    await c.stop()
    await c2.start()
    const info3 = JSON.parse(readFileSync(file, 'utf8')) as { url: string; token: string }
    assert.equal(info3.token, info.token, 'Schlüssel bleibt nach Neustart gleich')
    info.url = info3.url
    assert.equal((await call('/status')).json.locked, true)
    const l = await call('/folders')
    assert.equal(l.status, 423)
    assert.match(l.json.message, /gesperrt/)
    assert.equal((await call('/show', { method: 'POST' })).status, 200)
    assert.equal(shown, 2)

    // disconnect: file gone, key invalid, interface stopped
    await c2.disconnect('sendma')
    assert.equal(existsSync(file), false)
    assert.equal(c2.running, false)
    assert.equal(c2.list()[0].connected, false)
    locked.close()
  } finally {
    await c.stop()
    delete process.env.SENDMA_CONFIG
  }
})

