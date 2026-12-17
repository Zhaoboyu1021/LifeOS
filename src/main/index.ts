import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, safeStorage, Tray, type OpenDialogOptions } from 'electron'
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

function authHeaders(): HeadersInit {
  return { Authorization: `Bearer ${token}` }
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
const BACKGROUND_LIMIT = 8 * 1024 * 1024

let wakingWindow = false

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
  if (info.size > BACKGROUND_LIMIT) return { error: '图片超过 8 MB' }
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
    backgroundColor: '#eef0f3',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  mainWindow.on('ready-to-show', () => mainWindow?.show())
  if (process.platform === 'darwin') {
    mainWindow.on('focus', () => wakeWindow(mainWindow))
  }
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
  await mkdir(dataDir, { recursive: true })
  baseUrl = await startBackend(dataDir)
  await waitForHealth(baseUrl)
  await restoreModelKey()
  await syncOpenAtLogin()
  createTray()
  createWindow()
  startNotificationPoll()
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

  ipcMain.handle('lifeos:has-model-key', async () => {
    try {
      await readFile(keyFile())
      return true
    } catch {
      return false
    }
  })
}
