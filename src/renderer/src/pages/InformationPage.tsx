import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type MouseEvent } from 'react'

import { ErrorBlock, LoadingBlock } from '@/components/StatusBlock'
import { TagSuggestions } from '@/components/TagSuggestions'
import { Button } from '@/components/ui/button'
import { addInterest, ApiError, deleteInformation, deleteSource, fetchInformation, fetchProfile, fetchSources, refreshSource, searchInformation, sendFeedback } from '@/lib/api'
import { categoryLabels } from '@/lib/tags'
import type { LifeOsSession } from '@/types'

export function InformationPage({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const [query, setQuery] = useState('')
  const [majorQuery, setMajorQuery] = useState('')
  const [roleQuery, setRoleQuery] = useState('')
  const [category, setCategory] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [searchNote, setSearchNote] = useState<string | null>(null)
  const [tagMessage, setTagMessage] = useState<string | null>(null)
  const [searching, setSearching] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number; label: string; run: () => Promise<void> } | null>(null)
  const majorTouched = useRef(false)
  const profileQuery = useQuery({ queryKey: ['profile'], queryFn: () => fetchProfile(session), retry: false })
  useEffect(() => {
    if (!majorTouched.current && profileQuery.data?.major) setMajorQuery(profileQuery.data.major)
  }, [profileQuery.data])
  useEffect(() => {
    if (!menu) return
    function close() {
      setMenu(null)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setMenu(null)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', close, true)
    }
  }, [menu])
  const sourcesQuery = useQuery({ queryKey: ['sources'], queryFn: () => fetchSources(session) })
  const itemsQuery = useQuery({
    queryKey: ['information', query, category],
    queryFn: () => fetchInformation(session, { q: query, category }),
    placeholderData: keepPreviousData,
  })
  const tagMutation = useMutation({
    mutationFn: (value: string) => addInterest(session, value),
    onSuccess: (interest) => {
      setTagMessage(`已把「${interest.value}」加入画像，之后会优先显示相关资讯。`)
      setFormError(null)
      void queryClient.invalidateQueries({ queryKey: ['interests'] })
      void queryClient.invalidateQueries({ queryKey: ['information'] })
      void queryClient.invalidateQueries({ queryKey: ['today'] })
    },
    onError: (error) => setFormError(error instanceof ApiError ? error.message : '标签没有写入画像'),
  })
  async function saveTag(value: string) {
    const trimmed = value.trim()
    const major = majorQuery.trim()
    const role = roleQuery.trim()
    if ((!trimmed && !major && !role) || searching) return
    if (trimmed) {
      setQuery(trimmed)
      tagMutation.mutate(trimmed)
    }
    setSearching(true)
    try {
      const result = await searchInformation(session, trimmed, { major, role })
      setCategory(result.category && result.category !== 'custom' ? result.category : '')
      setFormError(result.error)
      setSearchNote(result.note)
      reloadInformation()
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : '没有搜到新的公开资讯')
    } finally {
      setSearching(false)
    }
  }
  const pendingRef = useRef(new Set<string>())
  const [pendingIds, setPendingIds] = useState<string[]>([])
  const [refreshingAll, setRefreshingAll] = useState(false)
  const [refreshError, setRefreshError] = useState<string | null>(null)
  function rememberPending() {
    setPendingIds([...pendingRef.current])
  }
  function reloadInformation() {
    void queryClient.invalidateQueries({ queryKey: ['sources'] })
    void queryClient.invalidateQueries({ queryKey: ['information'] })
    void queryClient.invalidateQueries({ queryKey: ['competitions'] })
    void queryClient.invalidateQueries({ queryKey: ['papers'] })
    void queryClient.invalidateQueries({ queryKey: ['today'] })
  }
  async function refreshOne(sourceId: string): Promise<string | null> {
    if (pendingRef.current.has(sourceId)) return null
    pendingRef.current.add(sourceId)
    rememberPending()
    try {
      const result = await refreshSource(session, sourceId)
      reloadInformation()
      return result.error
    } catch (error) {
      return error instanceof ApiError ? error.message : '刷新失败'
    } finally {
      pendingRef.current.delete(sourceId)
      rememberPending()
    }
  }
  async function refreshSelected(sourceId: string) {
    setRefreshError(await refreshOne(sourceId))
  }
  function openMenu(event: MouseEvent, label: string, run: () => Promise<void>) {
    event.preventDefault()
    setMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 160)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 48)),
      label,
      run,
    })
  }
  async function removeItem(itemId: string) {
    try {
      await deleteInformation(session, itemId)
      setFormError(null)
      reloadInformation()
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : '删除失败')
    }
  }
  async function removeSource(sourceId: string) {
    try {
      await deleteSource(session, sourceId)
      setFormError(null)
      reloadInformation()
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : '删除失败')
    }
  }
  async function refreshAll(sourceIds: string[]) {
    setRefreshingAll(true)
    setRefreshError(null)
    const errors: string[] = []
    try {
      for (const sourceId of sourceIds) {
        const error = await refreshOne(sourceId)
        if (error) errors.push(error)
      }
    } finally {
      setRefreshingAll(false)
    }
    setRefreshError(errors.length > 0 ? errors.join('；') : null)
  }

  if ((sourcesQuery.isLoading && !sourcesQuery.data) || (itemsQuery.isLoading && !itemsQuery.data)) {
    return <LoadingBlock label="正在读取资讯" />
  }
  if (sourcesQuery.isError || !sourcesQuery.data || itemsQuery.isError || !itemsQuery.data) {
    const error = sourcesQuery.error ?? itemsQuery.error
    return (
      <ErrorBlock
        message={error instanceof ApiError ? error.message : '资讯读取失败'}
        onRetry={() => {
          void sourcesQuery.refetch()
          void itemsQuery.refetch()
        }}
      />
    )
  }

  const sources = sourcesQuery.data.items
  const failed = sources.filter((source) => source.last_status === 'error')

  return (
    <div className="h-full overflow-auto px-6 py-6">
      <h1 className="text-[28px] leading-9 font-semibold tracking-tight">资讯</h1>
      <p className="mt-2 text-[13px] text-muted-foreground">
        没有填写专业和岗位时，实习招聘搜索公开的实习页面。填了专业或岗位后，会按这个词重新搜索岗位，换一个专业结果会跟着换。其他关键词仍从论文等已有来源采集。来源连不上时保留上次的结果，不补写新内容。
      </p>
      <form
        className="mt-4"
        onSubmit={(event) => {
          event.preventDefault()
          void saveTag(query)
        }}
      >
        <div className="flex flex-wrap gap-2">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="搜索资讯"
            placeholder="搜索资讯，例如实习"
            className="h-8 min-w-56 rounded-md border border-border bg-background px-2 text-[13px]"
          />
          <input
            value={majorQuery}
            onChange={(event) => {
              majorTouched.current = true
              setMajorQuery(event.target.value)
            }}
            aria-label="专业"
            placeholder="专业，例如计算机"
            className="h-8 min-w-40 rounded-md border border-border bg-background px-2 text-[13px]"
          />
          <input
            value={roleQuery}
            onChange={(event) => setRoleQuery(event.target.value)}
            aria-label="岗位"
            placeholder="岗位，例如算法"
            className="h-8 min-w-40 rounded-md border border-border bg-background px-2 text-[13px]"
          />
          <Button type="submit" variant="outline" disabled={searching}>
            {searching ? '正在搜索' : '搜索'}
          </Button>
        </div>
        <TagSuggestions query={query} onPick={(value) => void saveTag(value)} />
        {tagMessage ? <p className="mt-2 text-[12px] text-muted-foreground">{tagMessage}</p> : null}
        {searchNote ? <p className="mt-2 text-[12px] text-muted-foreground">{searchNote}</p> : null}
      </form>
      {formError ? <p className="mt-2 text-[13px] text-destructive">{formError}</p> : null}
      {sources.length === 0 ? (
        <p className="mt-6 text-[13px] text-muted-foreground">还没有添加信息源。</p>
      ) : (
        <>
          <div className="mt-4 flex justify-end">
            <Button
              variant="outline"
              aria-label="全部刷新"
              disabled={refreshingAll || pendingIds.length > 0}
              onClick={() => void refreshAll(sources.map((source) => source.id))}
            >
              {refreshingAll ? '正在刷新' : '全部刷新'}
            </Button>
          </div>
          <ul className="mt-2 space-y-2">
            {sources.map((source) => {
              const refreshing = pendingIds.includes(source.id)
              return (
                <li
                  key={source.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2"
                  onContextMenu={(event) => openMenu(event, source.name, () => removeSource(source.id))}
                >
                  <div>
                    <p className="text-[13px] font-medium">{source.name}</p>
                    <p className="text-[12px] text-muted-foreground">
                      {categoryLabels[source.category]} · {source.endpoint}
                    </p>
                    {source.last_error ? <p className="text-[12px] text-destructive">{source.last_error}</p> : null}
                  </div>
                  <Button
                    variant="outline"
                    aria-label={`${source.name}刷新`}
                    disabled={refreshing || refreshingAll}
                    onClick={() => void refreshSelected(source.id)}
                  >
                    {refreshing ? '正在刷新' : '刷新'}
                  </Button>
                </li>
              )
            })}
          </ul>
        </>
      )}
      {failed.length > 0 ? (
        <p className="mt-3 text-[13px] text-destructive">这些来源本次没有更新：{failed.map((source) => source.name).join('、')}。已有条目仍在下面。</p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="资讯类别">
        <Button type="button" variant={category === '' ? 'default' : 'outline'} aria-pressed={category === ''} onClick={() => setCategory('')}>
          全部
        </Button>
        {Object.entries(categoryLabels).map(([id, label]) => (
          <Button
            key={id}
            type="button"
            variant={category === id ? 'default' : 'outline'}
            aria-pressed={category === id}
            onClick={() => setCategory(id)}
          >
            {label}
          </Button>
        ))}
      </div>
      {itemsQuery.data.items.length === 0 ? (
        <p className="mt-4 text-[13px] text-muted-foreground">
          {query.trim() ? `没有找到和「${query.trim()}」相关的公开条目。` : '没有匹配的资讯。'}
        </p>
      ) : (
        <ul className="mt-4 space-y-3">
          {itemsQuery.data.items.map((item) => (
            <li
              key={item.id}
              className="rounded-2xl bg-card px-3 py-3"
              onContextMenu={(event) => openMenu(event, item.title, () => removeItem(item.id))}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-[14px] font-medium">{item.title}</p>
                  <p className="mt-1 text-[12px] text-muted-foreground">
                    {item.source_name ?? '未知来源'} · {categoryLabels[item.category]} ·{' '}
                    {item.time_status === 'confirmed' && item.published_at ? item.published_at.slice(0, 10) : '发布时间待确认'}
                  </p>
                </div>
                {item.canonical_url ? (
                  <a className="text-[12px] underline" href={item.canonical_url} target="_blank" rel="noreferrer">
                    原文
                  </a>
                ) : null}
              </div>
              {item.summary ? <p className="mt-2 text-[13px] leading-6 text-muted-foreground">{item.summary}</p> : null}
              {item.recommendation_reason ? <p className="mt-2 text-[12px]">{item.recommendation_reason}</p> : null}
              <div className="mt-2 flex gap-2">
                <Button variant="outline" onClick={() => void sendFeedback(session, item.id, 'read').then(() => itemsQuery.refetch())}>
                  {item.read ? '已读' : '标为已读'}
                </Button>
                <Button variant="outline" onClick={() => void sendFeedback(session, item.id, 'favorite').then(() => itemsQuery.refetch())}>
                  收藏
                </Button>
                <Button
                  variant="outline"
                  onClick={() => void sendFeedback(session, item.id, 'not_interested').then(() => itemsQuery.refetch())}
                >
                  不感兴趣
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {refreshError ? <p className="mt-3 text-[13px] text-destructive">{refreshError}</p> : null}
      {menu ? (
        <div
          role="menu"
          className="fixed z-50 rounded-md border border-border bg-card py-1 shadow-md"
          style={{ left: menu.x, top: menu.y }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            className="block w-full px-3 py-1.5 text-left text-[13px] hover:bg-muted"
            aria-label={`删除${menu.label}`}
            onClick={() => {
              const run = menu.run
              setMenu(null)
              void run()
            }}
          >
            删除
          </button>
        </div>
      ) : null}
    </div>
  )
}
