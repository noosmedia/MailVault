// Builds the MailVault plugin for Sendma into out/sendma-plugin (server.mjs, client.js, style.css,
// plugin.json). The server part bundles everything it needs, so the plugin does not depend on
// Sendma's or MailVault's node_modules. MailVault packs this folder into one add-in file that the user
// adds in Sendma (Einstellungen → Plugins).
import { build } from 'esbuild'
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const src = join(root, 'src', 'sendma-plugin')
const out = join(root, 'out', 'sendma-plugin')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
await build({
  entryPoints: [join(src, 'server.ts')],
  outfile: join(out, 'server.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  alias: { '@shared': join(root, 'src', 'shared') },
  // bundled CommonJS packages call require() for Node's own modules
  banner: { js: "import { createRequire as __mvRequire } from 'node:module'; const require = __mvRequire(import.meta.url);" },
  logLevel: 'warning'
})
copyFileSync(join(src, 'client.js'), join(out, 'client.js'))
copyFileSync(join(src, 'style.css'), join(out, 'style.css'))
writeFileSync(join(out, 'plugin.json'), JSON.stringify({
  id: 'mailvault',
  name: 'MailVault',
  version,
  description: 'Zeigt das MailVault-Archiv in Sendma: suchen, lesen, antworten, weiterleiten und E-Mails zurücklegen.',
  server: 'server.mjs',
  client: 'client.js',
  style: 'style.css'
}, null, 2))
console.log(`Sendma-Plugin ${version} gebaut: ${out}`)
