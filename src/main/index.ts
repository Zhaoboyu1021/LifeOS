import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, safeStorage, shell, Tray, type OpenDialogOptions } from 'electron'
import { clearSchoolLogin, forgetSchoolPage, saveSchoolLogin, saveSchoolPage, schoolLoginSaved, schoolPages, setSchoolLoginDirectory } from './school-login'
import {
  backSignedIn,
  clearSignedInSession,
  forgetSignedPage,
  forwardSignedIn,
  isSignedInToolbar,
  navigateSignedIn,
  openSignedInWindow,
  pageAddress,
  readSignedIn,
  readNoticeExcerpt,
  readSignedPage,
  setSignedPageDelivery,
  takeSignedPage,
  type SignedPagePayload,
} from './signed-in-window'
import { randomBytes } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { chmod, mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'

const isolatedData = process.env.LIFEOS_USER_DATA
if (isolatedData) {
  app.setPath('userData', isolatedData)
} else if (app.isPackaged) {
  app.setPath('userData', path.join(app.getPath('appData'), 'lifeos'))
}

const debugPort = process.env.LIFEOS_REMOTE_DEBUGGING_PORT
if (debugPort && /^\d+$/.test(debugPort)) {
  app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1')
  app.commandLine.appendSwitch('remote-debugging-port', debugPort)
}

const token = randomBytes(32).toString('hex')
const pythonPath = process.env.LIFEOS_PYTHON ?? '/opt/anaconda3/envs/lifeos/bin/python'
const trayIconData =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAKUlEQVR42mNgGGzgP5EYrwEMWBT9x8GmjQFU8QLZakYNGCwGUJQO6A8AFkAzzdgY8aYAAAAASUVORK5CYII='

let mainWindow: BrowserWindow | null = null
let backend: ChildProcess | null = null
let tray: Tray | null = null
let baseUrl = ''
let dataDir = ''
let quitting = false
let pollTimer: NodeJS.Timeout | null = null
let signedRefreshTimer: NodeJS.Timeout | null = null
let signedRefreshLock: Promise<void> | null = null

function authHeaders(): HeadersInit {
  return { Authorization: `Bearer ${token}` }
}

function notifyInformation(): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('lifeos:information-changed')
}

async function writeSigned(payload: SignedPagePayload, fallbackUrl: string): Promise<number> {
  if (!baseUrl) return 0
  const pageUrl = payload.pageUrl || fallbackUrl
  if (payload.items.length > 0) {
    const response = await fetch(`${baseUrl}/api/v1/information/signed-pages`, {
      method: 'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        page_url: pageUrl,
        page_title: payload.pageTitle,
        items: payload.items.map((item) => ({ title: item.title, url: item.url, published_at: item.publishedAt })),
      }),
    })
    return response.ok ? payload.items.length : 0
  }
  if (payload.error && pageUrl) {
    await fetch(`${baseUrl}/api/v1/information/signed-pages/failure`, {
      method: 'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ page_url: pageUrl, message: payload.error }),
    }).catch(() => undefined)
  }
  return 0
}

async function signedTargets(only?: string): Promise<string[]> {
  if (only) {
    const address = pageAddress(only)
    return address ? [address] : []
  }
  const saved = await schoolPages().catch(() => [])
  let endpoints: string[] = []
  if (baseUrl) {
    try {
      const response = await fetch(`${baseUrl}/api/v1/sources`, { headers: authHeaders() })
      if (response.ok) {
        const body = (await response.json()) as { items?: { endpoint?: unknown; config?: { kind?: unknown } }[] }
        endpoints = (body.items ?? [])
          .filter((item) => item.config?.kind === 'signed-in' && typeof item.endpoint === 'string')
          .map((item) => item.endpoint as string)
      }
    } catch {
      endpoints = []
    }
  }
  const unique = new Set<string>()
  for (const value of [...saved, ...endpoints]) {
    const address = pageAddress(value)
    if (address) unique.add(address)
  }
  return [...unique]
}

async function runSignedRefresh(only?: string): Promise<string> {
  if (!baseUrl) return '后端尚未就绪'
  if (signedRefreshLock) return '正在刷新学校页面'
  let release: () => void = () => undefined
  signedRefreshLock = new Promise((resolve) => {
    release = resolve
  })
  try {
    const urls = await signedTargets(only)
    if (urls.length === 0) return only ? '只刷新公开的 http 或 https 网页' : '还没有要自动刷新的学校页面'
    let count = 0
    const errors: string[] = []
    for (const url of urls) {
      const payload = await readSignedPage(url)
      count += await writeSigned(payload, url)
      if (payload.items.length === 0 && payload.error) errors.push(payload.error)
    }
    notifyInformation()
    if (count > 0) return `已放入 ${count} 条资讯`
    const failed = errors.find((item) => item.includes('没有打开') || item.includes('登录') || item.includes('验证码') || item.includes('代填') || item.includes('账号'))
    return failed ?? '这个页面里没有读出通知标题，原来的条目还在'
  } catch {
    return '这次没有刷新学校页面，原来的条目还在'
  } finally {
    release()
    signedRefreshLock = null
  }
}

async function prepareSecretaryAnswer(question: string): Promise<void> {
  if (!baseUrl) return
  const text = question.trim().slice(0, 4000)
  if (!text) return
  if (signedRefreshLock) await signedRefreshLock
  let release: () => void = () => undefined
  signedRefreshLock = new Promise((resolve) => {
    release = resolve
  })
  try {
    const response = await fetch(`${baseUrl}/api/v1/assistant/notice-excerpts`, {
      method: 'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: text }),
    })
    if (!response.ok) return
    const body = (await response.json()) as { items?: { id?: unknown; url?: unknown; list_url?: unknown }[] }
    for (const item of body.items ?? []) {
      if (typeof item.id !== 'string' || typeof item.url !== 'string') continue
      const listUrl = typeof item.list_url === 'string' ? item.list_url : item.url
      const excerpt = await readNoticeExcerpt(item.url, listUrl, async (pdf) => {
        const extracted = await fetch(`${baseUrl}/api/v1/information/pdf-text`, {
          method: 'POST',
          headers: { ...authHeaders(), 'Content-Type': 'application/pdf' },
          body: new Uint8Array(pdf),
        })
        if (!extracted.ok) return ''
        const payload = (await extracted.json()) as { text?: unknown }
        return typeof payload.text === 'string' ? payload.text : ''
      })
      if (!excerpt || excerpt.length < 20) continue
      await fetch(`${baseUrl}/api/v1/information/${item.id}/excerpt`, {
        method: 'POST',
        headers: { ...authHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ summary: excerpt.slice(0, 800) }),
      }).catch(() => undefined)
    }
  } catch {
    return
  } finally {
    release()
    signedRefreshLock = null
  }
}

function startSignedRefreshSchedule(): void {
  if (signedRefreshTimer) return
  setTimeout(() => {
    void runSignedRefresh()
  }, 8000)
  signedRefreshTimer = setInterval(() => {
    void runSignedRefresh()
  }, 15 * 60 * 1000)
}

function redact(chunk: string): string {
  return chunk.replaceAll(token, '[token]')
}

function backendLaunch(): { command: string; args: string[]; cwd: string } {
  if (app.isPackaged) {
    const cwd = path.join(process.resourcesPath, 'backend')
    const file = process.platform === 'win32' ? 'lifeos-backend.exe' : 'lifeos-backend'
    return { command: path.join(cwd, file), args: [], cwd }
  }
  return { command: pythonPath, args: ['-m', 'app'], cwd: path.join(app.getAppPath(), 'backend') }
}

function startBackend(dataDir: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const launch = backendLaunch()
    const child = spawn(launch.command, launch.args, {
      cwd: launch.cwd,
      env: {
        ...process.env,
        LIFEOS_TOKEN: token,
        LIFEOS_DATA_DIR: dataDir,
        LIFEOS_HOST: '127.0.0.1',
        PYTHONUNBUFFERED: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    backend = child
    const timer = setTimeout(() => {
      reject(new Error(app.isPackaged ? '后端在 45 秒内没有完成启动' : '后端在 20 秒内没有完成启动'))
    }, app.isPackaged ? 45_000 : 20_000)

    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      const matched = chunk.match(/LIFEOS_READY port=(\d+)/)
      if (!matched) return
      clearTimeout(timer)
      resolve(`http://127.0.0.1:${matched[1]}`)
    })
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      console.error(redact(chunk))
    })
    child.on('exit', (code) => {
      if (!baseUrl) {
        clearTimeout(timer)
        reject(new Error(`后端进程已退出，代码 ${code ?? 'unknown'}`))
      }
    })
  })
}

function keyFile(): string {
  return path.join(dataDir, 'model-key.bin')
}

async function sendModelKey(method: 'PUT' | 'DELETE', apiKey?: string): Promise<void> {
  const response = await fetch(`${baseUrl}/api/v1/model-key`, {
    method,
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: method === 'PUT' ? JSON.stringify({ api_key: apiKey }) : undefined,
  })
  if (!response.ok) throw new Error('密钥没有交给本地服务')
}

async function restoreModelKey(): Promise<void> {
  let encrypted: Buffer
  try {
    encrypted = await readFile(keyFile())
  } catch {
    return
  }
  if (!safeStorage.isAsyncEncryptionAvailable()) return
  try {
    const decrypted = await safeStorage.decryptStringAsync(encrypted)
    await sendModelKey('PUT', decrypted.result)
  } catch {
    return
  }
}

async function waitForHealth(url: string): Promise<void> {
  const response = await fetch(`${url}/health`)
  if (!response.ok) throw new Error(`健康检查失败：${response.status}`)
  const body = (await response.json()) as { status?: string }
  if (body.status !== 'ok') throw new Error('健康检查返回了异常状态')
}

function showWindow(): void {
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

async function windowCloseBehavior(): Promise<'tray' | 'quit'> {
  try {
    const response = await fetch(`${baseUrl}/api/v1/settings`, { headers: authHeaders() })
    if (!response.ok) return 'tray'
    const body = (await response.json()) as { window_close?: string }
    return body.window_close === 'quit' ? 'quit' : 'tray'
  } catch {
    return 'tray'
  }
}

async function pollNotifications(): Promise<void> {
  if (!baseUrl) return
  const response = await fetch(`${baseUrl}/api/v1/notifications?status=pending`, { headers: authHeaders() })
  if (!response.ok) return
  const body = (await response.json()) as { items: { id: string; title: string; body: string }[] }
  for (const item of body.items) {
    if (Notification.isSupported()) {
      new Notification({ title: item.title, body: item.body })
    }
    await fetch(`${baseUrl}/api/v1/notifications/${item.id}/shown`, { method: 'POST', headers: authHeaders() })
  }
}

function startNotificationPoll(): void {
  void pollNotifications()
  pollTimer = setInterval(() => {
    void pollNotifications()
  }, 15_000)
}

function createTray(): void {
  const icon = nativeImage.createFromDataURL(trayIconData)
  icon.setTemplateImage(true)
  tray = new Tray(icon)
  tray.setToolTip('LifeOS')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示 LifeOS', click: () => showWindow() },
      { type: 'separator' },
      {
        label: '退出',
        click: () => {
          quitting = true
          app.quit()
        },
      },
    ]),
  )
  tray.on('click', () => showWindow())
}

const BACKGROUND_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}
const BACKGROUND_LIMIT = 30 * 1024 * 1024

let wakingWindow = false

function windowColor(): string {
  return nativeTheme.shouldUseDarkColors ? '#1c1c1e' : '#f3f3f5'
}

function paintWindow(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed()) return
  win.setBackgroundColor(windowColor())
  win.webContents.invalidate()
}

function wakeWindow(win: BrowserWindow | null): void {
  if (wakingWindow || !win || win.isDestroyed() || process.platform !== 'darwin' || win.isFullScreen()) return
  wakingWindow = true
  const bounds = win.getBounds()
  win.setBounds({ ...bounds, height: bounds.height + 1 })
  setTimeout(() => {
    wakingWindow = false
    if (!win.isDestroyed() && !win.isFullScreen()) win.setBounds(bounds)
  }, 40)
}

async function readPickedImage(filePath: string): Promise<{ name: string; type: string; bytes: Buffer } | { error: string }> {
  const type = BACKGROUND_TYPES[path.extname(filePath).toLowerCase()]
  if (!type) return { error: '只接受 PNG、JPG、WEBP 和 GIF' }
  const info = await stat(filePath)
  if (!info.isFile() || info.size === 0) return { error: '图片是空的' }
  if (info.size > BACKGROUND_LIMIT) return { error: '图片超过 30 MB' }
  return { name: path.basename(filePath), type, bytes: await readFile(filePath) }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'LifeOS',
    backgroundColor: windowColor(),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.includes('pim_id=')) {
      openSignedInWindow(url)
      return { action: 'deny' }
    }
    if (url.startsWith('https://') || url.startsWith('http://')) void shell.openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.on('ready-to-show', () => mainWindow?.show())
  mainWindow.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    void windowCloseBehavior().then((behavior) => {
      if (behavior === 'quit') {
        quitting = true
        app.quit()
        return
      }
      mainWindow?.hide()
    })
  })

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

async function stopBackend(): Promise<void> {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  const child = backend
  backend = null
  if (!child || child.killed) return
  child.kill('SIGTERM')
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      if (!child.killed) child.kill('SIGKILL')
      resolve()
    }, 3000)
    child.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

type LoginItemState = { applied: boolean; openAtLogin: boolean; status: string }

function applyOpenAtLogin(enabled: boolean): LoginItemState {
  if (!app.isPackaged || process.platform === 'linux') {
    return { applied: false, openAtLogin: false, status: app.isPackaged ? 'unsupported' : 'unpackaged' }
  }
  try {
    app.setLoginItemSettings({ openAtLogin: enabled })
    const current = app.getLoginItemSettings()
    const status = 'status' in current && typeof current.status === 'string' ? current.status : 'set'
    return { applied: true, openAtLogin: current.openAtLogin, status }
  } catch {
    return { applied: false, openAtLogin: false, status: 'failed' }
  }
}

async function syncOpenAtLogin(): Promise<void> {
  try {
    const response = await fetch(`${baseUrl}/api/v1/settings`, { headers: authHeaders() })
    if (!response.ok) return
    const body = (await response.json()) as { open_at_login?: boolean }
    if (body.open_at_login === true) applyOpenAtLogin(true)
  } catch {
    return
  }
}

async function boot(): Promise<void> {
  dataDir = path.join(app.getPath('userData'), 'lifeos-data')
  setSchoolLoginDirectory(dataDir)
  await mkdir(dataDir, { recursive: true })
  baseUrl = await startBackend(dataDir)
  await waitForHealth(baseUrl)
  await restoreModelKey()
  await syncOpenAtLogin()
  createTray()
  createWindow()
  startNotificationPoll()
  startSignedRefreshSchedule()
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    showWindow()
  })

  app.whenReady().then(boot).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : '未知启动错误'
    dialog.showErrorBox('LifeOS 无法启动', message)
    app.quit()
  })

  app.on('before-quit', (event) => {
    quitting = true
    if (!backend) return
    event.preventDefault()
    void stopBackend().finally(() => app.quit())
  })

  app.on('window-all-closed', () => {
    if (quitting && process.platform !== 'darwin') app.quit()
  })

  nativeTheme.on('updated', () => paintWindow(mainWindow))

  ipcMain.handle('lifeos:get-session', () => {
    if (!baseUrl) throw new Error('后端尚未就绪')
    return { baseUrl, token }
  })

  ipcMain.handle('lifeos:save-model-key', async (_event, apiKey: unknown) => {
    if (typeof apiKey !== 'string' || !apiKey.trim()) throw new Error('密钥不能为空')
    if (!safeStorage.isAsyncEncryptionAvailable()) throw new Error('系统加密不可用，没有保存密钥')
    const encrypted = await safeStorage.encryptStringAsync(apiKey.trim())
    await writeFile(keyFile(), encrypted, { mode: 0o600 })
    await chmod(keyFile(), 0o600)
    await sendModelKey('PUT', apiKey.trim())
    return { saved: true }
  })

  ipcMain.handle('lifeos:clear-model-key', async () => {
    await unlink(keyFile()).catch(() => undefined)
    if (baseUrl) await sendModelKey('DELETE')
    return { saved: false }
  })

  ipcMain.handle('lifeos:set-open-at-login', (_event, enabled: unknown) => {
    if (typeof enabled !== 'boolean') throw new Error('开机启动需要是布尔值')
    return applyOpenAtLogin(enabled)
  })

  ipcMain.handle('lifeos:get-data-dir', () => {
    if (!dataDir) throw new Error('数据目录还没有准备好')
    return dataDir
  })

  ipcMain.handle('lifeos:set-native-theme', (event, theme: unknown) => {
    if (theme !== 'system' && theme !== 'light' && theme !== 'dark') throw new Error('主题不正确')
    if (nativeTheme.themeSource !== theme) nativeTheme.themeSource = theme
    const win = BrowserWindow.fromWebContents(event.sender)
    paintWindow(win)
    return { dark: nativeTheme.shouldUseDarkColors }
  })

  ipcMain.handle('lifeos:pick-background', async (event) => {
    const parent = BrowserWindow.fromWebContents(event.sender)
    const options: OpenDialogOptions = {
      title: '选择背景图片',
      properties: ['openFile'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
    }
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    wakeWindow(parent)
    if (result.canceled || result.filePaths.length === 0) return null
    return readPickedImage(result.filePaths[0])
  })

  setSignedPageDelivery((payload) => {
    void writeSigned(payload, payload.pageUrl).finally(() => notifyInformation())
  })

  ipcMain.handle('lifeos:open-signed-in', (_event, url: unknown, listUrl: unknown) => {
    openSignedInWindow(typeof url === 'string' && url.trim() ? url : null, typeof listUrl === 'string' && listUrl.trim() ? listUrl : null)
  })

  ipcMain.handle('lifeos:signed-in-navigate', (event, url: unknown) => {
    if (!isSignedInToolbar(event.sender)) throw new Error('只有登录窗口可以打开网页')
    if (typeof url !== 'string') throw new Error('网址不正确')
    return navigateSignedIn(event.sender, url)
  })

  ipcMain.handle('lifeos:signed-in-back', (event) => {
    if (!isSignedInToolbar(event.sender)) throw new Error('只有登录窗口可以后退')
    backSignedIn(event.sender)
  })

  ipcMain.handle('lifeos:signed-in-forward', (event) => {
    if (!isSignedInToolbar(event.sender)) throw new Error('只有登录窗口可以前进')
    forwardSignedIn(event.sender)
  })

  ipcMain.handle('lifeos:signed-in-read', (event) => {
    if (!isSignedInToolbar(event.sender)) throw new Error('只有登录窗口可以读取')
    readSignedIn(event.sender)
  })

  ipcMain.handle('lifeos:signed-in-logout', (event) => {
    if (!isSignedInToolbar(event.sender)) throw new Error('只有登录窗口可以退出登录')
    return clearSignedInSession()
  })

  ipcMain.handle('lifeos:take-signed-page', () => takeSignedPage())

  ipcMain.handle('lifeos:forget-signed-page', () => {
    forgetSignedPage()
  })

  ipcMain.handle('lifeos:clear-signed-in-session', () => clearSignedInSession())

  ipcMain.handle('lifeos:school-login-save', async (event, payload: unknown) => {
    if (!isSignedInToolbar(event.sender)) throw new Error('只有登录窗口可以保存账号')
    if (!payload || typeof payload !== 'object') throw new Error('账号不正确')
    const username = (payload as { username?: unknown }).username
    const password = (payload as { password?: unknown }).password
    if (typeof username !== 'string' || typeof password !== 'string') throw new Error('账号不正确')
    await saveSchoolLogin(username, password)
    return { saved: true }
  })

  ipcMain.handle('lifeos:school-login-saved', () => schoolLoginSaved())

  ipcMain.handle('lifeos:school-login-clear', () => clearSchoolLogin())

  ipcMain.handle('lifeos:forget-school-page', async (_event, url: unknown) => {
    if (typeof url !== 'string') return
    const address = pageAddress(url)
    if (address) await forgetSchoolPage(address)
    if (url.trim() && url.trim() !== address) await forgetSchoolPage(url.trim())
  })

  ipcMain.handle('lifeos:save-school-page', async (_event, payload: unknown) => {
    if (!payload || typeof payload !== 'object') throw new Error('账号不正确')
    const record = payload as { url?: unknown; username?: unknown; password?: unknown }
    if (typeof record.url !== 'string') throw new Error('先填写要刷新的页面')
    const address = pageAddress(record.url)
    if (!address) throw new Error('只刷新公开的 http 或 https 网页')
    const username = typeof record.username === 'string' ? record.username : ''
    const password = typeof record.password === 'string' ? record.password : ''
    await saveSchoolPage(address, username, password)
    return { saved: true }
  })

  ipcMain.handle('lifeos:refresh-signed-pages', (_event, url: unknown) => {
    const only = typeof url === 'string' && url.trim() ? url : undefined
    return runSignedRefresh(only)
  })

  ipcMain.handle('lifeos:prepare-secretary-answer', (_event, question: unknown) => {
    return prepareSecretaryAnswer(typeof question === 'string' ? question : '')
  })

  ipcMain.handle('lifeos:has-model-key', async () => {
    try {
      await readFile(keyFile())
      return true
    } catch {
      return false
    }
  })
}
