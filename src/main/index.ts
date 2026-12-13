import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, shell, Tray, type IpcMainInvokeEvent } from 'electron'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, statfsSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import type {
  ArchiveProfileConfig, AttachmentIndexSettings, DashboardInfo, ExportProfileConfig, ImapConfig, ListQuery, MaintenanceInfo,
  Pop3Config, Profile, ResultStatus, Schedule, SearchQuery, SortField, UiSettings
} from '@shared/types'
import { UiStore, zoomFactor } from './ui'
import { nextRunAfter } from '@shared/schedule'
import type { InvokeChannel } from '@shared/channels'
import { keepForeignEntry } from './desktopEntry'
import { Archive } from './archive'
import { ProfileQueue } from './queue'
import { autodetect, PRESETS } from './autodetect'
import { JobRunner } from './jobs'
import { installSendmaPlugin, refreshSendmaPlugin, sendmaStatus, uninstallSendmaPlugin } from './sendmaPlugin'
import { compact, rebuildIndex, verifyIntegrity } from './maintenance'
import { dataDir, launcherPath } from './paths'
import { listDirFolders, outlookPstCandidates, windowsLiveMailDir } from './sources/files'
import { ImapWriter, listImapFolders, testImap } from './sources/imap'
import { discoverProfiles, listMozFolders } from './sources/mozilla'
import { listPstFolders } from './sources/pst'
import { testPop3 } from './sources/pop3'
import { safeName } from './exporters'
import { isRiskyAttachment, removeStaleTempFiles, removeTempFiles, writeTempFile } from './safety'
import { attachmentContent, messageDetail, printableHtml } from './viewer'

let win: BrowserWindow | null = null
let archive: Archive
let jobs: JobRunner
let queue: ProfileQueue
let tray: Tray | null = null
let ui: UiStore
let quitting = false
let pendingProfileRun: number | null = null

// Linux identifies the window by this name (Wayland app_id / X11 WM_CLASS) and takes the
// taskbar icon from the .desktop file of the same name, see installLinuxDesktopEntry().
const DESKTOP_ID = 'de.noos.mailvault'

// Smallest window in which every page still lays out correctly (see also #root in styles.css).
const MIN_W = 1024
const MIN_H = 680

function iconPath(): string {
  return app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(app.getAppPath(), 'build', 'icon.png')
}

// A portable app has no installer, so on Linux we keep a user-level desktop entry pointing
// at the current executable; without it GNOME/KDE show a generic icon in the taskbar.
function installLinuxDesktopEntry(): void {
  if (process.platform !== 'linux' || !app.isPackaged) return
  try {
    const share = process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share')
    const file = join(share, 'applications', `${DESKTOP_ID}.desktop`)
    const existing = existsSync(file) ? readFileSync(file, 'utf8') : null
    // Do not redirect the start menu to another archive (e.g. a test start of a second copy).
    if (keepForeignEntry(existing, launcherPath(), !!process.env.MAILVAULT_DATA, existsSync)) return
    const iconDir = join(share, 'icons', 'hicolor', '512x512', 'apps')
    const icon = join(iconDir, `${DESKTOP_ID}.png`)
    mkdirSync(iconDir, { recursive: true })
    copyFileSync(iconPath(), icon)
    const entry = [
      '[Desktop Entry]', 'Type=Application', 'Name=MailVault', 'Comment=Portables E-Mail-Archiv',
      `Exec="${launcherPath()}" %U`, `Icon=${icon}`, 'Terminal=false', 'Categories=Office;Email;', `StartupWMClass=${DESKTOP_ID}`, ''
    ].join('\n')
    mkdirSync(join(share, 'applications'), { recursive: true })
    if (existing !== entry) writeFileSync(file, entry)
  } catch {
    // desktop integration is best effort
  }
}

function showWindow(): void {
  if (!win) return createWindow()
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function backgroundEnabled(): boolean {
  return archive.isOpen && archive.store.getMeta('runInBackground') === '1'
}

function updateTray(): void {
  if (!backgroundEnabled()) {
    tray?.destroy()
    tray = null
    return
  }
  if (!tray) {
    tray = new Tray(nativeImage.createFromPath(iconPath()).resize({ width: 16, height: 16 }))
    tray.setToolTip('MailVault')
    tray.on('click', showWindow)
  }
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'MailVault öffnen', click: showWindow },
    { label: 'Alle Postfächer aktualisieren', click: () => queue.add(queue.refreshableIds()) },
    { type: 'separator' },
    { label: 'Beenden', click: () => { quitting = true; app.quit() } }
  ]))
}

function sendJobState(): void {
  win?.webContents.send('job:progress', { ...jobs.state, queued: queue.names })
}

function profileArg(argv: string[]): number | null {
  const a = argv.find((x) => x.startsWith('--run-profile='))
  return a ? Number(a.split('=')[1]) || null : null
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1240,
    height: 860,
    minWidth: MIN_W,
    minHeight: MIN_H,
    title: 'MailVault',
    icon: iconPath(),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#15191e' : '#eef0f3',
    autoHideMenuBar: true,
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, sandbox: true, nodeIntegration: false }
  })
  // Chromium can remember a previous zoom for file:// independently of this archive.
  win.webContents.on('dom-ready', () => win?.webContents.setZoomFactor(zoomFactor(ui.get().scale)))
  // Some Linux window managers (notably on Wayland) ignore minWidth/minHeight; snap back.
  win.on('resize', () => {
    if (!win || win.isMaximized() || win.isFullScreen()) return
    const [w, h] = win.getSize()
    if (w < MIN_W || h < MIN_H) win.setSize(Math.max(w, MIN_W), Math.max(h, MIN_H))
  })
  win.on('close', (e) => {
    if (!quitting && backgroundEnabled()) {
      e.preventDefault()
      win?.hide()
    }
  })
  win.on('closed', () => {
    win = null
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win?.webContents.getURL()) e.preventDefault()
  })
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

function handle<A extends unknown[], R>(channel: InvokeChannel, fn: (...args: A) => R | Promise<R>): void {
  ipcMain.handle(channel, (_e: IpcMainInvokeEvent, ...args: unknown[]) => fn(...(args as A)))
}


function startPendingProfile(): void {
  if (pendingProfileRun && archive.isOpen) {
    queue.add([pendingProfileRun])
    pendingProfileRun = null
  }
}

// Maintenance and ad-hoc exports run directly; they must not silently fail while busy.
function startJob(...args: Parameters<JobRunner['run']>): void {
  if (jobs.busy) throw new Error('Bitte warten, bis die laufende Aufgabe beendet ist')
  void jobs.run(...args).catch(() => undefined)
}

function desktopShortcut(p: Profile): string {
  const desktop = app.getPath('desktop')
  const name = safeName(`MailVault – ${p.name}`)
  const exe = launcherPath()
  if (process.platform === 'win32') {
    const file = join(desktop, `${name}.lnk`)
    if (!shell.writeShortcutLink(file, { target: exe, args: `--run-profile=${p.id}`, description: `MailVault-Profil ${p.name} starten` })) throw new Error('Verknüpfung konnte nicht erstellt werden')
    return file
  }
  if (process.platform === 'darwin') {
    const appPath = exe.includes('.app/') ? exe.slice(0, exe.indexOf('.app/') + 4) : exe
    const file = join(desktop, `${name}.command`)
    writeFileSync(file, `#!/bin/sh\nopen -a "${appPath}" --args --run-profile=${p.id}\n`)
    chmodSync(file, 0o755)
    return file
  }
  const file = join(desktop, `${name}.desktop`)
  writeFileSync(file, `[Desktop Entry]\nType=Application\nName=${name}\nExec="${exe}" --run-profile=${p.id}\nTerminal=false\n`)
  chmodSync(file, 0o755)
  return file
}

// Plugin files for Sendma, built by tools/build-sendma-plugin.mjs (inside app.asar when packaged).
function pluginSource(): string {
  return join(app.getAppPath(), 'out', 'sendma-plugin')
}

// Keeps an installed Sendma plugin up to date (version, archive key) whenever the archive is open.
function refreshPlugin(): void {
  try {
    refreshSendmaPlugin(pluginSource(), archive, app.getVersion())
  } catch (e) {
    console.error('Sendma-Plugin', e)
  }
}

function registerIpc(): void {
  // ---- app / lock ----
  handle('app:status', () => ({ locked: !archive.isOpen, protected: archive.keys.isProtected, dataDir: archive.dir, version: app.getVersion() }))
  handle('app:unlock', (pw: string) => {
    const ok = archive.unlock(pw)
    if (ok) {
      refreshPlugin()
      updateTray()
      startPendingProfile()
      queue.tick()
    }
    return ok
  })
  handle('dashboard', (): DashboardInfo => {
    const s = archive.store.stats()
    let diskFree = 0
    let diskTotal = 0
    try {
      const fs = statfsSync(archive.dir)
      diskFree = fs.bavail * fs.bsize
      diskTotal = fs.blocks * fs.bsize
    } catch {
      // not available on every file system
    }
    const idx = archive.indexSettings()
    return {
      userName: archive.store.getMeta('userName'), version: app.getVersion(), messageCount: s.messages, archiveBytes: s.rawBytes, dataDir: archive.dir,
      diskFree, diskTotal, attachmentIndexConfigured: idx.text || idx.pdf || idx.office97 || idx.officeXml || idx.openDocument || !!idx.other.trim(),
      passwordProtected: archive.keys.isProtected, hostName: hostname()
    }
  })
  handle('settings:userName', (name: string) => archive.store.setMeta('userName', name))

  // ---- mail programs: plugin for Sendma (see sendmaPlugin.ts) ----
  handle('clients:list', () => [sendmaStatus(app.getVersion())])
  handle('clients:install', (id: string) => {
    if (id !== 'sendma') throw new Error('Unbekanntes Mailprogramm')
    installSendmaPlugin(pluginSource(), archive, app.getVersion())
    return [sendmaStatus(app.getVersion())]
  })
  handle('clients:uninstall', (id: string) => {
    if (id !== 'sendma') throw new Error('Unbekanntes Mailprogramm')
    uninstallSendmaPlugin()
    return [sendmaStatus(app.getVersion())]
  })

  // ---- appearance ----
  handle('ui:get', () => ui.get())
  handle('ui:set', (patch: Partial<UiSettings>) => {
    const s = ui.set(patch)
    nativeTheme.themeSource = s.theme
    if (patch.scale !== undefined) win?.webContents.setZoomFactor(zoomFactor(s.scale))
    return s
  })
  handle('ui:pickHero', async () => {
    const r = await dialog.showOpenDialog(win!, { title: 'Hintergrundbild wählen', properties: ['openFile'], filters: [{ name: 'Bilder', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }] })
    return r.canceled ? null : ui.setHeroImage(r.filePaths[0])
  })
  handle('ui:clearHero', () => ui.clearHeroImage())
  handle('ui:heroImage', () => ui.heroImageDataUrl())

  // ---- folders ----
  handle('folders:tree', () => archive.store.folderTree())
  handle('folders:create', (parent: number, name: string) => archive.store.childFolder(parent, name))
  handle('folders:rename', (id: number, name: string) => archive.store.renameFolder(id, name))
  handle('folders:move', (id: number, parent: number) => archive.store.moveFolder(id, parent))
  handle('folders:delete', (id: number) => archive.store.deleteFolder(id))

  // ---- messages ----
  handle('messages:list', (q: ListQuery) => archive.store.list(q))
  handle('messages:get', (id: number) => messageDetail(archive.store, id))
  handle('messages:source', (id: number) => archive.store.rawMessage(id).toString('utf8'))
  handle('messages:delete', (ids: number[]) => archive.store.deleteMessages(ids))
  handle('messages:move', (ids: number[], folder: number) => archive.store.moveMessages(ids, folder))
  handle('messages:saveAs', async (id: number) => {
    const row = archive.store.messageRow(id)
    const r = await dialog.showSaveDialog(win!, { defaultPath: `${safeName(String(row?.subject ?? 'Nachricht'))}.eml`, filters: [{ name: 'E-Mail (EML)', extensions: ['eml'] }] })
    if (r.canceled || !r.filePath) return false
    await writeFile(r.filePath, archive.store.rawMessage(id))
    return true
  })
  handle('messages:saveAttachment', async (id: number, index: number) => {
    const a = await attachmentContent(archive.store, id, index)
    const r = await dialog.showSaveDialog(win!, { defaultPath: safeName(a.filename, 150) })
    if (r.canceled || !r.filePath) return false
    await writeFile(r.filePath, a.content)
    return true
  })
  handle('messages:openAttachment', async (id: number, index: number) => {
    const a = await attachmentContent(archive.store, id, index)
    if (isRiskyAttachment(a.filename)) {
      const r = await dialog.showMessageBox(win!, {
        type: 'warning',
        title: 'Möglicherweise gefährlicher Anhang',
        message: `„${a.filename}“ kann beim Öffnen ein Programm ausführen.`,
        detail: 'Dateien dieses Typs (Programme, Skripte, Verknüpfungen, Installationspakete oder Office-Dateien mit Makros) können Ihren Computer beschädigen oder Daten stehlen. Öffnen Sie den Anhang nur, wenn Sie den Absender kennen und den Anhang erwartet haben.',
        buttons: ['Abbrechen', 'Trotzdem öffnen'],
        defaultId: 0,
        cancelId: 0,
        noLink: true
      })
      if (r.response !== 1) return
    }
    const err = await shell.openPath(await writeTempFile(a.filename, a.content))
    if (err) throw new Error(err)
  })
  handle('messages:openDefault', async (id: number) => {
    const row = archive.store.messageRow(id)
    const err = await shell.openPath(await writeTempFile(`${String(row?.subject ?? 'Nachricht')}.eml`, archive.store.rawMessage(id)))
    if (err) throw new Error(err)
  })
  handle('messages:print', async (id: number) => {
    const html = await printableHtml(archive.store, id)
    const pw = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } })
    await pw.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    await new Promise<void>((resolve) => pw.webContents.print({}, () => resolve()))
    pw.destroy()
  })
  handle('messages:sendToImap', async (ids: number[], profileId: number) => {
    const p = archive.store.profile(profileId)
    const imap = (p?.config as ArchiveProfileConfig | ExportProfileConfig | undefined)?.imap
    if (!imap) throw new Error('Das gewählte Profil hat kein IMAP-Postfach')
    const w = await ImapWriter.open(imap)
    try {
      for (const id of ids) await w.append(['INBOX'], archive.store.rawMessage(id), Number(archive.store.messageRow(id)?.date ?? Date.now()))
    } finally {
      await w.close()
    }
  })

  // ---- search ----
  handle('search:run', (q: SearchQuery, sort: SortField, desc: boolean, offset: number, limit: number) => archive.store.search(q, sort, desc, limit, offset))
  handle('searchFolders:list', () => archive.store.searchFolders())
  handle('searchFolders:save', (name: string, q: SearchQuery, id?: number) => archive.store.saveSearchFolder(name, q, id))
  handle('searchFolders:delete', (id: number) => archive.store.deleteSearchFolder(id))

  // ---- profiles / jobs ----
  handle('profiles:list', (kind: Profile['kind']) => archive.store.profiles(kind))
  handle('profiles:save', (p: Omit<Profile, 'id' | 'lastRun' | 'lastResult'> & { id?: number }) => archive.store.saveProfile(p))
  handle('profiles:delete', (id: number) => archive.store.deleteProfile(id))
  handle('profiles:rename', (id: number, name: string) => archive.store.renameProfile(id, name))
  handle('profiles:duplicate', (id: number) => {
    const p = archive.store.profile(id)
    if (!p) throw new Error('Profil nicht gefunden')
    return archive.store.saveProfile({ kind: p.kind, name: `${p.name} (Kopie)`, config: p.config })
  })
  handle('profiles:run', (id: number) => queue.add([id]))
  handle('profiles:runAll', () => {
    const ids = queue.refreshableIds()
    if (!ids.length) throw new Error('Es gibt noch kein Postfach-Profil (IMAP, POP3, Thunderbird, SeaMonkey oder Windows Live Mail).')
    return queue.add(ids)
  })
  handle('profiles:schedule', (id: number, s: Schedule | null) => {
    const next = s ? nextRunAfter(s, Date.now()) : null
    archive.store.setSchedule(id, s, next)
    return next
  })
  handle('schedule:all', () => queue.allSchedule())
  handle('schedule:all:set', (s: Schedule | null) => queue.setAllSchedule(s))
  handle('profiles:shortcut', (id: number) => desktopShortcut(archive.store.profile(id)!))
  handle('export:adhoc', (cfg: ExportProfileConfig, name: string) => {
    startJob(name, 'export', null, (signal, log, progress, count) => jobs.exportMessages(cfg, signal, log, progress, count))
  })
  handle('settings:background', (on?: boolean) => {
    if (on !== undefined) {
      archive.store.setMeta('runInBackground', on ? '1' : '0')
      updateTray()
    }
    return archive.store.getMeta('runInBackground') === '1'
  })
  handle('find:start', (text: string, forward: boolean = true) => {
    if (text) win?.webContents.findInPage(text, { forward, findNext: true })
  })
  handle('find:stop', () => win?.webContents.stopFindInPage('clearSelection'))
  handle('job:state', () => jobs.state)
  handle('job:cancel', () => {
    queue.clear()
    jobs.cancel()
  })

  // ---- results ----
  handle('results:list', (f: { from: number; to: number; profileId: number | null; status: ResultStatus | 'all' }) => archive.store.results(f))
  handle('results:retention', (days?: number) => {
    if (days !== undefined) archive.store.setMeta('resultRetentionDays', String(days))
    return Number(archive.store.getMeta('resultRetentionDays', '90'))
  })

  // ---- sources ----
  handle('sources:presets', () => PRESETS)
  handle('sources:autodetect', (email: string) => autodetect(email))
  handle('sources:discover', (appName: 'thunderbird' | 'seamonkey') => discoverProfiles(appName))
  handle('sources:defaults', () => ({ wlm: windowsLiveMailDir(), pstDirs: outlookPstCandidates() }))
  handle('sources:test', (type: 'imap' | 'pop3', cfg: ImapConfig | Pop3Config) => (type === 'imap' ? testImap(cfg as ImapConfig) : testPop3(cfg as Pop3Config)))
  handle('sources:folders', async (cfg: ArchiveProfileConfig) => {
    switch (cfg.type) {
      case 'imap': return listImapFolders(cfg.imap!)
      case 'thunderbird':
      case 'seamonkey': return listMozFolders(cfg.path!)
      case 'pst': return listPstFolders(cfg.path!)
      case 'eml':
      case 'wlm': return listDirFolders(cfg.path!)
      default: return []
    }
  })
  handle('dialog:openDir', async (title?: string) => {
    const r = await dialog.showOpenDialog(win!, { title, properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : r.filePaths[0]
  })
  handle('dialog:openFile', async (filters: { name: string; extensions: string[] }[], defaultPath?: string) => {
    const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters, defaultPath })
    return r.canceled ? null : r.filePaths[0]
  })

  // ---- maintenance ----
  handle('maint:info', (): MaintenanceInfo => {
    let dbBytes = 0
    try {
      const r = archive.store.db.prepare('SELECT page_count * page_size AS b FROM pragma_page_count(), pragma_page_size()').get() as { b: number }
      dbBytes = Number(r.b)
    } catch {
      // ignore
    }
    return {
      dataDir: archive.dir, dbBytes, indexState: jobs.busy && jobs.state.name === 'Suchindex neu aufbauen' ? 'rebuilding' : 'ok',
      attachmentIndex: archive.indexSettings(), resultRetentionDays: Number(archive.store.getMeta('resultRetentionDays', '90'))
    }
  })
  handle('maint:setIndex', (s: AttachmentIndexSettings) => archive.store.setMeta('attachmentIndex', JSON.stringify(s)))
  handle('maint:showDir', () => shell.openPath(archive.dir))
  handle('maint:rebuild', () => startJob('Suchindex neu aufbauen', 'maintenance', null, (s, l, p) => rebuildIndex(archive, s, l, p)))
  handle('maint:compact', () => startJob('Ungenutzten Speicherplatz freigeben', 'maintenance', null, (_s, l, p) => compact(archive, l, p)))
  handle('maint:verify', () => startJob('Datenintegrität prüfen', 'maintenance', null, (s, l, p) => verifyIntegrity(archive, s, l, p)))
  handle('backup:run', (target: string) => {
    if (jobs.busy) throw new Error('Bitte warten, bis die laufende Aufgabe beendet ist')
    return archive.backupTo(target)
  })
  handle('backup:restore', (source: string) => {
    if (jobs.busy) throw new Error('Bitte warten, bis die laufende Aufgabe beendet ist')
    queue.clear()
    archive.restoreFrom(source)
    refreshPlugin()
    updateTray()
    return { locked: !archive.isOpen }
  })

  // ---- password ----
  // Setting or changing: when a password exists, the current one must be given (checked here,
  // not only in the dialog). The master key is replaced, see Archive.changePassword.
  handle('password:set', (pw: string, current?: string) => {
    if (jobs.busy) throw new Error('Während eine Archivierung oder ein Export läuft, kann das Kennwort nicht geändert werden.')
    archive.changePassword(pw, current)
    refreshPlugin()
  })
  handle('password:remove', (current: string) => {
    if (!archive.keys.verifyPassword(current)) throw new Error('Das aktuelle Kennwort ist falsch')
    archive.keys.removePassword()
    refreshPlugin()
  })
}

// Match the desktop entry even when started directly via Electron on X11.
if (process.platform === 'linux') {
  app.setDesktopName(`${DESKTOP_ID}.desktop`)
  app.commandLine.appendSwitch('class', DESKTOP_ID)
}
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  pendingProfileRun = profileArg(process.argv)
  app.on('second-instance', (_e, argv) => {
    const id = profileArg(argv)
    if (id) {
      pendingProfileRun = id
      startPendingProfile()
    }
    showWindow()
  })
  void app.whenReady().then(() => {
    installLinuxDesktopEntry()
    removeStaleTempFiles()
    archive = new Archive(dataDir())
    ui = new UiStore(archive.dir)
    nativeTheme.themeSource = ui.get().theme
    jobs = new JobRunner(archive, (p) => {
      win?.webContents.send('job:progress', { ...p, queued: queue.names })
      if (!p.running) setTimeout(() => void queue.pump(), 0)
    })
    queue = new ProfileQueue(archive, jobs, () => {
      if (jobs.busy) sendJobState()
    })
    registerIpc()
    createWindow()
    refreshPlugin()
    updateTray()
    win!.webContents.once('did-finish-load', () => {
      startPendingProfile()
      queue.tick()
    })
    setInterval(() => queue.tick(), 30_000)
  })
  app.on('before-quit', () => {
    quitting = true
  })
  app.on('will-quit', () => {
    removeTempFiles()
  })
  app.on('window-all-closed', () => {
    archive?.close()
    app.quit()
  })
}
