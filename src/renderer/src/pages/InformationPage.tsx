import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react'

import { FavoriteStar } from '@/components/FavoriteStar'
import { ErrorBlock, LoadingBlock } from '@/components/StatusBlock'
import { TagSuggestions } from '@/components/TagSuggestions'
import { Button } from '@/components/ui/button'
import { addInterest, addSiteSource, ApiError, deleteInformation, deleteSource, fetchInformation, fetchProfile, fetchSources, refreshSource, searchInformation, sendFeedback } from '@/lib/api'
import { categoryLabels } from '@/lib/tags'
import type { LifeOsSession, SourceRecord } from '@/types'

const routeLabels: Record<string, string> = {
  remind: '临近截止',
  briefing: '建议先看',
  display: '普通展示',
  filter: '已过滤',
}

function isSignedInSource(source: SourceRecord): boolean {
  return source.config.kind === 'signed-in'
}

function openSignedInWindow(url?: string, listUrl?: string): string | null {
  const open = window.lifeos?.openSignedInWindow
  if (!open) return '登录窗口只能在 LifeOS 里打开'
  void open(url, listUrl)
  return null
}

function noticeOnPage(itemUrl: string, pageUrl: string): string {
  try {
    const item = new URL(itemUrl)
    const page = new URL(pageUrl)
    if (!item.hash) return itemUrl
    if (page.pathname !== item.pathname && !page.pathname.endsWith(item.pathname)) return itemUrl
    return `${page.origin}${page.pathname}${page.search}${item.hash}`
  } catch {
    return itemUrl
  }
}

export function InformationPage({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const [query, setQuery] = useState('')
  const [majorQuery, setMajorQuery] = useState('')
  const [roleQuery, setRoleQuery] = useState('')
  const [category, setCategory] = useState('')
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [searchNote, setSearchNote] = useState<string | null>(null)
  const [tagMessage, setTagMessage] = useState<string | null>(null)
  const [searching, setSearching] = useState(false)
  const [siteUrl, setSiteUrl] = useState('')
  const [siteName, setSiteName] = useState('')
  const [addingSite, setAddingSite] = useState(false)
  const [schoolUrl, setSchoolUrl] = useState('')
  const [schoolUser, setSchoolUser] = useState('')
  const [schoolPassword, setSchoolPassword] = useState('')
  const [schoolSaved, setSchoolSaved] = useState(false)
  const [schoolMessage, setSchoolMessage] = useState<string | null>(null)
  const [refreshingSchool, setRefreshingSchool] = useState(false)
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
  useEffect(() => {
    void window.lifeos?.schoolLoginSaved?.().then((saved) => setSchoolSaved(saved))
    return window.lifeos?.onInformationChanged?.(() => {
      void queryClient.invalidateQueries({ queryKey: ['sources'] })
      void queryClient.invalidateQueries({ queryKey: ['information'] })
    })
  }, [queryClient])
  const sourcesQuery = useQuery({ queryKey: ['sources'], queryFn: () => fetchSources(session) })
  const itemsQuery = useQuery({
    queryKey: ['information', query, favoritesOnly ? '' : category],
    queryFn: () => fetchInformation(session, { q: query, category: favoritesOnly ? '' : category }),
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
      setFavoritesOnly(false)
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
  async function removeSource(source: SourceRecord) {
    try {
      if (isSignedInSource(source)) await window.lifeos?.forgetSchoolPage?.(source.endpoint)
      await deleteSource(session, source.id)
      setFormError(null)
      reloadInformation()
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : '删除失败')
    }
  }
  function showSignedIn(url?: string) {
    setFormError(openSignedInWindow(url))
  }
  async function refreshSchool(url?: string) {
    const refresh = window.lifeos?.refreshSignedPages
    if (!refresh) {
      setSchoolMessage('自动刷新只能在 LifeOS 里进行')
      return
    }
    setRefreshingSchool(true)
    setSchoolMessage(null)
    try {
      const message = await refresh(url)
      if (message !== '还没有要自动刷新的学校页面') setSchoolMessage(message)
      if (message !== '还没有要自动刷新的学校页面') reloadInformation()
    } catch (error) {
      setSchoolMessage(error instanceof Error ? error.message : '没有刷新学校页面')
    } finally {
      setRefreshingSchool(false)
    }
  }
  async function saveSchool(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const save = window.lifeos?.saveSchoolPage
    if (!save) {
      setSchoolMessage('自动刷新只能在 LifeOS 里进行')
      return
    }
    setRefreshingSchool(true)
    setSchoolMessage(null)
    try {
      await save(schoolUrl.trim(), schoolUser.trim(), schoolPassword)
      setSchoolPassword('')
      setSchoolSaved(true)
      const message = await window.lifeos?.refreshSignedPages?.(schoolUrl.trim())
      setSchoolMessage(message ?? '已开始刷新')
      reloadInformation()
    } catch (error) {
      setSchoolMessage(error instanceof Error ? error.message : '没有开始刷新')
    } finally {
      setRefreshingSchool(false)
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
  const visibleItems = favoritesOnly
    ? itemsQuery.data.items.filter((item) => item.feedback === 'favorite')
    : itemsQuery.data.items

  return (
    <div className="h-full overflow-auto px-6 py-6">
      <h1 className="text-[28px] leading-9 font-semibold tracking-tight">资讯</h1>
      <p className="mt-2 text-[13px] text-muted-foreground">
        搜索先查公开网页。只有搜索词里写了「科研」才从论文来源采集。实习招聘仍查公开的实习页面；填了专业或岗位后会按这个词重新搜索，换一个专业结果会跟着换。来源连不上时保留上次的结果，不补写新内容。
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
      <form
        className="mt-4"
        onSubmit={(event) => {
          event.preventDefault()
          const url = siteUrl.trim()
          if (!url || addingSite) return
          setAddingSite(true)
          setFormError(null)
          void addSiteSource(session, url, siteName.trim())
            .then(async (source) => {
              setSiteUrl('')
              setSiteName('')
              reloadInformation()
              setRefreshError(await refreshOne(source.id))
            })
            .catch((error: unknown) => {
              setFormError(error instanceof ApiError ? error.message : '没有添加这个网站')
            })
            .finally(() => setAddingSite(false))
        }}
      >
        <div className="flex flex-wrap gap-2">
          <input
            value={siteUrl}
            onChange={(event) => setSiteUrl(event.target.value)}
            aria-label="网站链接"
            placeholder="经常看的网站，例如 https://example.com"
            className="h-8 min-w-72 flex-1 rounded-md border border-border bg-background px-2 text-[13px]"
          />
          <input
            value={siteName}
            onChange={(event) => setSiteName(event.target.value)}
            aria-label="来源名称"
            placeholder="名称，可不填"
            className="h-8 min-w-36 rounded-md border border-border bg-background px-2 text-[13px]"
          />
          <Button type="submit" variant="outline" disabled={addingSite || !siteUrl.trim()}>
            {addingSite ? '正在添加' : '添加'}
          </Button>
        </div>
        <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
          添加后会立刻读取这个网站。页面里有订阅就用订阅，否则读取站内的新链接。需要登录的页面用下面的学校刷新。右键这条来源可以删除。
        </p>
      </form>
      <form className="mt-3" onSubmit={(event) => void saveSchool(event)}>
        <div className="flex flex-wrap gap-2">
          <input
            value={schoolUrl}
            onChange={(event) => setSchoolUrl(event.target.value)}
            aria-label="学校页面"
            placeholder="需要登录的网站，例如 https://example.edu/notices"
            className="h-8 min-w-72 flex-1 rounded-md border border-border bg-background px-2 text-[13px]"
          />
          <input
            value={schoolUser}
            onChange={(event) => setSchoolUser(event.target.value)}
            aria-label="学校账号"
            placeholder={schoolSaved ? '账号已保存，不改可留空' : '学校账号'}
            autoComplete="off"
            className="h-8 min-w-36 rounded-md border border-border bg-background px-2 text-[13px]"
          />
          <input
            value={schoolPassword}
            onChange={(event) => setSchoolPassword(event.target.value)}
            aria-label="学校密码"
            type="password"
            placeholder={schoolSaved ? '密码已保存，不改可留空' : '学校密码'}
            autoComplete="off"
            className="h-8 min-w-36 rounded-md border border-border bg-background px-2 text-[13px]"
          />
          <Button
            type="submit"
            variant="outline"
            disabled={refreshingSchool || !schoolUrl.trim() || (!schoolSaved && (!schoolUser.trim() || !schoolPassword))}
          >
            {refreshingSchool ? '正在刷新' : '保存并刷新'}
          </Button>
        </div>
        <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
          填一次页面和账号。软件打开后会在后台登录并读取，新链接直接出现在下面，不用打开页面，也不用勾选。运行期间每 15 分钟再读一次。有验证码时不会提交，原来的条目还在。密码加密存在本机，不进数据库、备份和模型。
        </p>
        {schoolMessage ? <p className="mt-2 text-[13px] text-muted-foreground">{schoolMessage}</p> : null}
      </form>
      {sources.length === 0 ? (
        <p className="mt-6 text-[13px] text-muted-foreground">还没有添加信息源。</p>
      ) : (
        <>
          <div className="mt-4 flex justify-end">
            <Button
              variant="outline"
              aria-label="全部刷新"
              disabled={refreshingAll || refreshingSchool || pendingIds.length > 0}
              onClick={() => {
                void refreshAll(sources.filter((source) => !isSignedInSource(source)).map((source) => source.id))
                void refreshSchool()
              }}
            >
              {refreshingAll ? '正在刷新' : '全部刷新'}
            </Button>
          </div>
          <ul className="mt-2 space-y-2">
            {sources.map((source) => {
              const refreshing = pendingIds.includes(source.id)
              const signedIn = isSignedInSource(source)
              return (
                <li
                  key={source.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2"
                  onContextMenu={(event) => openMenu(event, source.name, () => removeSource(source))}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium">{source.name}</p>
                    <p className="truncate text-[12px] text-muted-foreground" title={source.endpoint}>
                      {categoryLabels[source.category]} · {source.endpoint}
                    </p>
                    {signedIn ? <p className="text-[12px] text-muted-foreground">软件运行时会在后台刷新，新链接直接出现在下面。</p> : null}
                    {signedIn && source.last_error?.includes('验证码') ? (
                      <Button type="button" variant="outline" className="mt-2" onClick={() => showSignedIn(source.endpoint)}>
                        验证码需要自己完成
                      </Button>
                    ) : null}
                    {source.last_error ? <p className="text-[12px] text-destructive">{source.last_error}</p> : null}
                  </div>
                  <Button
                    variant="outline"
                    className="shrink-0"
                    aria-label={`${source.name}刷新`}
                    disabled={signedIn ? refreshingSchool || refreshingAll : refreshing || refreshingAll}
                    onClick={() => {
                      if (signedIn) {
                        void refreshSchool(source.endpoint)
                        return
                      }
                      void refreshSelected(source.id)
                    }}
                  >
                    {signedIn ? (refreshingSchool ? '正在刷新' : '刷新') : refreshing ? '正在刷新' : '刷新'}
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
        <Button
          type="button"
          variant={category === '' && !favoritesOnly ? 'default' : 'outline'}
          aria-pressed={category === '' && !favoritesOnly}
          onClick={() => {
            setFavoritesOnly(false)
            setCategory('')
          }}
        >
          全部
        </Button>
        <Button
          type="button"
          variant={favoritesOnly ? 'default' : 'outline'}
          aria-pressed={favoritesOnly}
          onClick={() => setFavoritesOnly(true)}
        >
          已收藏
        </Button>
        {Object.entries(categoryLabels).map(([id, label]) => (
          <Button
            key={id}
            type="button"
            variant={category === id && !favoritesOnly ? 'default' : 'outline'}
            aria-pressed={category === id && !favoritesOnly}
            onClick={() => {
              setFavoritesOnly(false)
              setCategory(id)
            }}
          >
            {label}
          </Button>
        ))}
      </div>
      {visibleItems.length === 0 ? (
        <p className="mt-4 text-[13px] text-muted-foreground">
          {favoritesOnly ? '还没有收藏的资讯。' : query.trim() ? `没有找到和「${query.trim()}」相关的公开条目。` : '没有匹配的资讯。'}
        </p>
      ) : (
        <ul className="mt-4 space-y-3">
          {visibleItems.map((item) => (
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
                    {item.deadline_status === 'unconfirmed' ? ' · 报名截止待确认' : ''}
                    {item.deadline_status === 'confirmed' ? ' · 报名截止已确认' : ''}
                  </p>
                  <p className="mt-1 text-[12px] text-muted-foreground">
                    综合评分 {item.score} · {routeLabels[item.route] ?? '普通展示'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <FavoriteStar
                    favorited={item.feedback === 'favorite'}
                    onToggle={() =>
                      void sendFeedback(session, item.id, item.feedback === 'favorite' ? 'clear' : 'favorite').then(() =>
                        itemsQuery.refetch(),
                      )
                    }
                  />
                  {item.canonical_url ? (
                    <a
                      className="text-[12px] underline"
                      href={item.canonical_url}
                      target={sources.find((row) => row.id === item.source_id && isSignedInSource(row)) ? undefined : '_blank'}
                      rel="noreferrer"
                      onClick={(event) => {
                        const source = sources.find((row) => row.id === item.source_id)
                        if (!source || !isSignedInSource(source)) return
                        event.preventDefault()
                        setFormError(openSignedInWindow(noticeOnPage(item.canonical_url ?? '', source.endpoint), source.endpoint))
                      }}
                    >
                      原文
                    </a>
                  ) : null}
                </div>
              </div>
              {item.summary ? <p className="mt-2 text-[13px] leading-6 text-muted-foreground">{item.summary}</p> : null}
              {item.recommendation_reason ? <p className="mt-2 text-[12px]">{item.recommendation_reason}</p> : null}
              <div className="mt-2 flex gap-2">
                <Button variant="outline" onClick={() => void sendFeedback(session, item.id, 'read').then(() => itemsQuery.refetch())}>
                  {item.read ? '已读' : '标为已读'}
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
