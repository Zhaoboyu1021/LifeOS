import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { ErrorBlock, LoadingBlock } from '@/components/StatusBlock'
import { Button } from '@/components/ui/button'
import { ApiError, fetchPapers, fetchSources, refreshSource, savePaperSubscription, sendFeedback } from '@/lib/api'
import type { LifeOsSession } from '@/types'

export function PapersPage({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const sourcesQuery = useQuery({ queryKey: ['sources'], queryFn: () => fetchSources(session) })
  const papersQuery = useQuery({ queryKey: ['papers'], queryFn: () => fetchPapers(session) })
  const subscribeMutation = useMutation({
    mutationFn: async () => {
      const source = await savePaperSubscription(session, keyword)
      return refreshSource(session, source.id)
    },
    onSuccess: (result) => {
      setMessage(result.error ?? `已更新，新增 ${result.inserted} 篇`)
      void queryClient.invalidateQueries({ queryKey: ['sources'] })
      void queryClient.invalidateQueries({ queryKey: ['papers'] })
      void queryClient.invalidateQueries({ queryKey: ['information'] })
    },
    onError: (error) => setMessage(error instanceof ApiError ? error.message : '订阅失败'),
  })

  if (papersQuery.isLoading || sourcesQuery.isLoading) return <LoadingBlock label="正在读取论文" />
  if (papersQuery.isError || !papersQuery.data || sourcesQuery.isError || !sourcesQuery.data) {
    return (
      <ErrorBlock
        message={papersQuery.error instanceof ApiError ? papersQuery.error.message : '论文读取失败'}
        onRetry={() => void papersQuery.refetch()}
      />
    )
  }

  const failed = sourcesQuery.data.items.filter((source) => source.source_type === 'arxiv' && source.last_status === 'error')
  const papers = papersQuery.data.items

  return (
    <div className="h-full overflow-auto px-6 py-6">
      <h1 className="text-[28px] leading-9 font-semibold tracking-tight">科研</h1>
      <p className="mt-2 text-[13px] text-muted-foreground">论文来自 arXiv 公开接口或已添加的科研来源。没有中文摘要时不自动翻译。</p>
      <form
        className="mt-4 flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          subscribeMutation.mutate()
        }}
      >
        <input
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          aria-label="arXiv 关键词"
          placeholder="例如 cat:cs.AI"
          className="h-8 min-w-64 rounded-md border border-border bg-background px-2 text-[13px]"
        />
        <Button type="submit" disabled={subscribeMutation.isPending || keyword.trim().length < 2}>
          {subscribeMutation.isPending ? '正在更新' : '订阅并刷新'}
        </Button>
      </form>
      {message ? <p className="mt-2 text-[13px] text-muted-foreground">{message}</p> : null}
      {failed.length > 0 ? (
        <p className="mt-3 text-[13px] text-destructive">{failed.map((source) => source.last_error).join(' ')} 已有论文仍保留。</p>
      ) : null}
      {papers.length === 0 ? (
        <p className="mt-6 text-[13px] text-muted-foreground">
          {failed.length > 0 ? 'arXiv 这次没有连上，不能把失败显示成没有论文。请看上面的错误。' : '还没有论文。可以订阅 arXiv 关键词后再刷新。'}
        </p>
      ) : (
        <ul className="mt-4 space-y-3">
          {papers.map((paper) => (
            <li key={paper.id} className="rounded-2xl bg-card px-3 py-3">
              <p className="text-[14px] font-medium">{paper.title}</p>
              <p className="mt-1 text-[12px] text-muted-foreground">
                {paper.authors ?? '作者未提供'} · {paper.direction ?? '方向未提供'} ·{' '}
                {paper.published_at ? paper.published_at.slice(0, 10) : '发布日期待确认'}
                {paper.arxiv_id ? ` · ${paper.arxiv_id}` : ''}
              </p>
              {paper.abstract ? <p className="mt-2 text-[13px] leading-6 text-muted-foreground">{paper.abstract}</p> : null}
              <p className="mt-2 text-[13px]">{paper.chinese_summary ?? '来源没有提供中文摘要。'}</p>
              {paper.recommendation_reason ? <p className="mt-1 text-[12px]">{paper.recommendation_reason}</p> : null}
              <div className="mt-2 flex gap-3">
                {paper.url ? (
                  <a className="text-[12px] underline" href={paper.url} target="_blank" rel="noreferrer">
                    原文
                  </a>
                ) : null}
                <button
                  type="button"
                  className="text-[12px] underline"
                  onClick={() => void sendFeedback(session, paper.information_item_id, 'favorite').then(() => papersQuery.refetch())}
                >
                  收藏
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
