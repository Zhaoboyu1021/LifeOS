import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { CompetitionsPage } from '@/pages/CompetitionsPage'
import type { CompetitionRecord, SourceRecord } from '@/types'

const source: SourceRecord = {
  id: 'source-contest',
  name: '全国大学生数学建模竞赛',
  source_type: 'web',
  endpoint: 'https://www.mcm.edu.cn/',
  config: {},
  credibility: 'high',
  enabled: true,
  fetch_interval_minutes: 360,
  category: 'competition',
  last_fetched_at: null,
  last_status: 'ok',
  last_error: null,
}

const contest: CompetitionRecord = {
  id: 'contest-1',
  information_item_id: 'item-1',
  name: '2026年赛题讲评与经验交流会通知',
  organizer: '中国工业与应用数学学会',
  contest_category: null,
  level: null,
  majors: null,
  eligibility: null,
  registration_start: null,
  registration_deadline: null,
  event_start: '2026-11-20T00:00:00+08:00',
  event_end: '2026-11-22T00:00:00+08:00',
  location: '青岛香格里拉大酒店一楼大堂',
  participation_mode: null,
  official_url: 'https://www.mcm.edu.cn/notice.html',
  source_name: source.name,
  source_url: source.endpoint,
  summary: '会议将于2026年11月20日至22日在山东省青岛市举行。',
  field_status: ['registration_deadline', 'level'],
  feedback: null,
}

describe('竞赛页', () => {
  it('显示通知原文里写明的字段，并可以重新读取', async () => {
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        calls.push(`${init?.method ?? 'GET'} ${url}`)
        if (url.includes('/sources/') && init?.method === 'POST') {
          return new Response(JSON.stringify({ status: 'ok', error: null, inserted: 0, items: [] }), { status: 200 })
        }
        if (url.includes('/competitions')) return new Response(JSON.stringify({ items: [contest] }), { status: 200 })
        return new Response(JSON.stringify({ items: [source] }), { status: 200 })
      }),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <CompetitionsPage session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />
      </QueryClientProvider>,
    )
    expect(await screen.findByText('2026年赛题讲评与经验交流会通知')).toBeTruthy()
    expect(screen.getByText('主办方：中国工业与应用数学学会')).toBeTruthy()
    expect(screen.getByText('地点：青岛香格里拉大酒店一楼大堂')).toBeTruthy()
    expect(screen.getByText('报名截止：待确认')).toBeTruthy()
    expect(screen.getByText('会议将于2026年11月20日至22日在山东省青岛市举行。')).toBeTruthy()
    expect(screen.getByRole('button', { name: '报名时间未确认' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '重新读取通知' }))
    await waitFor(() => {
      expect(calls.some((call) => call === 'POST http://127.0.0.1:9/api/v1/sources/source-contest/fetch')).toBe(true)
    })
  })

  it('点星星会收藏竞赛，再点会取消', async () => {
    const calls: { method: string; url: string; body: string | null }[] = []
    let favorited = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const body = typeof init?.body === 'string' ? init.body : null
        calls.push({ method: init?.method ?? 'GET', url, body })
        if (init?.method === 'POST' && url.includes('/feedback')) {
          favorited = body?.includes('favorite') === true
          return new Response(JSON.stringify({ id: contest.information_item_id, feedback: favorited ? 'favorite' : null }), {
            status: 200,
          })
        }
        if (url.includes('/competitions')) {
          return new Response(JSON.stringify({ items: [{ ...contest, feedback: favorited ? 'favorite' : null }] }), { status: 200 })
        }
        return new Response(JSON.stringify({ items: [source] }), { status: 200 })
      }),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <CompetitionsPage session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />
      </QueryClientProvider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: '收藏' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '取消收藏' }).getAttribute('aria-pressed')).toBe('true'))
    expect(
      calls.some(
        (call) => call.method === 'POST' && call.url.includes(`/information/${contest.information_item_id}/feedback`) && call.body?.includes('favorite'),
      ),
    ).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '取消收藏' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '收藏' }).getAttribute('aria-pressed')).toBe('false'))
    expect(
      calls.some(
        (call) => call.method === 'POST' && call.url.includes(`/information/${contest.information_item_id}/feedback`) && call.body?.includes('clear'),
      ),
    ).toBe(true)
  })

  it('已收藏只显示收藏过的竞赛', async () => {
    const other: CompetitionRecord = {
      ...contest,
      id: 'contest-2',
      information_item_id: 'item-2',
      name: '另一场没有收藏的竞赛',
      feedback: null,
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/competitions')) {
          return new Response(JSON.stringify({ items: [{ ...contest, feedback: 'favorite' }, other] }), { status: 200 })
        }
        return new Response(JSON.stringify({ items: [source] }), { status: 200 })
      }),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <CompetitionsPage session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />
      </QueryClientProvider>,
    )
    expect(await screen.findByText(contest.name)).toBeTruthy()
    expect(screen.getByText('另一场没有收藏的竞赛')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '已收藏' }))
    expect(await screen.findByText(contest.name)).toBeTruthy()
    expect(screen.queryByText('另一场没有收藏的竞赛')).toBeNull()
    expect(screen.getByRole('button', { name: '取消收藏' })).toBeTruthy()
  })

  it('没有收藏时已收藏显示空状态', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/competitions')) return new Response(JSON.stringify({ items: [contest] }), { status: 200 })
        return new Response(JSON.stringify({ items: [source] }), { status: 200 })
      }),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <CompetitionsPage session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />
      </QueryClientProvider>,
    )
    expect(await screen.findByText(contest.name)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '已收藏' }))
    expect(await screen.findByText('还没有收藏的竞赛。')).toBeTruthy()
    expect(screen.queryByText(contest.name)).toBeNull()
  })
})
