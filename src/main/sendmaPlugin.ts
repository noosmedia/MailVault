// Installs the MailVault plugin into Sendma.
// Sendma loads plugins from <Sendma config>/plugins/<id>; without the plugin Sendma knows nothing
// about MailVault. The plugin opens the archive itself, so MailVault does not have to run: the
// master key is handed over once, encrypted with Sendma's own key (the same way Sendma stores its
// mail passwords). No Electron imports here, so this can be tested with plain Node.
import { createCipheriv, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { MailClientInfo } from '@shared/types'
import type { Archive } from './archive'

export const PLUGIN_ID = 'mailvault'

export function sendmaConfigDir(): string {
  return process.env.SENDMA_CONFIG || join(homedir(), '.config', 'sendma')
}

const pluginDir = (cfg: string): string => join(cfg, 'plugins', PLUGIN_ID)
const dataDir = (cfg: string): string => join(cfg, 'plugin-data', PLUGIN_ID)

function writePrivate(file: string, content: string | Buffer): void {
  writeFileSync(file, content, { mode: 0o600 })
  try {
    chmodSync(file, 0o600)
  } catch {
    // not supported on every file system
  }
}

// Sendma's format for secrets (server/secrets.js): base64(iv 12 | tag 16 | ciphertext), AES-256-GCM
// with the 32-byte key in secret.key. Sendma creates the key file on its first start; if it does
// not exist yet, it is created here in the same way.
function sendmaEncrypt(cfg: string, text: string): string {
  const file = join(cfg, 'secret.key')
  let key: Buffer
  try {
    key = readFileSync(file)
  } catch {
    key = Buffer.alloc(0)
  }
  if (key.length < 32) {
    mkdirSync(cfg, { recursive: true, mode: 0o700 })
    key = randomBytes(32)
    writePrivate(file, key)
  }
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key.subarray(0, 32), iv)
  const ct = Buffer.concat([c.update(text, 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64')
}

function installedVersion(cfg: string): string | null {
  try {
    return String((JSON.parse(readFileSync(join(pluginDir(cfg), 'plugin.json'), 'utf8')) as { version?: string }).version ?? '') || null
  } catch {
    return null
  }
}

export function sendmaStatus(appVersion: string): MailClientInfo {
  const cfg = sendmaConfigDir()
  const version = installedVersion(cfg)
  return {
    id: 'sendma',
    name: 'Sendma',
    installed: existsSync(cfg),
    pluginInstalled: version !== null,
    pluginVersion: version,
    upToDate: version === appVersion,
    pluginDir: pluginDir(cfg)
  }
}

// Writes the archive location and the (encrypted) master key for the plugin.
export function writePluginConfig(archive: Archive, appVersion: string): void {
  const cfg = sendmaConfigDir()
  const dir = dataDir(cfg)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, 'config.json')
  const conf: Record<string, unknown> = { dataDir: archive.dir, mailvaultVersion: appVersion }
  if (archive.keys.isProtected) {
    conf.keyId = archive.keys.keyId
    conf.key = sendmaEncrypt(cfg, archive.keys.exportKey().toString('base64'))
  }
  writePrivate(file, JSON.stringify(conf, null, 2))
}

// Copies the plugin files (from out/sendma-plugin) into Sendma. The folder is swapped in one step,
// so Sendma never sees a half-written plugin. Settings of the plugin (plugin-data) are kept.
export function installSendmaPlugin(source: string, archive: Archive, appVersion: string): void {
  if (!existsSync(join(source, 'plugin.json'))) throw new Error('Die Plugin-Dateien fehlen in dieser MailVault-Version.')
  const cfg = sendmaConfigDir()
  const plugins = join(cfg, 'plugins')
  mkdirSync(plugins, { recursive: true, mode: 0o700 })
  writePluginConfig(archive, appVersion)
  const tmp = join(plugins, `.${PLUGIN_ID}-${process.pid}-${Date.now()}`)
  mkdirSync(tmp, { recursive: true })
  try {
    for (const f of readdirSync(source)) writeFileSync(join(tmp, f), readFileSync(join(source, f)))
    const target = pluginDir(cfg)
    const old = `${tmp}-alt`
    if (existsSync(target)) renameSync(target, old)
    renameSync(tmp, target)
    rmSync(old, { recursive: true, force: true })
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true })
    throw e
  }
}

// Removes the plugin and its data (including the handed-over key) from Sendma.
export function uninstallSendmaPlugin(): void {
  const cfg = sendmaConfigDir()
  rmSync(pluginDir(cfg), { recursive: true, force: true })
  rmSync(dataDir(cfg), { recursive: true, force: true })
}

// Called whenever MailVault has the archive open (start, unlock, password change): updates the
// plugin to this MailVault version and renews the handed-over key if it changed.
export function refreshSendmaPlugin(source: string, archive: Archive, appVersion: string): void {
  const cfg = sendmaConfigDir()
  const version = installedVersion(cfg)
  if (version === null || !archive.isOpen) return
  if (version !== appVersion && existsSync(join(source, 'plugin.json'))) {
    installSendmaPlugin(source, archive, appVersion)
    return
  }
  let conf: { dataDir?: string; keyId?: string } | null = null
  try {
    conf = JSON.parse(readFileSync(join(dataDir(cfg), 'config.json'), 'utf8')) as { dataDir?: string; keyId?: string }
  } catch {
    conf = null
  }
  const wantKey = archive.keys.isProtected ? archive.keys.keyId : undefined
  if (!conf || conf.dataDir !== archive.dir || conf.keyId !== wantKey) writePluginConfig(archive, appVersion)
}
