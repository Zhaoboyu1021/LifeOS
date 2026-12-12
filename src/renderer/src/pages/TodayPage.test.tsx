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
