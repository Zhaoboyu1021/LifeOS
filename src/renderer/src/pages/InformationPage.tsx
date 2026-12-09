import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { ErrorBlock, LoadingBlock } from '@/components/StatusBlock'
import { Button } from '@/components/ui/button'
import { ApiError, createSource, fetchInformation, fetchSources, refreshSource, sendFeedback } from '@/lib/api'
import type { InfoCategory, LifeOsSession, SourceRecord } from '@/types'

const categoryLabels: Record<InfoCategory, string> = {
  competition: '学科竞赛',
  research: '科研前沿',
  internship: '实习招聘',
  lecture: '学术讲座',
  summer_school: '暑期学校',
  exchange: '海外交流',
  campus: '校园通知',
  custom: '自定义',
}

const presets: Array<Omit<SourceRecord, 'id' | 'last_fetched_at' | 'last_status' | 'last_error'>> = [
  {
    name: 'arXiv',
    source_type: 'arxiv',
    endpoint: 'https://export.arxiv.org/api/query',
    config: { search_query: 'cat:cs.AI', max_results: 10 },
    credibility: 'high',
    enabled: true,
    fetch_interval_minutes: 360,
    category: 'research',
  },
  {
    name: 'arXiv cs.AI RSS',
    source_type: 'rss',
    endpoint: 'https://rss.arxiv.org/rss/cs.AI',
    config: {},
    credibility: 'high',
    enabled: true,
    fetch_interval_minutes: 360,
    category: 'research',
  },
  {
    name: '全国大学生数学建模竞赛',
    source_type: 'web',
    endpoint: 'https://www.mcm.edu.cn/',
    config: {},
    credibility: 'high',
    enabled: true,
    fetch_interval_minutes: 720,
    category: 'competition',
  },
]

export function InformationPage({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const sourcesQuery = useQuery({ queryKey: ['sources'], queryFn: () => fetchSources(session) })
  const itemsQuery = useQuery({
    queryKey: ['information', query, category],
    queryFn: () => fetchInformation(session, { q: query, category }),
  })
  const addMutation = useMutation({
    mutationFn: (body: (typeof presets)[number]) => createSource(session, body),
    onSuccess: () => {
      setFormError(null)
      void queryClient.invalidateQueries({ queryKey: ['sources'] })
    },
    onError: (error) => setFormError(error instanceof ApiError ? error.message : '添加来源失败'),
  })
  const refreshMutation = useMutation({
    mutationFn: (sourceId: string) => refreshSource(session, sourceId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['sources'] })
      void queryClient.invalidateQueries({ queryKey: ['information'] })
      void queryClient.invalidateQueries({ queryKey: ['competitions'] })
      void queryClient.invalidateQueries({ queryKey: ['papers'] })
      void queryClient.invalidateQueries({ queryKey: ['today'] })
    },
  })

  if (sourcesQuery.isLoading || itemsQuery.isLoading) return <LoadingBlock label="正在读取资讯" />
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
      <p className="mt-2 text-[13px] text-muted-foreground">只显示已经采集到的公开条目。来源连不上时保留上次的结果，不补写新内容。</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {presets.map((preset) => (
          <Button key={preset.endpoint} variant="outline" disabled={addMutation.isPending} onClick={() => addMutation.mutate(preset)}>
            添加{preset.name}
          </Button>
        ))}
      </div>
      {formError ? <p className="mt-2 text-[13px] text-destructive">{formError}</p> : null}
      {sources.length === 0 ? (
        <p className="mt-6 text-[13px] text-muted-foreground">还没有添加信息源。</p>
      ) : (
        <ul className="mt-4 space-y-2">
          {sources.map((source) => (
            <li key={source.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
              <div>
                <p className="text-[13px] font-medium">{source.name}</p>
                <p className="text-[12px] text-muted-foreground">
                  {categoryLabels[source.category]} · {source.endpoint}
                </p>
                {source.last_error ? <p className="text-[12px] text-destructive">{source.last_error}</p> : null}
              </div>
              <Button variant="outline" disabled={refreshMutation.isPending} onClick={() => refreshMutation.mutate(source.id)}>
                {refreshMutation.isPending ? '正在刷新' : '刷新'}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {failed.length > 0 ? (
        <p className="mt-3 text-[13px] text-destructive">这些来源本次没有更新：{failed.map((source) => source.name).join('、')}。已有条目仍在下面。</p>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-2">
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="搜索资讯"
          placeholder="搜索标题或摘要"
          className="h-8 rounded-md border border-border bg-background px-2 text-[13px]"
        />
        <select
          value={category}
          aria-label="资讯类别"
          onChange={(event) => setCategory(event.target.value)}
          className="h-8 rounded-md border border-border bg-background px-2 text-[13px]"
        >
          <option value="">全部类别</option>
          {Object.entries(categoryLabels).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {itemsQuery.data.items.length === 0 ? (
        <p className="mt-4 text-[13px] text-muted-foreground">没有匹配的资讯。</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {itemsQuery.data.items.map((item) => (
            <li key={item.id} className="rounded-2xl bg-card px-3 py-3">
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
      {refreshMutation.data?.error ? <p className="mt-3 text-[13px] text-destructive">{refreshMutation.data.error}</p> : null}
    </div>
  )
}
