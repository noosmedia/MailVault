import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { isEventChannel, isInvokeChannel } from '../shared/channels'

contextBridge.exposeInMainWorld('mailvault', {
  invoke: (channel: string, ...args: unknown[]) => {
    if (!isInvokeChannel(channel)) return Promise.reject(new Error(`Unbekannter Kanal: ${String(channel)}`))
    return ipcRenderer.invoke(channel, ...args)
  },
  on: (channel: string, cb: (payload: unknown) => void) => {
    if (!isEventChannel(channel)) throw new Error(`Unbekannter Kanal: ${String(channel)}`)
    const listener = (_e: IpcRendererEvent, payload: unknown): void => cb(payload)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  },
  platform: process.platform
})
