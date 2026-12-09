import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { ErrorBlock, LoadingBlock } from '@/components/StatusBlock'
import { Button } from '@/components/ui/button'
import { addCompetitionCandidate, fetchCompetitions, fetchSources, sendFeedback } from '@/lib/api'
import type { CompetitionRecord, LifeOsSession } from '@/types'

function shown(value: string | null, field: string, pending: string[]) {
  if (value) return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
  return pending.includes(field) ? '待确认' : '原文没有写明'
}

export function CompetitionsPage({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const sourcesQuery = useQuery({ queryKey: ['sources'], queryFn: () => fetchSources(session) })
  const contestsQuery = useQuery({ queryKey: ['competitions'], queryFn: () => fetchCompetitions(session) })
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
  const contests = contestsQuery.data.items

  return (
    <div className="h-full overflow-auto px-6 py-6">
      <h1 className="text-[28px] leading-9 font-semibold tracking-tight">竞赛</h1>
      <p className="mt-2 text-[13px] text-muted-foreground">字段只来自采集到的原文。没有写明的报名时间显示为待确认，不会填一个日期。</p>
      {failed.length > 0 ? (
        <p className="mt-3 text-[13px] text-destructive">
          {failed.map((source) => `${source.name}：${source.last_error ?? '刷新失败'}`).join(' ')} 已采集的竞赛仍保留。
        </p>
      ) : null}
      {contests.length === 0 ? (
        <p className="mt-6 text-[13px] text-muted-foreground">
          {failed.length > 0 ? '来源刷新失败，当前没有可显示的竞赛。' : '还没有从已启用的来源采集到竞赛。'}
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
  const start = shown(contest.event_start, 'event_start', contest.field_status)
  return (
    <li className="rounded-2xl bg-card px-3 py-3">
      <p className="text-[14px] font-medium">{contest.name}</p>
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
        <Button variant="outline" onClick={() => void sendFeedback(session, contest.information_item_id, 'favorite').then(onFeedback)}>
          收藏
        </Button>
        <Button variant="outline" onClick={() => void sendFeedback(session, contest.information_item_id, 'interested').then(onFeedback)}>
          感兴趣
        </Button>
        <Button variant="outline" onClick={() => void sendFeedback(session, contest.information_item_id, 'registered').then(onFeedback)}>
          已报名
        </Button>
        <Button variant="outline" disabled={pending || !contest.registration_deadline} onClick={() => onCalendar('registration_deadline')}>
          {contest.registration_deadline ? '把报名截止加入候选日历' : '报名时间未确认'}
        </Button>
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
