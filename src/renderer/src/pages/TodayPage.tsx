import type { ReactNode } from 'react'

import type { DashboardToday } from '@/types'

function formatWhen(value: string) {
  return new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(
    new Date(value),
  )
}

function Section({ title, empty, children }: { title: string; empty: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl bg-card px-4 py-3.5">
      <h2 className="text-[12px] font-medium text-muted-foreground">{title}</h2>
      <div className="mt-2 text-[13px] leading-6">{children ?? empty}</div>
    </section>
  )
}

export function TodayPage({ data }: { data: DashboardToday }) {
  const greeting = data.nickname ? `你好，${data.nickname}` : '你好'
  const dateLabel = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'full' }).format(new Date(`${data.date}T00:00:00`))

  return (
    <div className="h-full overflow-auto px-6 py-6">
      <p className="text-[12px] text-muted-foreground">{dateLabel}</p>
      <h1 className="mt-1 text-[28px] leading-9 font-semibold tracking-tight">{greeting}</h1>
      <p className="mt-2 text-[13px] text-muted-foreground">以下内容来自本机数据库。没有记录时会保持空白。</p>
      <div className="mt-6 grid gap-3 lg:grid-cols-2">
        <Section title="最近的课程与考试" empty="最近还没有课程或考试">
          {data.courses_and_exams.length === 0
            ? '最近还没有课程或考试'
            : data.courses_and_exams.map((item) => (
                <p key={item.id}>
                  {formatWhen(item.start_at)} {item.event_type === 'exam' ? '考试' : '课程'} {item.title}
                </p>
              ))}
        </Section>
        <Section title="今日待办" empty="还没有待办">
          {data.todos.length === 0
            ? '还没有待办'
            : data.todos.map((item) => (
                <p key={item.id}>
                  {item.title}
                  {item.due_at ? ` · ${formatWhen(item.due_at)}` : ''}
                </p>
              ))}
        </Section>
        <Section title="即将截止" empty="没有即将到期的事项">
          {data.due_soon.length === 0
            ? '没有即将到期的事项'
            : data.due_soon.map((item) => (
                <p key={`${item.kind}-${item.id}`}>
                  {formatWhen(item.due_at)} {item.title}
                </p>
              ))}
        </Section>
        <Section title="新发现的资讯" empty="还没有资讯">
          {data.new_information.length === 0
            ? '还没有资讯'
            : data.new_information.map((item) => (
                <p key={item.id}>
                  {item.route === 'remind' ? '临近截止 · ' : item.route === 'briefing' ? '建议先看 · ' : ''}
                  {item.title}
                  {item.canonical_url ? (
                    <>
                      {' '}
                      <a className="underline" href={item.canonical_url} target="_blank" rel="noreferrer">
                        原文
                      </a>
                    </>
                  ) : null}
                </p>
              ))}
        </Section>
        <Section title="每日简报" empty="每日简报还没有生成">
          {data.briefing ?? '每日简报还没有生成'}
        </Section>
        <Section title="近期日程" empty="最近还没有日程">
          {data.upcoming_events.length === 0
            ? '最近还没有日程'
            : data.upcoming_events.map((item) => (
                <p key={item.id}>
                  {formatWhen(item.start_at)} {item.title}
                </p>
              ))}
        </Section>
      </div>
    </div>
  )
}
