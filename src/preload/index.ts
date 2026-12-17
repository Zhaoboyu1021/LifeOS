import { contextBridge, ipcRenderer } from 'electron'

export type LifeOsSession = {
  baseUrl: string
  token: string
}

const api = {
  getSession: (): Promise<LifeOsSession> => ipcRenderer.invoke('lifeos:get-session'),
  saveModelKey: (apiKey: string): Promise<{ saved: boolean }> => ipcRenderer.invoke('lifeos:save-model-key', apiKey),
  clearModelKey: (): Promise<{ saved: boolean }> => ipcRenderer.invoke('lifeos:clear-model-key'),
  hasModelKey: (): Promise<boolean> => ipcRenderer.invoke('lifeos:has-model-key'),
  setOpenAtLogin: (enabled: boolean): Promise<{ applied: boolean; openAtLogin: boolean; status: string }> =>
    ipcRenderer.invoke('lifeos:set-open-at-login', enabled),
  getDataDir: (): Promise<string> => ipcRenderer.invoke('lifeos:get-data-dir'),
  pickBackground: (): Promise<{ name: string; type: string; bytes: Uint8Array } | { error: string } | null> =>
    ipcRenderer.invoke('lifeos:pick-background'),
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('lifeos', api)
}
