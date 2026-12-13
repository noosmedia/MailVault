// Add-in file for Sendma. MailVault never installs anything into Sendma: it only hands out one file
// that the user adds in Sendma (Einstellungen → Plugins → „Plugin hinzufügen …“) and can remove there
// again. The file holds the plugin files built by tools/build-sendma-plugin.mjs plus setup.json with
// the folder of this archive as a suggestion. It contains no key and no password: for a protected
// archive the plugin asks once for the MailVault password in Sendma.
// No Electron imports here, so this can be tested with plain Node.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const ADDIN_FORMAT = 'sendma-plugin'
export const ADDIN_EXTENSION = 'sendma-plugin'

export interface AddinFile {
  format: typeof ADDIN_FORMAT
  formatVersion: 1
  id: string
  name: string
  version: string
  files: Record<string, string> // file name → base64
}

export function buildAddinFile(source: string, dataDir: string): Buffer {
  const meta = JSON.parse(readFileSync(join(source, 'plugin.json'), 'utf8')) as { id: string; name: string; version: string }
  const files: Record<string, string> = {}
  for (const name of readdirSync(source)) {
    if (name === 'setup.json' || !statSync(join(source, name)).isFile()) continue
    files[name] = readFileSync(join(source, name)).toString('base64')
  }
  files['setup.json'] = Buffer.from(JSON.stringify({ dataDir }, null, 2)).toString('base64')
  const addin: AddinFile = { format: ADDIN_FORMAT, formatVersion: 1, id: meta.id, name: meta.name, version: meta.version, files }
  return Buffer.from(JSON.stringify(addin))
}
