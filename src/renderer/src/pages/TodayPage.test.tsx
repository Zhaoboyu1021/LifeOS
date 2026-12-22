import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { TodayPage } from '@/pages/TodayPage'
import type { DashboardToday } from '@/types'

const empty: DashboardToday = {
  date: '2026-12-09',
  nickname: '小林',
  courses_and_exams: [],
  todos: [],
  due_soon: [],
  new_information: [],
  briefing: null,
  upcoming_events: [],
}

describe('空的一天', () => {
  it('新资讯带上分流说明和原文链接', () => {
    render(
      <TodayPage
        data={{
          ...empty,
          new_information: [
            {
              id: 'info-1',
              title: '报名即将截止的竞赛',
              category: 'competition',
              published_at: '2026-12-18T00:00:00Z',
              fetched_at: '2026-12-19T00:00:00Z',
              canonical_url: 'https://contest.example/notice',
              route: 'remind',
            },
          ],
        }}
      />,
    )
    expect(screen.getByText(/临近截止/)).toBeTruthy()
    expect(screen.getByText(/报名即将截止的竞赛/)).toBeTruthy()
    expect(screen.getByRole('link', { name: '原文' }).getAttribute('href')).toBe('https://contest.example/notice')
  })

  it('显示问候和各区块的空状态，不显示写死的统计数字', () => {
    render(<TodayPage data={empty} />)
    expect(screen.getByRole('heading', { name: '你好，小林' })).toBeTruthy()
    expect(screen.getByText('最近还没有课程或考试')).toBeTruthy()
    expect(screen.getByText('还没有待办')).toBeTruthy()
    expect(screen.getByText('没有即将到期的事项')).toBeTruthy()
    expect(screen.getByText('还没有资讯')).toBeTruthy()
    expect(screen.getByText('每日简报还没有生成')).toBeTruthy()
    expect(screen.getByText('最近还没有日程')).toBeTruthy()
    expect(screen.queryByText('03')).toBeNull()
  })
})
