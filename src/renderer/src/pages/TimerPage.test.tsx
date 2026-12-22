import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { useTimerStore } from '@/lib/timer-store'
import { TimerPage } from '@/pages/TimerPage'

function resetTimer() {
  localStorage.clear()
  useTimerStore.setState({
    style: 'tomato',
    face: 'hms',
    focusMinutes: 25,
    shortMinutes: 5,
    longMinutes: 15,
    rounds: 4,
    phase: 'focus',
    remainingMs: 25 * 60_000,
    durationMs: 25 * 60_000,
    running: false,
    endsAt: null,
    completedFocus: 0,
    finished: false,
    note: null,
  })
}

describe('计时页', () => {
  beforeEach(() => {
    resetTimer()
  })

  it('默认用番茄钟面显示时分秒', () => {
    render(<TimerPage />)
    expect(screen.getByRole('timer', { name: '专注 00:25:00' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '番茄' })).toBeTruthy()
  })

  it('可以改成时分', () => {
    render(<TimerPage />)
    fireEvent.click(screen.getByRole('button', { name: '时分' }))
    expect(screen.getByRole('timer', { name: '专注 00:25' })).toBeTruthy()
  })

  it('可以换成翻页和圆环', () => {
    render(<TimerPage />)
    fireEvent.click(screen.getByRole('button', { name: '翻页' }))
    expect(screen.getByRole('timer', { name: '专注 00:25:00' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '圆环' }))
    expect(screen.getByRole('timer', { name: '专注 00:25:00' })).toBeTruthy()
  })

  it('放大后铺满界面，再缩小回来', () => {
    render(<TimerPage />)
    fireEvent.click(screen.getByRole('button', { name: '放大时钟' }))
    expect(screen.getByRole('dialog', { name: '放大的时钟' })).toBeTruthy()
    expect(screen.getByRole('timer', { name: '专注 00:25:00' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '缩小时钟' }))
    expect(screen.queryByRole('dialog', { name: '放大的时钟' })).toBeNull()
    expect(screen.getByRole('button', { name: '放大时钟' })).toBeTruthy()
  })

  it('可以从阶段按钮旁边调整时长', () => {
    render(<TimerPage />)
    expect(screen.queryByRole('heading', { name: '时长' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '调整专注时长' }))
    fireEvent.change(screen.getByRole('spinbutton', { name: '专注分钟' }), { target: { value: '15' } })
    expect(screen.getByRole('timer', { name: '专注 00:15:00' })).toBeTruthy()
  })

  it('开始后可以暂停', () => {
    render(<TimerPage />)
    fireEvent.click(screen.getByRole('button', { name: '开始' }))
    expect(screen.getByRole('button', { name: '暂停' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '暂停' }))
    expect(screen.getByRole('button', { name: '开始' })).toBeTruthy()
  })
})
