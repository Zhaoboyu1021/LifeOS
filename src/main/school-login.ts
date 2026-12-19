import { chmod, readFile, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { safeStorage } from 'electron'

let directory = ''

type StoredLogin = {
  username: string
  password: string
  pages: string[]
}

export function setSchoolLoginDirectory(dir: string): void {
  directory = dir
}

function loginFile(): string {
  if (!directory) throw new Error('数据目录还没有准备好')
  return path.join(directory, 'school-login.bin')
}

async function readStored(): Promise<StoredLogin | null> {
  if (!directory || !safeStorage.isAsyncEncryptionAvailable()) return null
  try {
    const encrypted = await readFile(loginFile())
    const decrypted = await safeStorage.decryptStringAsync(encrypted)
    const parsed: unknown = JSON.parse(decrypted.result)
    if (!parsed || typeof parsed !== 'object') return null
    const record = parsed as { username?: unknown; password?: unknown; pages?: unknown }
    if (typeof record.username !== 'string' || typeof record.password !== 'string' || !record.username || !record.password) return null
    const pages = Array.isArray(record.pages)
      ? record.pages.filter((item): item is string => typeof item === 'string' && item.length > 0).slice(0, 8)
      : []
    return { username: record.username, password: record.password, pages }
  } catch {
    return null
  }
}

async function writeStored(value: StoredLogin): Promise<void> {
  if (!safeStorage.isAsyncEncryptionAvailable()) throw new Error('系统加密不可用，没有保存账号')
  const encrypted = await safeStorage.encryptStringAsync(JSON.stringify(value))
  await writeFile(loginFile(), encrypted, { mode: 0o600 })
  await chmod(loginFile(), 0o600)
}

export async function saveSchoolLogin(username: string, password: string): Promise<void> {
  const name = username.trim()
  if (!name || !password) throw new Error('账号和密码都要填')
  if (name.length > 200 || password.length > 200) throw new Error('账号或密码太长')
  const current = await readStored()
  await writeStored({ username: name, password, pages: current?.pages ?? [] })
}

export async function saveSchoolPage(page: string, username: string, password: string): Promise<void> {
  const current = await readStored()
  const name = username.trim() || current?.username || ''
  const secret = password || current?.password || ''
  if (!name || !secret) throw new Error('先填写学校账号和密码')
  if (name.length > 200 || secret.length > 200) throw new Error('账号或密码太长')
  const address = page.trim()
  if (!address) throw new Error('先填写要刷新的页面')
  const pages = [address, ...(current?.pages ?? []).filter((item) => item !== address)].slice(0, 8)
  await writeStored({ username: name, password: secret, pages })
}

export async function schoolPages(): Promise<string[]> {
  return (await readStored())?.pages ?? []
}

export async function forgetSchoolPage(page: string): Promise<void> {
  const current = await readStored()
  if (!current) return
  const address = page.trim()
  if (!address) return
  const pages = current.pages.filter((item) => item !== address)
  if (pages.length === current.pages.length) return
  await writeStored({ username: current.username, password: current.password, pages })
}

export async function readSchoolLogin(): Promise<{ username: string; password: string } | null> {
  const stored = await readStored()
  if (!stored) return null
  return { username: stored.username, password: stored.password }
}

export async function schoolLoginSaved(): Promise<boolean> {
  return (await readSchoolLogin()) !== null
}

export async function clearSchoolLogin(): Promise<void> {
  if (!directory) return
  await unlink(loginFile()).catch(() => undefined)
}
