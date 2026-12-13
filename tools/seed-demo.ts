// Creates a demo archive with synthetic messages for UI testing:
//   npx esbuild tools/seed-demo.ts --bundle --platform=node --format=cjs --packages=external --alias:@shared=./src/shared --outfile=out/test/seed.cjs
//   node out/test/seed.cjs <dataDir>
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Archive } from '../src/main/archive'
import { JobRunner } from '../src/main/jobs'

const people = ['Anna Becker <anna@beispiel.de>', 'Ben Schulz <ben@firma.example>', 'Newsletter <news@shop.example>', 'Clara Wolf <clara@verein.example>']
const subjects = ['Rechnung März', 'Treffen am Freitag', 'Ihre Bestellung wurde versandt', 'Protokoll der Sitzung', 'Urlaubsfotos', 'Überweisung bestätigt', 'Einladung zum Sommerfest']

function message(i: number): string {
  const d = new Date(Date.UTC(2024, 0, 1) + i * 86400000 * 3)
  const html = i % 3 === 0
  const body = `Hallo,\r\n\r\ndies ist die Demo-Nachricht Nr. ${i}. Zahlungsziel 14 Tage, Kundennummer ${1000 + i}.\r\n\r\nViele Grüße`
  const head = [`From: ${people[i % people.length]}`, 'To: Demo Nutzer <demo@example.org>', `Subject: ${subjects[i % subjects.length]} (${i})`, `Date: ${d.toUTCString()}`, `Message-ID: <demo${i}@example.org>`, 'MIME-Version: 1.0']
  if (i % 4 === 1) {
    return [...head, 'Content-Type: multipart/mixed; boundary="xx"', '', '--xx', 'Content-Type: text/plain; charset=utf-8', '', body, '--xx',
      'Content-Type: text/plain; name="rechnung.txt"', `Content-Disposition: attachment; filename="rechnung-${i}.txt"`, '', `Rechnungsbetrag ${i * 7},00 EUR`, '--xx--', ''].join('\r\n')
  }
  if (html) {
    return [...head, 'Content-Type: text/html; charset=utf-8', '', `<h2 style="color:#1f6f8b">Demo ${i}</h2><p>${body.replace(/\r\n/g, '<br>')}</p><img src="https://example.org/tracker.png">`, ''].join('\r\n')
  }
  return [...head, 'Content-Type: text/plain; charset=utf-8', '', body, ''].join('\r\n')
}

async function main(): Promise<void> {
  const dataDir = process.argv[2]
  const src = join(dataDir, '..', 'demo-eml')
  for (const [folder, from, to] of [['INBOX', 0, 60], ['INBOX/Projekte', 60, 80], ['Gesendet', 80, 95]] as const) {
    mkdirSync(join(src, ...folder.split('/')), { recursive: true })
    for (let i = from; i < to; i++) writeFileSync(join(src, ...folder.split('/'), `${i}.eml`), message(i))
  }
  const archive = new Archive(dataDir)
  archive.store.setMeta('userName', 'Demo')
  const jobs = new JobRunner(archive, () => undefined)
  const id = archive.store.saveProfile({
    kind: 'archive', name: 'Demo-Dateien', config: {
      type: 'eml', path: src, includeSubdirs: true, readExportHeaders: true, folders: { mode: 'all', excludeSpecial: true, selected: [] },
      filter: { includeUnread: true, olderThan: { kind: 'none' } }, targetFolderName: 'Demo demo@example.org'
    }
  })
  console.log(await jobs.runArchiveProfile(archive.store.profile(id)!), archive.store.stats())
  archive.close()
}

void main()
