import { writeFileSync } from 'node:fs'
import path from 'node:path'

import { app, BaseWindow, BrowserWindow, WebContentsView, session, type BrowserWindowConstructorOptions, type WebContents, type WebFrameMain, type WebPreferences } from 'electron'

import { readSchoolLogin, schoolPages } from './school-login'
import {
  LOGIN_KIND,
  MONTH_NOTICES,
  NOTICE_BODY,
  PAGE_LINKS,
  PAGE_NOTICE,
  SECTION_URLS,
  loginScript,
  noticeClickScript,
  noticeDetailScript,
  NOTICE_PORTAL_CONTEXT,
  noticeApiFetchScript,
  noticeFetchScript,
  noticeHashScript,
  noticeId,
  noticeJsonText,
  plainNoticeHtml,
  platformPimFollowUp,
  noticeOnSource,
  type PlatformPimData,
  noticePageStateScript,
  samePortal,
  portalEntry,
  sameSiteSection,
  stayedOn,
  usableNotice,
} from './school-form'

const PARTITION = 'persist:lifeos-signed-pages'
const TOOLBAR_HEIGHT = 148
const MAX_ITEMS = 40
const NAV = new Set([
  '首页',
  '登录',
  '注册',
  'home',
  'login',
  'sign in',
  'sign out',
  'logout',
  '退出',
  '更多',
  '下一页',
  '上一页',
  '点击前往',
  '查看更多',
  '查看详情',
  '进入校园综合服务门户',
  '教务管理系统',
])

const READ_PAGE = PAGE_LINKS

export type SignedLink = { title: string; url: string; publishedAt: string | null }

export type SignedPagePayload = {
  pageUrl: string
  pageTitle: string
  items: SignedLink[]
  error: string | null
}

type ReaderPane = {
  window: BaseWindow
  toolbar: WebContentsView
  guest: WebContentsView
  reading: boolean
  loginAttempt: string
  wanted: string
  listUrl: string
  settling: boolean
  settleAgain: boolean
}

const panes = new Set<ReaderPane>()
let primary: ReaderPane | null = null
let latest: SignedPagePayload | null = null
let deliver: ((payload: SignedPagePayload) => void) | null = null
let sessionLocked = false
let directConnection: Promise<void> | null = null

export function setSignedPageDelivery(handler: (payload: SignedPagePayload) => void): void {
  deliver = handler
}

export function takeSignedPage(): SignedPagePayload | null {
  return latest
}

export function forgetSignedPage(): void {
  latest = null
}

export function isSignedInToolbar(contents: WebContents): boolean {
  return paneFromToolbar(contents) !== null
}

export function openSignedInWindow(startUrl: string | null, listUrl: string | null = null): void {
  const address = startUrl ? pageAddress(startUrl) : null
  const pane = ensureWindow()
  reveal(pane)
  if (startUrl && !address) {
    tellStatus(pane, '只打开公开的 http 或 https 网页')
    return
  }
  if (address) void openNotice(pane, address, listUrl ? pageAddress(listUrl) : null)
}

export async function navigateSignedIn(sender: WebContents, raw: string): Promise<void> {
  const pane = paneFromToolbar(sender)
  if (!pane) return
  const address = pageAddress(raw)
  if (!address) {
    tellStatus(pane, '只打开公开的 http 或 https 网页')
    return
  }
  pane.wanted = address
  pane.listUrl = ''
  await openAddress(pane, address)
}

export function backSignedIn(sender: WebContents): void {
  const pane = paneFromToolbar(sender)
  if (!pane || pane.guest.webContents.isDestroyed() || !pane.guest.webContents.canGoBack()) return
  pane.guest.webContents.goBack()
}

export function forwardSignedIn(sender: WebContents): void {
  const pane = paneFromToolbar(sender)
  if (!pane || pane.guest.webContents.isDestroyed() || !pane.guest.webContents.canGoForward()) return
  pane.guest.webContents.goForward()
}

export function readSignedIn(sender: WebContents): void {
  const pane = paneFromToolbar(sender)
  if (pane) void readGuest(pane)
}

export async function clearSignedInSession(): Promise<void> {
  const current = session.fromPartition(PARTITION)
  await current.clearStorageData()
  await current.clearCache()
  for (const pane of panes) {
    if (!pane.guest.webContents.isDestroyed()) await pane.guest.webContents.loadURL('about:blank').catch(() => undefined)
    tellLocation(pane, '')
    tellStatus(pane, '已退出这个窗口里的登录。下次读取需要重新登录。')
  }
}

function ensureWindow(): ReaderPane {
  if (primary && !primary.window.isDestroyed()) return primary
  primary = createPane()
  return primary
}

function createPane(size?: { width: number; height: number }, guestOptions?: BrowserWindowConstructorOptions): ReaderPane {
  lockSession()
  const pane: ReaderPane = {
    window: new BaseWindow({
      width: size?.width ?? 1100,
      height: size?.height ?? 760,
      minWidth: 720,
      minHeight: 560,
      title: '登录后读取',
      backgroundColor: '#f3f3f5',
    }),
    toolbar: new WebContentsView({ webPreferences: toolbarPreferences() }),
    guest: new WebContentsView({
      ...guestOptions,
      webPreferences: { ...guestPreferences(), ...guestOptions?.webPreferences, partition: PARTITION },
    }),
    reading: false,
    loginAttempt: '',
    wanted: '',
    listUrl: '',
    settling: false,
    settleAgain: false,
  }
  pane.toolbar.webContents.on('preload-error', (_event, preloadPath, error) => {
    console.error(`登录窗口没有连上：${preloadPath} ${error instanceof Error ? error.message : String(error)}`)
  })
  pane.toolbar.setBackgroundColor('#f3f3f5')
  pane.guest.setBackgroundColor('#ffffff')
  pane.window.contentView.addChildView(pane.toolbar)
  pane.window.contentView.addChildView(pane.guest)
  panes.add(pane)
  watchPage(pane)
  pane.window.on('resize', () => layout(pane))
  pane.window.on('closed', () => {
    panes.delete(pane)
    if (primary === pane) primary = null
  })
  layout(pane)
  pane.toolbar.webContents.on('did-finish-load', () => {
    if (pane.guest.webContents.isDestroyed()) return
    const url = pane.guest.webContents.getURL()
    if (url.startsWith('http://') || url.startsWith('https://')) tellLocation(pane, url)
  })
  void pane.toolbar.webContents.loadFile(toolbarFile())
  return pane
}

function paneFromToolbar(contents: WebContents): ReaderPane | null {
  for (const pane of panes) {
    if (!pane.toolbar.webContents.isDestroyed() && pane.toolbar.webContents === contents) return pane
  }
  return null
}

function layout(pane: ReaderPane): void {
  if (pane.window.isDestroyed()) return
  const { width, height } = pane.window.getContentBounds()
  pane.toolbar.setBounds({ x: 0, y: 0, width, height: TOOLBAR_HEIGHT })
  pane.guest.setBounds({ x: 0, y: TOOLBAR_HEIGHT, width, height: Math.max(0, height - TOOLBAR_HEIGHT) })
}

function toolbarPreferences(): WebPreferences {
  return {
    preload: path.join(__dirname, '../preload/index.js'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: false,
  }
}

function guestPreferences(): WebPreferences {
  return {
    partition: PARTITION,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
  }
}

function lockSession(): void {
  if (sessionLocked) return
  sessionLocked = true
  session.fromPartition(PARTITION).setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false)
  })
}

function useDirectConnection(): Promise<void> {
  if (!directConnection) {
    lockSession()
    directConnection = session
      .fromPartition(PARTITION)
      .setProxy({ mode: 'direct' })
      .catch((error: unknown) => {
        directConnection = null
        throw error
      })
  }
  return directConnection
}

function reveal(pane: ReaderPane): void {
  if (pane.window.isDestroyed()) return
  if (pane.window.isMinimized()) pane.window.restore()
  pane.window.show()
  pane.window.focus()
}

async function openNotice(pane: ReaderPane, address: string, hintedList: string | null): Promise<void> {
  const pages = await schoolPages().catch(() => [])
  let next = address
  let listUrl = hintedList && samePortal(address, hintedList) ? hintedList : ''
  for (const page of pages) {
    const saved = pageAddress(page)
    if (!saved || !samePortal(address, saved)) continue
    next = noticeOnSource(address, saved)
    if (!listUrl) listUrl = saved
    break
  }
  if (listUrl) next = noticeOnSource(next, listUrl)
  pane.wanted = next
  pane.listUrl = noticeId(next) ? listUrl : ''
  await openAddress(pane, pane.listUrl || next)
}

async function openAddress(pane: ReaderPane, address: string): Promise<void> {
  if (pane.guest.webContents.isDestroyed()) return
  tellStatus(pane, '正在打开…')
  try {
    await useDirectConnection()
    if (pane.guest.webContents.isDestroyed()) return
    await pane.guest.webContents.loadURL(address)
    void settlePage(pane)
  } catch (error) {
    if (errorCode(error) === 'ERR_ABORTED') return
    tellStatus(pane, '这个网页没有打开。登录窗口是直接连接的，不经过系统代理。')
  }
}

function errorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) return String((error as { code?: unknown }).code)
  return ''
}

function watchPage(pane: ReaderPane): void {
  const contents = pane.guest.webContents
  const block = (event: { url: string; preventDefault: () => void }) => {
    if (!allowedNavigation(event.url)) event.preventDefault()
  }
  contents.on('will-navigate', block)
  contents.on('will-redirect', block)
  contents.on('will-frame-navigate', block)
  contents.setWindowOpenHandler(({ url }) => {
    if (!allowedNavigation(url)) return { action: 'deny' }
    return {
      action: 'allow',
      createWindow: (options) => openPopup(options),
    }
  })
  contents.on('did-navigate', (_event, url) => {
    tellLocation(pane, url)
    if (url.startsWith('http://') || url.startsWith('https://')) {
      tellStatus(pane, '已保存的账号会在登录页自动提交。读到的链接会直接写入资讯。')
    }
  })
  contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    if (!isMainFrame) return
    tellLocation(pane, url)
    void settlePage(pane)
  })
  contents.on('did-finish-load', () => {
    void settlePage(pane)
  })
}

async function settlePage(pane: ReaderPane): Promise<void> {
  if (pane.settling) {
    pane.settleAgain = true
    return
  }
  pane.settling = true
  try {
    let rounds = 0
    do {
      pane.settleAgain = false
      rounds += 1
      await maybeLogin(pane)
      if (pane.wanted && noticeId(pane.wanted)) {
        await openListedNotice(pane)
      } else {
        if (pane.wanted) await reopenIfRedirected(pane.guest.webContents, pane.wanted)
        await autoRead(pane)
      }
    } while (pane.settleAgain && rounds < 4)
  } finally {
    pane.settling = false
  }
}

async function noticeState(pane: ReaderPane, id: string): Promise<string> {
  if (pane.guest.webContents.isDestroyed() || pane.guest.webContents.mainFrame.isDestroyed()) return 'other'
  const state = await runScript(pane.guest.webContents.mainFrame, noticePageStateScript(id), 4000)
  return typeof state === 'string' ? state : 'other'
}

async function openListedNotice(pane: ReaderPane): Promise<void> {
  const contents = pane.guest.webContents
  const id = noticeId(pane.wanted)
  if (!id || contents.isDestroyed()) return
  if (await frameWithLogin(contents)) return
  if ((await noticeState(pane, id)) === 'detail') {
    tellStatus(pane, '已打开这条通知。')
    return
  }
  if (pane.listUrl && (await noticeState(pane, id)) !== 'list') {
    await openAddress(pane, pane.listUrl)
    await delay(1200)
  }
  let openedList = false
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (contents.isDestroyed() || contents.mainFrame.isDestroyed()) return
    if (await frameWithLogin(contents)) return
    const state = await noticeState(pane, id)
    if (state === 'login') return
    if (state === 'detail') {
      tellStatus(pane, '已打开这条通知。')
      return
    }
    if (state === 'list') {
      const clicked = await runScript(contents.mainFrame, noticeClickScript(id), 4000)
      if (clicked === true) {
        await delay(1200)
        if ((await noticeState(pane, id)) === 'detail') {
          tellStatus(pane, '已打开这条通知。')
          return
        }
      }
      const wantedHash = (() => {
        try {
          return new URL(pane.wanted).hash
        } catch {
          return ''
        }
      })()
      const built = await runScript(contents.mainFrame, noticeDetailScript(id), 5000)
      const builtHash = typeof built === 'string' && built.includes('#') ? `#${built.split('#')[1]}` : ''
      const hash = wantedHash.includes('act=') ? wantedHash : builtHash || wantedHash
      if (hash) {
        await runScript(contents.mainFrame, noticeHashScript(hash), 4000)
        await delay(1200)
        if ((await noticeState(pane, id)) === 'detail') {
          tellStatus(pane, '已打开这条通知。')
          return
        }
      }
    } else if (pane.listUrl && !openedList) {
      openedList = true
      await openAddress(pane, pane.listUrl)
      await delay(1200)
    }
    await delay(600)
  }
  if ((await noticeState(pane, id)) === 'detail') tellStatus(pane, '已打开这条通知。')
  else tellStatus(pane, '这条通知没有打开，仍停在列表页。')
}

async function autoRead(pane: ReaderPane): Promise<void> {
  if (pane.guest.webContents.isDestroyed() || pane.reading) return
  const url = pane.guest.webContents.getURL()
  if (!url.startsWith('http://') && !url.startsWith('https://')) return
  const login = await frameWithLogin(pane.guest.webContents)
  if (login || pane.guest.webContents.isDestroyed() || pane.guest.webContents.getURL() !== url) return
  pane.reading = true
  try {
    const payload = await collect(pane.guest.webContents)
    if (pane.guest.webContents.isDestroyed() || pane.guest.webContents.getURL() !== url || payload.items.length === 0) return
    publish(pane, payload)
  } catch {
    return
  } finally {
    pane.reading = false
  }
}

async function maybeLogin(pane: ReaderPane): Promise<void> {
  if (pane.guest.webContents.isDestroyed()) return
  const login = await readSchoolLogin()
  if (!login) return
  const frame = await frameWithLogin(pane.guest.webContents)
  if (!frame) return
  const kind = await frame.executeJavaScript(LOGIN_KIND, true).catch(() => 'none')
  if (kind === 'captcha') {
    tellStatus(pane, '这一页有验证码，请自己完成登录。')
    return
  }
  if (kind !== 'password') return
  const url = frame.url || pane.guest.webContents.getURL()
  if (pane.loginAttempt === url) {
    tellStatus(pane, '这一页已经代填过。如果还停在登录页，请自己提交。')
    return
  }
  pane.loginAttempt = url
  const submitted = await submitLogin(frame, login.username, login.password)
  tellStatus(pane, submitted ? '已用本机保存的账号提交登录。' : '没有代填成功，请自己登录。')
}

function runScript(frame: WebFrameMain, script: string, timeoutMs = 4000): Promise<unknown> {
  if (frame.isDestroyed()) return Promise.resolve(null)
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs)
    frame.executeJavaScript(script, true).then(
      (value: unknown) => {
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        clearTimeout(timer)
        resolve(null)
      },
    )
  })
}

async function frameWithLogin(contents: WebContents): Promise<WebFrameMain | null> {
  if (contents.isDestroyed() || contents.mainFrame.isDestroyed()) return null
  for (const frame of contents.mainFrame.framesInSubtree) {
    if (frame.isDestroyed() || frame.detached) continue
    const kind = await runScript(frame, LOGIN_KIND)
    if (kind === 'password' || kind === 'captcha' || kind === 'pending') return frame
  }
  return null
}

type LoginAttempt = {
  result: 'submitted' | 'captcha' | 'missing' | 'none' | 'failed'
  notice: string | null
}

async function submitLogin(frame: WebFrameMain, username: string, password: string): Promise<boolean> {
  if (frame.isDestroyed()) return false
  const userReady = await runScript(frame, loginScript('user', username))
  if (userReady !== true || frame.isDestroyed()) return false
  const passwordReady = await runScript(frame, loginScript('password', password))
  if (passwordReady !== true || frame.isDestroyed()) return false
  return (await runScript(frame, loginScript('submit'))) === true
}

async function readNotice(contents: WebContents): Promise<string | null> {
  if (contents.isDestroyed() || contents.mainFrame.isDestroyed()) return null
  return usableNotice(await runScript(contents.mainFrame, PAGE_NOTICE))
}

async function loginIfNeeded(contents: WebContents): Promise<LoginAttempt> {
  if (contents.isDestroyed()) return { result: 'none', notice: null }
  const deadline = Date.now() + 12000
  let quietSince = Date.now()
  let captchaSince = 0
  const bump = () => {
    quietSince = Date.now()
  }
  contents.on('did-start-navigation', bump)
  contents.on('did-navigate', bump)
  contents.on('did-finish-load', bump)
  try {
    while (Date.now() < deadline) {
      if (contents.isDestroyed()) return { result: 'none', notice: null }
      const frame = await frameWithLogin(contents)
      if (frame && !frame.isDestroyed()) {
        const kind = await runScript(frame, LOGIN_KIND)
        if (kind === 'password') {
          const login = await readSchoolLogin()
          if (!login) return { result: 'missing', notice: null }
          const submitted = await submitLogin(frame, login.username, login.password)
          if (!submitted) return { result: 'failed', notice: await readNotice(contents) }
          return { result: 'submitted', notice: await waitUntilLeftLogin(contents) }
        }
        if (kind === 'pending') {
          captchaSince = 0
          await delay(300)
          continue
        }
        if (kind === 'captcha') {
          if (captchaSince === 0) captchaSince = Date.now()
          if (Date.now() - captchaSince >= 2000) return { result: 'captcha', notice: await readNotice(contents) }
        } else {
          captchaSince = 0
        }
      } else if (Date.now() - quietSince >= 3000) {
        return { result: 'none', notice: null }
      }
      await delay(300)
    }
    return { result: captchaSince === 0 ? 'none' : 'captcha', notice: await readNotice(contents) }
  } finally {
    contents.removeListener('did-start-navigation', bump)
    contents.removeListener('did-navigate', bump)
    contents.removeListener('did-finish-load', bump)
  }
}

async function waitUntilLeftLogin(contents: WebContents): Promise<string | null> {
  const deadline = Date.now() + 15000
  let notice: string | null = null
  while (Date.now() < deadline) {
    if (contents.isDestroyed()) return notice
    const text = await readNotice(contents)
    if (text) notice = text
    if (!(await frameWithLogin(contents))) return notice
    await delay(400)
  }
  return notice
}

function loginError(message: string, notice: string | null): string {
  if (!notice) return message
  return message.replace('，原来的条目还在', `：${notice}，原来的条目还在`)
}

function waitForFinish(contents: WebContents, timeoutMs: number): { done: Promise<void>; cancel: () => void } {
  let settled = false
  let cancel: () => void = () => undefined
  const done = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => finish(() => reject(new Error('timeout'))), timeoutMs)
    const succeed = () => finish(resolve)
    const fail = (_event: unknown, code: number) => {
      if (code === -3) return
      finish(() => reject(new Error('fail')))
    }
    const finish = (settle: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      contents.removeListener('did-finish-load', succeed)
      contents.removeListener('did-fail-load', fail)
      settle()
    }
    cancel = () => finish(resolve)
    contents.on('did-finish-load', succeed)
    contents.on('did-fail-load', fail)
  })
  void done.catch(() => undefined)
  return { done, cancel }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function usableExcerpt(value: unknown): string {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
  if (text.length < 20) return ''
  if (text.includes('首页') && (text.includes('办事大厅') || text.includes('待办中心'))) return ''
  if (text.includes('您可以拖动模块') || (text.includes('全部信息') && text.includes('收起'))) return ''
  if (/uploadfiles|\/pim\/|https?:\/\//i.test(text)) return ''
  if (!/[\u4e00-\u9fff]/.test(text)) return ''
  if (text.length < 80 && /\d{4}-\d{2}-\d{2}/.test(text) && !/[。！？]/.test(text)) return ''
  return text.slice(0, 800)
}

function sameSignedHost(contents: WebContents, address: string): URL | null {
  try {
    const wanted = new URL(address)
    const here = new URL(contents.getURL())
    if (wanted.protocol !== 'http:' && wanted.protocol !== 'https:') return null
    if (here.protocol !== 'http:' && here.protocol !== 'https:') return null
    if (wanted.host !== here.host) {
      wanted.protocol = here.protocol
      wanted.host = here.host
      const first = wanted.pathname.split('/').filter(Boolean)[0]
      const marker = first ? `/${first}/` : ''
      const at = marker ? here.pathname.indexOf(marker) : -1
      if (at > 0 && !wanted.pathname.startsWith(here.pathname.slice(0, at))) {
        wanted.pathname = `${here.pathname.slice(0, at)}${wanted.pathname}`
      }
    }
    return wanted
  } catch {
    return null
  }
}

async function readSignedText(contents: WebContents, address: string): Promise<string> {
  const wanted = sameSignedHost(contents, address)
  if (!wanted || contents.isDestroyed()) return ''
  try {
    const response = await contents.session.fetch(wanted.href, { credentials: 'include' })
    if (!response.ok) return ''
    return await response.text()
  } catch {
    return ''
  }
}

async function readSignedPdf(contents: WebContents, address: string): Promise<Buffer | null> {
  const wanted = sameSignedHost(contents, address)
  if (!wanted || contents.isDestroyed()) return null
  try {
    const response = await contents.session.fetch(wanted.href, { credentials: 'include' })
    if (!response.ok) return null
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length < 5 || bytes.length > 20 * 1024 * 1024 || bytes.subarray(0, 4).toString() !== '%PDF') return null
    return bytes
  } catch {
    return null
  }
}

function fetchedNotice(value: unknown): { text: string; jsonUrl: string; pdfUrl: string } {
  if (typeof value !== 'string' || !value.startsWith('{')) {
    return { text: typeof value === 'string' ? value : '', jsonUrl: '', pdfUrl: '' }
  }
  try {
    const parsed = JSON.parse(value) as { text?: unknown; jsonUrl?: unknown; pdfUrl?: unknown }
    return {
      text: typeof parsed.text === 'string' ? parsed.text : '',
      jsonUrl: typeof parsed.jsonUrl === 'string' ? parsed.jsonUrl : '',
      pdfUrl: typeof parsed.pdfUrl === 'string' ? parsed.pdfUrl : '',
    }
  } catch {
    return { text: '', jsonUrl: '', pdfUrl: '' }
  }
}

type PortalContext = { prefix: string; website: string; uploadBase: string }

async function readPortalContext(contents: WebContents): Promise<PortalContext | null> {
  if (contents.isDestroyed() || contents.mainFrame.isDestroyed()) return null
  for (const frame of contents.mainFrame.framesInSubtree) {
    const raw = await runScript(frame, NOTICE_PORTAL_CONTEXT, 4000)
    if (typeof raw !== 'string' || !raw.startsWith('{')) continue
    try {
      const parsed = JSON.parse(raw) as { prefix?: unknown; website?: unknown; uploadBase?: unknown }
      if (typeof parsed.prefix === 'string' && parsed.prefix) {
        return {
          prefix: parsed.prefix,
          website: typeof parsed.website === 'string' ? parsed.website : '0',
          uploadBase: typeof parsed.uploadBase === 'string' ? parsed.uploadBase : '',
        }
      }
    } catch {
      continue
    }
  }
  return null
}

async function pullNoticeFromApi(
  contents: WebContents,
  pimId: string,
  readPdf?: (data: Buffer) => Promise<string>,
): Promise<string | null> {
  const ctx = await readPortalContext(contents)
  if (!ctx || contents.isDestroyed()) return null
  let raw = ''
  for (const frame of contents.mainFrame.framesInSubtree) {
    if (frame.isDestroyed() || frame.detached) continue
    const value = await runScript(frame, noticeApiFetchScript(pimId), 20000)
    if (typeof value === 'string' && value.includes('"code"')) {
      raw = value
      break
    }
  }
  if (!raw) return null
  let detail: { code?: unknown; data?: unknown }
  try {
    detail = JSON.parse(raw) as { code?: unknown; data?: unknown }
  } catch {
    return null
  }
  if ((detail.code != 200 && detail.code !== '200') || !detail.data || typeof detail.data !== 'object') return null
  const follow = platformPimFollowUp(detail.data as PlatformPimData, contents.getURL(), ctx.uploadBase)
  if (follow.text) {
    const inline = usableExcerpt(follow.text)
    if (inline) return inline
  }
  if (follow.jsonUrl) {
    const jsonText = usableExcerpt(noticeJsonText(await readSignedText(contents, follow.jsonUrl)))
    if (jsonText) return jsonText
  }
  if (follow.pdfUrl && readPdf) {
    const pdf = await readSignedPdf(contents, follow.pdfUrl)
    if (pdf) {
      const pdfText = usableExcerpt(plainNoticeHtml(await readPdf(pdf)))
      if (pdfText) return pdfText
    }
  }
  return null
}

async function resolveNoticeTargets(
  url: string,
  listUrl: string,
): Promise<{ wanted: string | null; list: string | null }> {
  let wanted = pageAddress(url)
  let list = pageAddress(listUrl) || wanted
  if (!wanted) return { wanted: null, list }
  const pages = await schoolPages().catch(() => [])
  for (const page of pages) {
    const saved = pageAddress(page)
    if (!saved || !samePortal(wanted, saved)) continue
    wanted = noticeOnSource(wanted, saved)
    if (!pageAddress(listUrl) || !samePortal(wanted, list ?? '')) list = saved
    break
  }
  if (list) wanted = noticeOnSource(wanted, list)
  return { wanted, list }
}

async function collectNoticeBody(
  contents: WebContents,
  pimId: string | null,
  readPdf?: (data: Buffer) => Promise<string>,
): Promise<string | null> {
  if (contents.isDestroyed() || contents.mainFrame.isDestroyed()) return null
  if (pimId) {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const fromApi = await pullNoticeFromApi(contents, pimId, readPdf)
      if (fromApi) return fromApi
      await delay(800)
    }
  }
  let best = ''
  for (const frame of contents.mainFrame.framesInSubtree) {
    if (frame.isDestroyed() || frame.detached) continue
    if (pimId) {
      const fetched = fetchedNotice(await runScript(frame, noticeFetchScript(pimId), 12000))
      const inline = usableExcerpt(fetched.text)
      if (inline.length > best.length) best = inline
      if (fetched.jsonUrl) {
        const jsonText = usableExcerpt(noticeJsonText(await readSignedText(contents, fetched.jsonUrl)))
        if (jsonText.length > best.length) best = jsonText
      }
      if (fetched.pdfUrl && readPdf) {
        const pdf = await readSignedPdf(contents, fetched.pdfUrl)
        if (pdf) {
          const pdfText = usableExcerpt(plainNoticeHtml(await readPdf(pdf)))
          if (pdfText.length > best.length) best = pdfText
        }
      }
    }
    const raw = await runScript(frame, NOTICE_BODY, 5000)
    const text = usableExcerpt(raw)
    if (text.length > best.length) best = text
  }
  return best.length >= 20 ? best : null
}

async function openHiddenNotice(contents: WebContents, wanted: string, listUrl: string): Promise<void> {
  const id = noticeId(wanted)
  if (!id || contents.isDestroyed()) return
  const stateOf = async (): Promise<string> => {
    if (contents.isDestroyed() || contents.mainFrame.isDestroyed()) return 'other'
    const state = await runScript(contents.mainFrame, noticePageStateScript(id), 4000)
    return typeof state === 'string' ? state : 'other'
  }
  if (await frameWithLogin(contents)) return
  if ((await stateOf()) === 'detail') return
  if (listUrl && (await stateOf()) !== 'list') {
    const opened = waitForFinish(contents, 20000)
    try {
      await contents.loadURL(listUrl)
    } catch (error) {
      if (errorCode(error) !== 'ERR_ABORTED') {
        opened.cancel()
        throw error
      }
    }
    await opened.done
    await delay(1200)
  }
  let openedList = false
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (contents.isDestroyed() || contents.mainFrame.isDestroyed()) return
    if (await frameWithLogin(contents)) return
    const state = await stateOf()
    if (state === 'login' || state === 'detail') return
    if (state === 'list') {
      let clicked = false
      for (const frame of contents.mainFrame.framesInSubtree) {
        if (frame.isDestroyed() || frame.detached) continue
        if ((await runScript(frame, noticeClickScript(id), 4000)) === true) clicked = true
      }
      if (clicked) {
        await delay(2000)
        if ((await stateOf()) === 'detail') return
      }
      const wantedHash = (() => {
        try {
          return new URL(wanted).hash
        } catch {
          return ''
        }
      })()
      const built = await runScript(contents.mainFrame, noticeDetailScript(id), 5000)
      const builtHash = typeof built === 'string' && built.includes('#') ? `#${built.split('#')[1]}` : ''
      const hash = builtHash || (wantedHash.includes('act=') ? wantedHash : wantedHash)
      if (hash) {
        await runScript(contents.mainFrame, noticeHashScript(hash), 4000)
        await delay(2000)
        if ((await stateOf()) === 'detail') return
      }
    } else if (listUrl && !openedList) {
      openedList = true
      const opened = waitForFinish(contents, 20000)
      try {
        await contents.loadURL(listUrl)
      } catch (error) {
        if (errorCode(error) !== 'ERR_ABORTED') {
          opened.cancel()
          throw error
        }
      }
      await opened.done
      await delay(1200)
    }
    await delay(600)
  }
}

export async function readNoticeExcerpt(
  url: string,
  listUrl: string,
  readPdf?: (data: Buffer) => Promise<string>,
): Promise<string | null> {
  const resolved = await resolveNoticeTargets(url, listUrl)
  const address = resolved.wanted
  const list = resolved.list
  if (!address || !list) return null
  await useDirectConnection()
  const win = new BrowserWindow({
    show: false,
    x: -2400,
    y: 0,
    width: 1100,
    height: 800,
    skipTaskbar: true,
    focusable: true,
    hiddenInMissionControl: true,
    webPreferences: guestPreferences(),
  })
  win.setOpacity(0)
  win.setIgnoreMouseEvents(true)
  const contents = win.webContents
  const block = (event: { url: string; preventDefault: () => void }) => {
    if (!allowedNavigation(event.url)) event.preventDefault()
  }
  contents.on('will-navigate', block)
  contents.on('will-redirect', block)
  contents.on('will-frame-navigate', block)
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const watchdog = setTimeout(() => {
    if (!win.isDestroyed()) win.destroy()
  }, 70000)
  try {
    win.showInactive()
    const first = waitForFinish(contents, 25000)
    try {
      await contents.loadURL(list)
    } catch (error) {
      if (errorCode(error) !== 'ERR_ABORTED') {
        first.cancel()
        throw error
      }
    }
    await first.done
    let attempt = await loginIfNeeded(contents)
    if (attempt.result === 'captcha' || attempt.result === 'missing' || attempt.result === 'failed') {
      return null
    }
    if (attempt.result === 'none') {
      await delay(1500)
      if (await frameWithLogin(contents)) attempt = await loginIfNeeded(contents)
      if (attempt.result === 'captcha' || attempt.result === 'missing' || attempt.result === 'failed') {
        return null
      }
    } else {
      await delay(2000)
    }
    if (await frameWithLogin(contents)) {
      const retry = await loginIfNeeded(contents)
      if (retry.result === 'captcha' || retry.result === 'missing' || retry.result === 'failed') {
        return null
      }
      if (await frameWithLogin(contents)) {
        return null
      }
    }
    await reopenIfRedirected(contents, list)
    if (await frameWithLogin(contents)) {
      const retry = await loginIfNeeded(contents)
      if (retry.result === 'captcha' || retry.result === 'missing' || retry.result === 'failed') {
        return null
      }
      if (await frameWithLogin(contents)) {
        return null
      }
    }
    const id = noticeId(address)
    if (id) {
      if (address !== list) {
        const opened = waitForFinish(contents, 25000)
        try {
          await contents.loadURL(address)
        } catch (error) {
          if (errorCode(error) !== 'ERR_ABORTED') {
            opened.cancel()
            throw error
          }
        }
        await opened.done
        await delay(2000)
        if (!(await frameWithLogin(contents))) {
          const direct = await collectNoticeBody(contents, id, readPdf)
          if (direct) return direct
        }
        const back = waitForFinish(contents, 25000)
        try {
          await contents.loadURL(list)
        } catch (error) {
          if (errorCode(error) !== 'ERR_ABORTED') {
            back.cancel()
            throw error
          }
        }
        await back.done
        await delay(1200)
      }
      const fetched = await collectNoticeBody(contents, id, readPdf)
      if (fetched) return fetched
      await openHiddenNotice(contents, address, list)
      for (let attempt = 0; attempt < 8; attempt += 1) {
        if (contents.isDestroyed() || contents.mainFrame.isDestroyed()) break
        const state = await runScript(contents.mainFrame, noticePageStateScript(id), 4000)
        if (state === 'detail') break
        await delay(600)
      }
    } else if (address !== list) {
      const opened = waitForFinish(contents, 20000)
      try {
        await contents.loadURL(address)
      } catch (error) {
        if (errorCode(error) !== 'ERR_ABORTED') {
          opened.cancel()
          throw error
        }
      }
      await opened.done
      if (await frameWithLogin(contents)) {
        return null
      }
    }
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const excerpt = await collectNoticeBody(contents, noticeId(address), readPdf)
      if (excerpt) return excerpt
      await delay(800)
    }
    return null
  } catch {
    return null
  } finally {
    clearTimeout(watchdog)
    if (!win.isDestroyed()) win.destroy()
  }
}

export async function readSignedPage(url: string): Promise<SignedPagePayload> {
  const address = pageAddress(url)
  if (!address) return { pageUrl: url, pageTitle: '', items: [], error: '只刷新公开的 http 或 https 网页' }
  await useDirectConnection()
  const win = new BrowserWindow({
    show: false,
    width: 1100,
    height: 800,
    skipTaskbar: true,
    focusable: true,
    hiddenInMissionControl: true,
    webPreferences: guestPreferences(),
  })
  win.setOpacity(0)
  win.setIgnoreMouseEvents(true)
  const contents = win.webContents
  const block = (event: { url: string; preventDefault: () => void }) => {
    if (!allowedNavigation(event.url)) event.preventDefault()
  }
  contents.on('will-navigate', block)
  contents.on('will-redirect', block)
  contents.on('will-frame-navigate', block)
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const watchdog = setTimeout(() => {
    if (!win.isDestroyed()) win.destroy()
  }, 70000)
  try {
    win.showInactive()
    const first = waitForFinish(contents, 25000)
    try {
      await contents.loadURL(address)
    } catch (error) {
      if (errorCode(error) !== 'ERR_ABORTED') {
        first.cancel()
        throw error
      }
    }
    await first.done
    let attempt = await loginIfNeeded(contents)
    if (attempt.result === 'captcha') {
      return { pageUrl: address, pageTitle: '', items: [], error: loginError('登录页有验证码，原来的条目还在', attempt.notice) }
    }
    if (attempt.result === 'missing') {
      return { pageUrl: address, pageTitle: '', items: [], error: '还没有保存学校账号，原来的条目还在' }
    }
    if (attempt.result === 'failed') {
      return { pageUrl: address, pageTitle: '', items: [], error: loginError('没有代填成功，原来的条目还在', attempt.notice) }
    }
    if (attempt.result === 'none') {
      await delay(1500)
      if (await frameWithLogin(contents)) attempt = await loginIfNeeded(contents)
      if (attempt.result === 'captcha') {
        return { pageUrl: address, pageTitle: '', items: [], error: loginError('登录页有验证码，原来的条目还在', attempt.notice) }
      }
      if (attempt.result === 'missing') {
        return { pageUrl: address, pageTitle: '', items: [], error: '还没有保存学校账号，原来的条目还在' }
      }
      if (attempt.result === 'failed') {
        return { pageUrl: address, pageTitle: '', items: [], error: loginError('没有代填成功，原来的条目还在', attempt.notice) }
      }
    } else {
      await delay(2000)
    }
    if (await frameWithLogin(contents)) {
      return await loginStillThere(contents, address, attempt.notice)
    }
    await reopenIfRedirected(contents, address)
    if (await frameWithLogin(contents)) {
      const returned = await loginIfNeeded(contents)
      if (returned.result === 'captcha' || returned.result === 'missing' || returned.result === 'failed') return loginResult(address, returned)
      if (await frameWithLogin(contents)) return await loginStillThere(contents, address, returned.notice)
    }
    let payload = await collectReady(contents)
    const entry = pageAddress(portalEntry(payload.pageTitle, payload.items) ?? '')
    const alreadyNotice = /pim|notice|news|announce|information/i.test(address)
    if (entry && entry !== address && !alreadyNotice) {
      const opened = waitForFinish(contents, 25000)
      try {
        await contents.loadURL(entry)
      } catch (error) {
        if (errorCode(error) !== 'ERR_ABORTED') {
          opened.cancel()
          throw error
        }
      }
      await opened.done
      const entered = await loginIfNeeded(contents)
      if (entered.result === 'captcha' || entered.result === 'missing' || entered.result === 'failed') return loginResult(address, entered)
      payload = await frameWithLogin(contents) ? { pageUrl: '', pageTitle: '', items: [], error: null } : await collectReady(contents)
    } else if (/登录|身份认证/.test(payload.pageTitle)) {
      payload = { pageUrl: '', pageTitle: '', items: [], error: null }
    }
    if (await frameWithLogin(contents)) {
      const late = await loginIfNeeded(contents)
      if (late.result === 'captcha' || late.result === 'missing' || late.result === 'failed') {
        return loginResult(address, late)
      }
      if (await frameWithLogin(contents)) return await loginStillThere(contents, address, late.notice)
      payload = await collectReady(contents)
    }
    if (payload.items.length === 0 && !(await frameWithLogin(contents)) && !contents.isDestroyed() && !contents.mainFrame.isDestroyed()) {
      const next = pageAddress(sameSiteSection(await runScript(contents.mainFrame, SECTION_URLS), address) ?? '')
      if (next && next !== address) {
        const opened = waitForFinish(contents, 25000)
        try {
          await contents.loadURL(next)
        } catch (error) {
          if (errorCode(error) !== 'ERR_ABORTED') {
            opened.cancel()
            throw error
          }
        }
        await opened.done
        const again = await loginIfNeeded(contents)
        if (again.result === 'captcha') {
          return { pageUrl: address, pageTitle: '', items: [], error: loginError('登录页有验证码，原来的条目还在', again.notice) }
        }
        if (again.result === 'missing') {
          return { pageUrl: address, pageTitle: '', items: [], error: '还没有保存学校账号，原来的条目还在' }
        }
        if (again.result === 'failed') {
          return { pageUrl: address, pageTitle: '', items: [], error: loginError('没有代填成功，原来的条目还在', again.notice) }
        }
        if (!(await frameWithLogin(contents))) payload = await collectReady(contents)
      }
    }
    if (payload.items.length === 0) {
      return { ...payload, pageUrl: address, error: '这个页面里没有读出通知标题，原来的条目还在' }
    }
    return { ...payload, pageUrl: address }
  } catch {
    return { pageUrl: address, pageTitle: '', items: [], error: '这个页面没有打开，原来的条目还在' }
  } finally {
    clearTimeout(watchdog)
    if (!win.isDestroyed()) win.destroy()
  }
}

function openPopup(options: BrowserWindowConstructorOptions): WebContents {
  const width = typeof options.width === 'number' && options.width >= 720 ? Math.min(Math.round(options.width), 1440) : 1100
  const height = typeof options.height === 'number' && options.height >= 560 ? Math.min(Math.round(options.height), 1100) : 760
  const pane = createPane({ width, height }, options)
  reveal(pane)
  return pane.guest.webContents
}

async function readGuest(pane: ReaderPane): Promise<void> {
  if (pane.guest.webContents.isDestroyed() || pane.reading) return
  pane.reading = true
  tellStatus(pane, '正在读取这一页…')
  try {
    const payload = await collect(pane.guest.webContents)
    publish(pane, payload)
  } catch {
    publish(pane, {
      pageUrl: '',
      pageTitle: '',
      items: [],
      error: '这一页没有读出来。请打开实际列出标题的那一页再试。',
    })
  } finally {
    pane.reading = false
  }
}

function loginResult(address: string, attempt: LoginAttempt): SignedPagePayload {
  if (attempt.result === 'captcha') {
    return { pageUrl: address, pageTitle: '', items: [], error: loginError('登录页有验证码，原来的条目还在', attempt.notice) }
  }
  if (attempt.result === 'missing') {
    return { pageUrl: address, pageTitle: '', items: [], error: '还没有保存学校账号，原来的条目还在' }
  }
  return { pageUrl: address, pageTitle: '', items: [], error: loginError('没有代填成功，原来的条目还在', attempt.notice) }
}

async function loginStillThere(contents: WebContents, address: string, notice: string | null): Promise<SignedPagePayload> {
  const kind = contents.isDestroyed() || contents.mainFrame.isDestroyed() ? 'none' : await runScript(contents.mainFrame, LOGIN_KIND)
  const message = kind === 'captcha' ? '登录页有验证码，原来的条目还在' : '还停在登录页，原来的条目还在'
  return { pageUrl: address, pageTitle: '', items: [], error: loginError(message, notice ?? (await readNotice(contents))) }
}

async function reopenIfRedirected(contents: WebContents, address: string): Promise<void> {
  if (contents.isDestroyed() || stayedOn(contents.getURL(), address)) return
  const opened = waitForFinish(contents, 20000)
  try {
    await contents.loadURL(address)
  } catch (error) {
    if (errorCode(error) !== 'ERR_ABORTED') {
      opened.cancel()
      throw error
    }
  }
  await opened.done
}

async function collectReady(contents: WebContents): Promise<SignedPagePayload> {
  const empty: SignedPagePayload = { pageUrl: '', pageTitle: '', items: [], error: null }
  let payload = empty
  for (let attempt = 0; attempt < 8; attempt += 1) {
    if (contents.isDestroyed() || (await frameWithLogin(contents))) return empty
    payload = await collect(contents)
    if (payload.items.length > 0) {
      if (await frameWithLogin(contents)) return empty
      return payload
    }
    await delay(1500)
  }
  return payload
}

async function collect(contents: WebContents): Promise<SignedPagePayload> {
  const frame = contents.mainFrame
  if (frame.isDestroyed()) {
    return { pageUrl: '', pageTitle: '', items: [], error: '请先打开要读取的网页' }
  }
  let pageUrl = contents.getURL()
  let pageTitle = ''
  try {
    const month = await runScript(frame, MONTH_NOTICES, 8000)
    const monthItems = linksFrom(month)
    if (monthItems.length > 0) {
      const record = month as { title?: unknown; url?: unknown }
      if (typeof record.title === 'string') pageTitle = record.title
      if (typeof record.url === 'string' && record.url) pageUrl = record.url
      const address = pageAddress(pageUrl)
      if (address) return { pageUrl: address, pageTitle: pageTitle.trim().slice(0, 120), items: uniqueLinks(monthItems), error: null }
    }
  } catch {
    pageUrl = contents.getURL()
  }
  const merged: SignedLink[] = []
  for (const child of frame.framesInSubtree) {
    if (child.isDestroyed() || child.detached) continue
    try {
      const raw: unknown = await runScript(child, READ_PAGE, 5000)
      if (child === frame && raw && typeof raw === 'object') {
        const record = raw as { title?: unknown; url?: unknown }
        pageTitle = typeof record.title === 'string' ? record.title : ''
        if (typeof record.url === 'string' && record.url) pageUrl = record.url
      }
      merged.push(...linksFrom(raw))
    } catch {
      continue
    }
  }
  const address = pageAddress(pageUrl)
  if (!address) return { pageUrl: '', pageTitle: '', items: [], error: '请先打开要读取的网页' }
  const items = uniqueLinks(merged)
  if (items.length === 0) {
    return {
      pageUrl: address,
      pageTitle: pageTitle.trim().slice(0, 120),
      items: [],
      error: '这一页没有读出链接。请打开实际列出标题的那一页再读取。',
    }
  }
  return { pageUrl: address, pageTitle: pageTitle.trim().slice(0, 120), items, error: null }
}

function linksFrom(value: unknown): SignedLink[] {
  if (!value || typeof value !== 'object' || !Array.isArray((value as { items?: unknown }).items)) return []
  const items: SignedLink[] = []
  for (const item of (value as { items: unknown[] }).items) {
    if (!item || typeof item !== 'object') continue
    const title = String((item as { title?: unknown }).title ?? '').replace(/\s+/g, ' ').trim()
    const url = pageAddress(String((item as { url?: unknown }).url ?? ''))
    if (!url || title.length < 4 || title.length > 200 || NAV.has(title.toLowerCase())) continue
    if (title.includes('@') || title.includes('未读邮件')) continue
    const publishedAt = (item as { publishedAt?: unknown }).publishedAt
    items.push({ title, url, publishedAt: typeof publishedAt === 'string' && publishedAt ? publishedAt : null })
  }
  return items
}

function uniqueLinks(items: SignedLink[]): SignedLink[] {
  const seen = new Set<string>()
  const out: SignedLink[] = []
  for (const item of items) {
    if (seen.has(item.url)) continue
    seen.add(item.url)
    out.push(item)
    if (out.length >= MAX_ITEMS) break
  }
  return out
}

function publish(pane: ReaderPane, payload: SignedPagePayload): void {
  latest = payload
  deliver?.(payload)
  tellStatus(pane, payload.error ?? `读到 ${payload.items.length} 条，将写入资讯。`)
}

function tellLocation(pane: ReaderPane, url: string): void {
  if (pane.toolbar.webContents.isDestroyed()) return
  pane.toolbar.webContents.send('lifeos:signed-in-location', url)
}

function tellStatus(pane: ReaderPane, text: string): void {
  if (pane.toolbar.webContents.isDestroyed()) return
  pane.toolbar.webContents.send('lifeos:signed-in-status', text)
}

export function pageAddress(value: string): string | null {
  const text = value.trim()
  if (!text) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.username || url.password) return null
  const host = url.hostname.replace(/\.$/, '').toLowerCase()
  if (!host || isBlockedHost(host)) return null
  const full = url.toString()
  if (full.length > 2000) return null
  return full
}

function allowedNavigation(value: string): boolean {
  return value === 'about:blank' || pageAddress(value) !== null
}

function isBlockedHost(host: string): boolean {
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host.includes(':')) {
    const plain = host.split('%')[0]
    if (plain === '::' || plain === '::1') return true
    if (plain.startsWith('fe80:') || plain.startsWith('fc') || plain.startsWith('fd')) return true
    return false
  }
  const parts = host.split('.')
  if (parts.length !== 4) return false
  const numbers = parts.map((part) => Number(part))
  if (numbers.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false
  const [a, b] = numbers
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a >= 224) return true
  return false
}

function toolbarFile(): string {
  const file = path.join(app.getPath('userData'), 'signed-in-toolbar.html')
  writeFileSync(file, toolbarHtml())
  return file
}

function toolbarHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>登录后读取</title>
  <style>
    html, body { margin: 0; height: 100%; background: #f3f3f5; color: #1c1c1e; font: 13px/1.4 -apple-system, "Segoe UI", sans-serif; }
    form { display: flex; gap: 6px; padding: 10px 12px 0; }
    input { flex: 1; min-width: 0; height: 28px; border: 1px solid #d0d0d4; border-radius: 6px; padding: 0 8px; background: #fff; }
    button { height: 28px; border-radius: 6px; border: 1px solid #d0d0d4; background: #fff; padding: 0 10px; }
    #read, #account button[type="submit"] { background: #1c1c1e; color: #fff; border-color: #1c1c1e; }
    p { margin: 6px 12px 0; color: #666; }
  </style>
</head>
<body>
  <form id="bar">
    <button type="button" id="back">后退</button>
    <button type="button" id="forward">前进</button>
    <input id="url" aria-label="网址" placeholder="https://" />
    <button type="submit">打开</button>
    <button type="button" id="read">读取这一页</button>
    <button type="button" id="logout">退出登录</button>
  </form>
  <form id="account">
    <input id="user" aria-label="学校账号" placeholder="学校账号" autocomplete="off" />
    <input id="secret" aria-label="学校密码" type="password" placeholder="学校密码" autocomplete="off" />
    <button type="submit">保存账号</button>
    <button type="button" id="forget">清除账号</button>
  </form>
  <p id="account-note"></p>
  <p id="status">这个窗口只在登录遇到验证码时使用。读到的链接会直接写入资讯。Cookie 不会写入数据库。</p>
  <script>
    const status = document.getElementById('status')
    const input = document.getElementById('url')
    const bridge = window.lifeos
    if (!bridge || !bridge.signedInNavigate) {
      status.textContent = '这个窗口没有连上 LifeOS'
    } else {
      let editing = false
      input.addEventListener('focus', () => { editing = true })
      input.addEventListener('blur', () => { editing = false })
      bridge.onSignedInLocation((value) => { if (!editing) input.value = value })
      bridge.onSignedInStatus((value) => { status.textContent = value })
      document.getElementById('back').addEventListener('click', () => { void bridge.signedInBack() })
      document.getElementById('forward').addEventListener('click', () => { void bridge.signedInForward() })
      document.getElementById('read').addEventListener('click', () => { void bridge.signedInRead() })
      document.getElementById('logout').addEventListener('click', () => { void bridge.signedInLogout() })
      document.getElementById('bar').addEventListener('submit', (event) => {
        event.preventDefault()
        void bridge.signedInNavigate(input.value)
      })
      const note = document.getElementById('account-note')
      const user = document.getElementById('user')
      const secret = document.getElementById('secret')
      async function refreshAccount() {
        if (!bridge.schoolLoginSaved) return
        const saved = await bridge.schoolLoginSaved()
        note.textContent = saved
          ? '已保存。只有账号和密码的登录页会自动提交。密码加密存在本机，不进数据库、备份和模型。'
          : '可以保存一组学校账号。出现验证码时仍要自己完成。'
      }
      void refreshAccount()
      document.getElementById('account').addEventListener('submit', (event) => {
        event.preventDefault()
        void bridge.saveSchoolLogin(user.value, secret.value).then(() => {
          secret.value = ''
          user.value = ''
          return refreshAccount()
        }).catch((error) => {
          note.textContent = error && error.message ? error.message : '没有保存账号'
        })
      })
      document.getElementById('forget').addEventListener('click', () => {
        void bridge.clearSchoolLogin().then(() => refreshAccount())
      })
    }
  </script>
</body>
</html>`
}
