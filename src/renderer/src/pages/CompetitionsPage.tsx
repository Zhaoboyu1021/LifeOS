import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { FavoriteStar } from '@/components/FavoriteStar'
import { ErrorBlock, LoadingBlock } from '@/components/StatusBlock'
import { Button } from '@/components/ui/button'
import { addCompetitionCandidate, ApiError, fetchCompetitions, fetchSources, refreshSource, sendFeedback } from '@/lib/api'
import type { CompetitionRecord, LifeOsSession } from '@/types'

function dateText(value: string | null) {
  if (!value) return null
  const date = new Date(value)
  const hasClock = date.getHours() !== 0 || date.getMinutes() !== 0
  return new Intl.DateTimeFormat('zh-CN', hasClock ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }).format(date)
}

function shown(value: string | null, field: string, pending: string[]) {
  return dateText(value) ?? (pending.includes(field) ? '待确认' : '原文没有写明')
}

export function CompetitionsPage({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const sourcesQuery = useQuery({ queryKey: ['sources'], queryFn: () => fetchSources(session) })
  const contestsQuery = useQuery({ queryKey: ['competitions'], queryFn: () => fetchCompetitions(session) })
  const contestSources = (sourcesQuery.data?.items ?? []).filter((source) => source.category === 'competition')
  const refreshMutation = useMutation({
    mutationFn: async () => {
      for (const source of contestSources) {
        await refreshSource(session, source.id)
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['competitions'] })
      void queryClient.invalidateQueries({ queryKey: ['sources'] })
      void queryClient.invalidateQueries({ queryKey: ['information'] })
    },
  })
  const calendarMutation = useMutation({
    mutationFn: (input: { id: string; field: 'registration_deadline' | 'event_start' }) =>
      addCompetitionCandidate(session, input.id, input.field),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['events'] }),
  })

  if (sourcesQuery.isLoading || contestsQuery.isLoading) return <LoadingBlock label="正在读取竞赛" />
  if (sourcesQuery.isError || contestsQuery.isError || !sourcesQuery.data || !contestsQuery.data) {
    return <ErrorBlock message="竞赛读取失败" onRetry={() => void contestsQuery.refetch()} />
  }

  const failed = sourcesQuery.data.items.filter((source) => source.category === 'competition' && source.last_status === 'error')
  const contests = favoritesOnly
    ? contestsQuery.data.items.filter((contest) => contest.feedback === 'favorite')
    : contestsQuery.data.items

  return (
    <div className="h-full overflow-auto px-6 py-6">
      <h1 className="text-[28px] leading-9 font-semibold tracking-tight">竞赛</h1>
      <p className="mt-2 text-[13px] text-muted-foreground">
        重新读取时会打开每条通知的原文。主办方、时间和地点只在原文写明时填写。没有写明年月日的报名时间仍是待确认。
      </p>
      {contestSources.length > 0 ? (
        <Button className="mt-3" variant="outline" disabled={refreshMutation.isPending} onClick={() => refreshMutation.mutate()}>
          {refreshMutation.isPending ? '正在读取通知原文' : '重新读取通知'}
        </Button>
      ) : null}
      {refreshMutation.error ? (
        <p className="mt-2 text-[13px] text-destructive">
          {refreshMutation.error instanceof ApiError ? refreshMutation.error.message : '通知原文没有读到'}
        </p>
      ) : null}
      {failed.length > 0 ? (
        <p className="mt-3 text-[13px] text-destructive">
          {failed.map((source) => `${source.name}：${source.last_error ?? '刷新失败'}`).join(' ')} 已采集的竞赛仍保留。
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="竞赛筛选">
        <Button
          type="button"
          variant={!favoritesOnly ? 'default' : 'outline'}
          aria-pressed={!favoritesOnly}
          onClick={() => setFavoritesOnly(false)}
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
      </div>
      {contests.length === 0 ? (
        <p className="mt-6 text-[13px] text-muted-foreground">
          {favoritesOnly
            ? '还没有收藏的竞赛。'
            : failed.length > 0
              ? '来源刷新失败，当前没有可显示的竞赛。'
              : '还没有从已启用的来源采集到竞赛。'}
        </p>
      ) : (
        <ul className="mt-4 space-y-3">
          {contests.map((contest) => (
            <CompetitionCard
              key={contest.id}
              session={session}
              contest={contest}
              pending={calendarMutation.isPending}
              error={calendarMutation.error instanceof Error ? calendarMutation.error.message : null}
              onCalendar={(field) => calendarMutation.mutate({ id: contest.id, field })}
              onFeedback={() => void contestsQuery.refetch()}
            />
          ))}
        </ul>
      )}
    </div>
  )
}

function CompetitionCard({
  session,
  contest,
  pending,
  error,
  onCalendar,
  onFeedback,
}: {
  session: LifeOsSession
  contest: CompetitionRecord
  pending: boolean
  error: string | null
  onCalendar: (field: 'registration_deadline' | 'event_start') => void
  onFeedback: () => void
}) {
  const deadline = shown(contest.registration_deadline, 'registration_deadline', contest.field_status)
  const startText = dateText(contest.event_start)
  const endText = dateText(contest.event_end)
  const start = startText
    ? endText
      ? `${startText} 至 ${endText}`
      : startText
    : contest.field_status.includes('event_start')
      ? '待确认'
      : '原文没有写明'
  return (
    <li className="rounded-2xl bg-card px-3 py-3">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[14px] font-medium">{contest.name}</p>
        <FavoriteStar
          favorited={contest.feedback === 'favorite'}
          onToggle={() =>
            void sendFeedback(session, contest.information_item_id, contest.feedback === 'favorite' ? 'clear' : 'favorite').then(
              onFeedback,
            )
          }
        />
      </div>
      {contest.summary ? <p className="mt-2 text-[13px] leading-6 text-muted-foreground">{contest.summary}</p> : null}
      <p className="mt-1 text-[12px] text-muted-foreground">
        来源：{contest.source_name ?? '未知'} {contest.source_url ? `· ${contest.source_url}` : ''}
      </p>
      <dl className="mt-2 grid gap-1 text-[13px] sm:grid-cols-2">
        <div>主办方：{contest.organizer ?? '待确认'}</div>
        <div>级别：{contest.level ?? '待确认'}</div>
        <div>报名截止：{deadline}</div>
        <div>比赛开始：{start}</div>
        <div>地点：{contest.location ?? '待确认'}</div>
        <div>方式：{contest.participation_mode ?? '待确认'}</div>
      </dl>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => void sendFeedback(session, contest.information_item_id, 'interested').then(onFeedback)}>
          感兴趣
        </Button>
        <Button variant="outline" onClick={() => void sendFeedback(session, contest.information_item_id, 'registered').then(onFeedback)}>
          已报名
        </Button>
        <Button variant="outline" disabled={pending || !contest.registration_deadline} onClick={() => onCalendar('registration_deadline')}>
          {contest.registration_deadline ? '把报名截止加入候选日历' : '报名时间未确认'}
        </Button>
        {contest.event_start ? (
          <Button variant="outline" disabled={pending} onClick={() => onCalendar('event_start')}>
            把开始时间加入候选日历
          </Button>
        ) : null}
      </div>
      {contest.official_url ? (
        <a className="mt-2 inline-block text-[12px] underline" href={contest.official_url} target="_blank" rel="noreferrer">
          官方链接
        </a>
      ) : null}
      {error ? <p className="mt-2 text-[12px] text-destructive">{error}</p> : null}
    </li>
  )
}
