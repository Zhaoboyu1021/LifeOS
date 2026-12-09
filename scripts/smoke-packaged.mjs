import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { chromium } from 'playwright'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const executable = path.join(root, 'release', 'mac-arm64', 'LifeOS.app', 'Contents', 'MacOS', 'LifeOS')
const port = '9229'

async function waitForDebugger() {
  const started = Date.now()
  let lastError = '调试端口还没有打开'
  while (Date.now() - started < 45_000) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`)
      if (response.ok) return Date.now() - started
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  throw new Error(lastError)
}

const dataDir = await mkdtemp(path.join(tmpdir(), 'lifeos-smoke-'))
const child = spawn(executable, [], {
  env: {
    ...process.env,
    LIFEOS_USER_DATA: dataDir,
    LIFEOS_REMOTE_DEBUGGING_PORT: port,
  },
  stdio: 'inherit',
})

try {
  const readyMs = await waitForDebugger()
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
  let page
  const deadline = Date.now() + 40_000
  while (Date.now() < deadline) {
    const opened = browser.contexts().flatMap((context) => context.pages())
    page = opened.find((item) => item.url().includes('index.html'))
    if (page) break
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  if (!page) throw new Error('安装包没有打开窗口')
  await page.getByRole('radio', { name: /学生/ }).click()
  await page.getByRole('button', { name: '继续' }).click()
  await page.getByRole('button', { name: '跳过并进入' }).click()
  await page.getByRole('heading', { name: '你好' }).waitFor()
  await page.getByRole('button', { name: '日历' }).click()
  await page.getByRole('button', { name: '新建日程' }).click()
  await page.getByRole('textbox', { name: '标题' }).fill('打包验收')
  await page.getByRole('button', { name: '保存' }).click()
  await page.getByRole('button', { name: /打包验收/ }).waitFor()
  await page.getByRole('button', { name: '待办' }).click()
  await page.locator('form').getByRole('textbox', { name: '标题' }).fill('打包待办')
  await page.getByRole('button', { name: '添加' }).click()
  await page.getByText('打包待办').waitFor()
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByText('登录后打开 LifeOS').waitFor()
  console.log(`SMOKE_OK ready_ms=${readyMs}`)
  await browser.close()
} finally {
  child.kill('SIGTERM')
  await new Promise((resolve) => child.once('exit', resolve))
  await rm(dataDir, { recursive: true, force: true })
}
