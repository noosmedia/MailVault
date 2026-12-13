// Run with Electron. Its SVG renderer keeps the desktop artwork in sync with the UI.
const { app, BrowserWindow } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

async function render() {
  const root = join(__dirname, '..')
  const svg = readFileSync(join(root, 'src/renderer/src/mailvault.svg')).toString('base64')
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
  await win.loadURL('about:blank')
  const data = await win.webContents.executeJavaScript(`(async () => {
    const img = new Image()
    img.src = 'data:image/svg+xml;base64,${svg}'
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 512
    canvas.getContext('2d').drawImage(img, 0, 0, 512, 512)
    return canvas.toDataURL('image/png').split(',')[1]
  })()`)
  writeFileSync(join(root, 'build/icon.png'), Buffer.from(data, 'base64'))
}

app.whenReady().then(render).then(() => app.quit(), err => {
  console.error(err)
  app.exit(1)
})
