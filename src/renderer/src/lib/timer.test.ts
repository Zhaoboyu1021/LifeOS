import { describe, expect, it } from 'vitest'

import { applyAssistantTimer, useTimerStore } from '@/lib/timer-store'
import { formatRemaining } from '@/lib/timer'

describe('计时显示', () => {
  it('时分秒显示到秒', () => {
    expect(formatRemaining(25 * 60_000, 'hms')).toBe('00:25:00')
    expect(formatRemaining(61_000, 'hms')).toBe('00:01:01')
  })

  it('时分把未满一分钟的剩余收成当前分钟', () => {
    expect(formatRemaining(25 * 60_000, 'hm')).toBe('00:25')
    expect(formatRemaining(24 * 60_000 + 1, 'hm')).toBe('00:25')
    expect(formatRemaining(0, 'hm')).toBe('00:00')
  })
})

describe('秘书倒计时', () => {
  it('开始指定分钟后专注时长变成这段并开始走', () => {
    useTimerStore.setState({
      phase: 'focus',
      focusMinutes: 5,
      durationMs: 5 * 60_000,
      remainingMs: 5 * 60_000,
      running: false,
      endsAt: null,
      finished: false,
      note: null,
    })
    applyAssistantTimer({ action: 'start', minutes: 10 })
    const state = useTimerStore.getState()
    expect(state.phase).toBe('focus')
    expect(state.focusMinutes).toBe(10)
    expect(state.remainingMs).toBe(10 * 60_000)
    expect(state.running).toBe(true)
  })
})
