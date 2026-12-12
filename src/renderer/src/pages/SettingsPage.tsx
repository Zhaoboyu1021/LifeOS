import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { useState } from 'react'

import { TagSuggestions } from '@/components/TagSuggestions'
import { ApiError, addInterest, deleteInterest, fetchInterests, fetchModelStatus, testModelConnection } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { AppSettings, LifeOsSession, LoginItemState, RecognitionSettings } from '@/types'

const themes: { id: AppSettings['theme']; label: string }[] = [
  { id: 'system', label: '跟随系统' },
  { id: 'light', label: '浅色' },
  { id: 'dark', label: '深色' },
]

const closeBehaviors: { id: AppSettings['window_close']; label: string }[] = [
  { id: 'tray', label: '关闭窗口后留在托盘' },
  { id: 'quit', label: '关闭窗口时退出' },
]

export function SettingsPage({
  session,
  theme,
  windowClose,
  openAtLogin,
  loginState,
  recognition,
  pending,
  error,
  onTheme,
  onWindowClose,
  onOpenAtLogin,
  onRecognition,
}: {
  session: LifeOsSession
  theme: AppSettings['theme']
  windowClose: AppSettings['window_close']
  openAtLogin: boolean
  loginState: LoginItemState | null
  recognition: RecognitionSettings
  pending: boolean
  error: string | null
  onTheme: (theme: AppSettings['theme']) => void
  onWindowClose: (behavior: AppSettings['window_close']) => void
  onOpenAtLogin: (enabled: boolean) => void
  onRecognition: (recognition: RecognitionSettings) => void
}) {
  const [modelForm, setModelForm] = useState(recognition)
  return (
    <div className="h-full overflow-auto px-6 py-6">
      <h1 className="text-[28px] leading-9 font-semibold">设置</h1>
      <ProfileTags session={session} />
      <section className="mt-6 max-w-xl rounded-2xl bg-card px-4 py-4">
        <h2 className="text-[13px] font-medium text-muted-foreground">外观</h2>
        <div className="mt-3 inline-flex rounded-full bg-muted p-0.5" role="radiogroup" aria-label="主题">
          {themes.map((item) => (
            <label
              key={item.id}
              className={cn(
                'inline-flex h-7 cursor-pointer items-center rounded-full px-3 text-[13px]',
                theme === item.id && 'bg-card font-medium shadow-[0_1px_2px_rgba(0,0,0,0.08)]',
              )}
            >
              <input
                type="radio"
                name="theme"
                value={item.id}
                className="sr-only"
                checked={theme === item.id}
                disabled={pending}
                onChange={() => onTheme(item.id)}
              />
              {item.label}
            </label>
          ))}
        </div>
      </section>
      <section className="mt-3 max-w-xl rounded-2xl bg-card px-4 py-4">
        <h2 className="text-[13px] font-medium text-muted-foreground">关闭窗口</h2>
        <div className="mt-3 flex flex-col gap-2" role="radiogroup" aria-label="关闭窗口">
          {closeBehaviors.map((item) => (
            <label key={item.id} className="inline-flex h-8 items-center gap-2 text-[13px]">
              <input
                type="radio"
                name="window-close"
                value={item.id}
                checked={windowClose === item.id}
                disabled={pending}
                onChange={() => onWindowClose(item.id)}
              />
              {item.label}
            </label>
          ))}
        </div>
        <p className="mt-2 text-[12px] leading-5 text-muted-foreground">留在托盘时，提醒调度会继续运行。从托盘选择退出后，调度会停止。</p>
      </section>
      <section className="mt-3 max-w-xl rounded-2xl bg-card px-4 py-4">
        <h2 className="text-[13px] font-medium text-muted-foreground">开机启动</h2>
        <label className="mt-3 inline-flex h-8 items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={openAtLogin}
            disabled={pending}
            onChange={(event) => onOpenAtLogin(event.target.checked)}
          />
          登录后打开 LifeOS
        </label>
        <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
          这个选项会保存在本机。只有安装后的应用才会向系统登记。当前应用没有 Apple 签名，macOS 可能不会真正在登录时打开它。
          {loginState && !loginState.applied ? ' 这次没有改系统登录项。' : ''}
          {loginState?.applied && openAtLogin && !loginState.openAtLogin ? ' 系统还没有允许登录时打开。' : ''}
        </p>
      </section>
      <section className="mt-3 max-w-xl rounded-2xl bg-card px-4 py-4">
        <h2 className="text-[13px] font-medium text-muted-foreground">模型</h2>
        <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
          默认使用本机文本提取和 OCR。秘书使用这里的地址和模型。上传文件仍要先选择多模态，并在上传时勾选授权。密钥由系统加密保存在本机，不写入数据库。
        </p>
        <div className="mt-3 flex gap-2" role="radiogroup" aria-label="识别方式">
          <label className="inline-flex h-8 items-center gap-2 text-[13px]">
            <input
              type="radio"
              name="recognition-mode"
              checked={modelForm.mode === 'local'}
              onChange={() => setModelForm({ ...modelForm, mode: 'local' })}
            />
            本地
          </label>
          <label className="inline-flex h-8 items-center gap-2 text-[13px]">
            <input
              type="radio"
              name="recognition-mode"
              checked={modelForm.mode === 'multimodal'}
              onChange={() => setModelForm({ ...modelForm, mode: 'multimodal' })}
            />
            多模态
          </label>
        </div>
        <label className="mt-3 block text-[13px]">
          模型地址
          <input
            value={modelForm.base_url ?? ''}
            onChange={(event) => setModelForm({ ...modelForm, base_url: event.target.value || null })}
            placeholder="https://example.com/v1"
            className="mt-1 h-8 w-full rounded-[8px] border-0 bg-muted px-2"
          />
        </label>
        <label className="mt-3 block text-[13px]">
          模型名称
          <input
            value={modelForm.model ?? ''}
            onChange={(event) => setModelForm({ ...modelForm, model: event.target.value || null })}
            className="mt-1 h-8 w-full rounded-[8px] border-0 bg-muted px-2"
          />
        </label>
        <button
          type="button"
          disabled={pending}
          onClick={() => onRecognition(modelForm)}
          className="mt-3 h-8 rounded-full bg-primary px-4 text-[13px] text-primary-foreground disabled:opacity-40"
        >
          保存模型设置
        </button>
        <ModelKey session={session} />
        {error ? <p className="mt-3 text-[13px] text-destructive">{error}</p> : null}
      </section>
      <section className="mt-3 max-w-xl rounded-2xl bg-card px-4 py-4">
        <h2 className="text-[13px] font-medium text-muted-foreground">关于</h2>
        <p className="mt-2 text-[13px] leading-6 text-muted-foreground">
          LifeOS 1.1.0。本地优先的学生个人秘书。日历、待办和提醒都保存在这台电脑的 SQLite 里。导出和清除历史还没有做。
        </p>
        <DataDirectory />
      </section>
    </div>
  )
}

function ProfileTags({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const interests = useQuery({ queryKey: ['interests'], queryFn: () => fetchInterests(session) })
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const tags = interests.data?.items ?? []
  const add = useMutation({
    mutationFn: (value: string) => addInterest(session, value),
    onSuccess: (interest) => {
      setDraft('')
      setMessage(`已加入「${interest.value}」`)
      void queryClient.invalidateQueries({ queryKey: ['interests'] })
      void queryClient.invalidateQueries({ queryKey: ['information'] })
      void queryClient.invalidateQueries({ queryKey: ['today'] })
    },
    onError: (reason: unknown) => setMessage(reason instanceof ApiError ? reason.message : '标签没有加入'),
  })
  const remove = useMutation({
    mutationFn: (interestId: string) => deleteInterest(session, interestId),
    onSuccess: () => {
      setMessage(null)
      void queryClient.invalidateQueries({ queryKey: ['interests'] })
      void queryClient.invalidateQueries({ queryKey: ['information'] })
      void queryClient.invalidateQueries({ queryKey: ['today'] })
    },
    onError: (reason: unknown) => setMessage(reason instanceof ApiError ? reason.message : '标签没有取消'),
  })

  function submit(value: string) {
    const trimmed = value.trim()
    if (!trimmed || add.isPending) return
    add.mutate(trimmed)
  }

  return (
    <section className="mt-6 max-w-xl rounded-2xl bg-card px-4 py-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[13px] font-medium text-muted-foreground">用户画像</h2>
        <button
          type="button"
          aria-label="添加标签"
          onClick={() => setOpen((current) => !current)}
          className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-muted"
        >
          <Search size={15} />
        </button>
      </div>
      <p className="mt-2 text-[12px] leading-5 text-muted-foreground">这些标签来自你保存的兴趣和搜索。资讯会按它们优先显示相关内容。</p>
      {interests.isLoading ? <p className="mt-3 text-[13px] text-muted-foreground">正在读取标签。</p> : null}
      {interests.isError ? <p className="mt-3 text-[13px] text-destructive">标签读取失败。</p> : null}
      {!interests.isLoading && tags.length === 0 ? <p className="mt-3 text-[13px] text-muted-foreground">还没有标签。</p> : null}
      {tags.length > 0 ? (
        <ul className="mt-4 flex flex-wrap gap-x-3 gap-y-4">
          {tags.map((tag) => (
            <li key={tag.id ?? tag.value} className="relative">
              <span className="inline-flex h-8 items-center rounded-full bg-muted px-3 text-[13px]">{tag.value}</span>
              {tag.id ? (
                <button
                  type="button"
                  aria-label={`取消${tag.value}`}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(tag.id!)}
                  className="absolute left-0 top-0 flex h-4 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card text-[11px] leading-none"
                >
                  ×
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {open ? (
        <form
          className="mt-3"
          onSubmit={(event) => {
            event.preventDefault()
            submit(draft)
          }}
        >
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            aria-label="搜索标签"
            placeholder="搜索或输入标签"
            className="h-8 w-full rounded-full bg-muted px-3 text-[13px]"
          />
          <TagSuggestions query={draft} onPick={submit} />
        </form>
      ) : null}
      {message ? <p className="mt-3 text-[13px]">{message}</p> : null}
    </section>
  )
}

function DataDirectory() {
  const directory = useQuery({
    queryKey: ['data-dir'],
    queryFn: async () => {
      if (!window.lifeos?.getDataDir) return null
      return window.lifeos.getDataDir()
    },
  })
  if (!directory.data) return null
  return <p className="mt-2 text-[12px] leading-5 text-muted-foreground">数据目录：{directory.data}</p>
}

function ModelKey({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const statusQuery = useQuery({ queryKey: ['model-status'], queryFn: () => fetchModelStatus(session) })
  const [apiKey, setApiKey] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: async () => {
      if (!window.lifeos?.saveModelKey) throw new Error('只有桌面应用可以加密保存密钥')
      await window.lifeos.saveModelKey(apiKey)
    },
    onSuccess: () => {
      setApiKey('')
      setMessage('密钥已加密保存在本机')
      void queryClient.invalidateQueries({ queryKey: ['model-status'] })
    },
    onError: (reason: unknown) => setMessage(reason instanceof Error ? reason.message : '密钥没有保存'),
  })
  const clear = useMutation({
    mutationFn: async () => {
      if (!window.lifeos?.clearModelKey) throw new Error('只有桌面应用可以清除密钥')
      await window.lifeos.clearModelKey()
    },
    onSuccess: () => {
      setMessage('本机密钥已清除')
      void queryClient.invalidateQueries({ queryKey: ['model-status'] })
    },
    onError: (reason: unknown) => setMessage(reason instanceof Error ? reason.message : '密钥没有清除'),
  })
  const test = useMutation({
    mutationFn: () => testModelConnection(session),
    onSuccess: (result) => setMessage(result.message),
    onError: (reason: unknown) => setMessage(reason instanceof ApiError ? reason.message : '模型没有连上'),
  })
  return (
    <div className="mt-4 border-t border-border pt-3">
      <p className="text-[12px] leading-5 text-muted-foreground">
        {statusQuery.isLoading
          ? '正在读取密钥状态。'
          : statusQuery.data?.key_saved
            ? '本机已经保存密钥。'
            : '还没有保存密钥。'}
        密钥不会写入数据库。
      </p>
      <label className="mt-3 block text-[13px]">
        模型密钥
        <input
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
          className="mt-1 h-8 w-full rounded-[8px] border-0 bg-muted px-2"
        />
      </label>
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={!apiKey.trim() || save.isPending} onClick={() => save.mutate()} className="h-8 rounded-full bg-primary px-3 text-[13px] text-primary-foreground disabled:opacity-40">
          加密保存
        </button>
        <button type="button" disabled={clear.isPending} onClick={() => clear.mutate()} className="h-8 rounded-full bg-muted px-3 text-[13px]">
          清除密钥
        </button>
        <button type="button" disabled={test.isPending} onClick={() => test.mutate()} className="h-8 rounded-full bg-muted px-3 text-[13px]">
          测试连接
        </button>
      </div>
      {message ? <p className="mt-3 text-[13px]">{message}</p> : null}
    </div>
  )
}
