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
  setNativeTheme: (theme: 'system' | 'light' | 'dark'): Promise<{ dark: boolean }> =>
    ipcRenderer.invoke('lifeos:set-native-theme', theme),
  openSignedInWindow: (url?: string, listUrl?: string): Promise<void> => ipcRenderer.invoke('lifeos:open-signed-in', url, listUrl),
  onSignedPage: (callback: (payload: SignedPagePayload) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: SignedPagePayload) => callback(payload)
    ipcRenderer.on('lifeos:signed-page', listener)
    return () => ipcRenderer.removeListener('lifeos:signed-page', listener)
  },
  takeSignedPage: (): Promise<SignedPagePayload | null> => ipcRenderer.invoke('lifeos:take-signed-page'),
  forgetSignedPage: (): Promise<void> => ipcRenderer.invoke('lifeos:forget-signed-page'),
  clearSignedInSession: (): Promise<void> => ipcRenderer.invoke('lifeos:clear-signed-in-session'),
  signedInNavigate: (url: string): Promise<void> => ipcRenderer.invoke('lifeos:signed-in-navigate', url),
  signedInBack: (): Promise<void> => ipcRenderer.invoke('lifeos:signed-in-back'),
  signedInForward: (): Promise<void> => ipcRenderer.invoke('lifeos:signed-in-forward'),
  signedInRead: (): Promise<void> => ipcRenderer.invoke('lifeos:signed-in-read'),
  signedInLogout: (): Promise<void> => ipcRenderer.invoke('lifeos:signed-in-logout'),
  saveSchoolLogin: (username: string, password: string): Promise<{ saved: boolean }> =>
    ipcRenderer.invoke('lifeos:school-login-save', { username, password }),
  schoolLoginSaved: (): Promise<boolean> => ipcRenderer.invoke('lifeos:school-login-saved'),
  clearSchoolLogin: (): Promise<void> => ipcRenderer.invoke('lifeos:school-login-clear'),
  saveSchoolPage: (url: string, username: string, password: string): Promise<{ saved: boolean }> =>
    ipcRenderer.invoke('lifeos:save-school-page', { url, username, password }),
  forgetSchoolPage: (url: string): Promise<void> => ipcRenderer.invoke('lifeos:forget-school-page', url),
  refreshSignedPages: (url?: string): Promise<string> => ipcRenderer.invoke('lifeos:refresh-signed-pages', url),
  prepareSecretaryAnswer: (question: string): Promise<void> => ipcRenderer.invoke('lifeos:prepare-secretary-answer', question),
  onInformationChanged: (callback: () => void): (() => void) => {
    const listener = () => callback()
    ipcRenderer.on('lifeos:information-changed', listener)
    return () => ipcRenderer.removeListener('lifeos:information-changed', listener)
  },
  onSignedInLocation: (callback: (url: string) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, url: string) => callback(url)
    ipcRenderer.on('lifeos:signed-in-location', listener)
    return () => ipcRenderer.removeListener('lifeos:signed-in-location', listener)
  },
  onSignedInStatus: (callback: (text: string) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, text: string) => callback(text)
    ipcRenderer.on('lifeos:signed-in-status', listener)
    return () => ipcRenderer.removeListener('lifeos:signed-in-status', listener)
  },
}

type SignedPagePayload = {
  pageUrl: string
  pageTitle: string
  items: { title: string; url: string }[]
  error: string | null
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('lifeos', api)
}
