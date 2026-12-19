import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { PapersPage } from '@/pages/PapersPage'
import type { PaperRecord, SourceRecord } from '@/types'

const source: SourceRecord = {
  id: 'source-arxiv',
  name: 'arXiv',
  source_type: 'arxiv',
  endpoint: 'https://export.arxiv.org/api/query',
  config: { search_query: 'cat:cs.AI' },
  credibility: 'high',
  enabled: true,
  fetch_interval_minutes: 360,
  category: 'research',
  last_fetched_at: null,
  last_status: 'ok',
  last_error: null,
}

const paper: PaperRecord = {
  id: 'paper-1',
  information_item_id: 'item-1',
  title: '一篇用于测试的论文',
  authors: '测试作者',
  abstract: '这是测试用的摘要。',
  chinese_summary: null,
  published_at: '2026-12-01T00:00:00+00:00',
  direction: 'cs.AI',
  url: 'https://arxiv.org/abs/0000.00000',
  recommendation_reason: null,
  arxiv_id: '0000.00000',
  feedback: null,
}

describe('科研页', () => {
  it('没有论文时显示空状态', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/papers')) return new Response(JSON.stringify({ items: [] }), { status: 200 })
        return new Response(JSON.stringify({ items: [] }), { status: 200 })
      }),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <PapersPage session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />
      </QueryClientProvider>,
    )
    expect(await screen.findByText('还没有论文。可以订阅 arXiv 关键词后再刷新。')).toBeTruthy()
  })

  it('论文读取失败时显示错误', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/papers')) {
          return new Response(JSON.stringify({ error: { code: 'unavailable', message: '论文读取失败' } }), { status: 500 })
        }
        return new Response(JSON.stringify({ items: [source] }), { status: 200 })
      }),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <PapersPage session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />
      </QueryClientProvider>,
    )
    expect(await screen.findByText('论文读取失败')).toBeTruthy()
  })

  it('点星星会收藏论文，再点会取消', async () => {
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
          return new Response(JSON.stringify({ id: paper.information_item_id, feedback: favorited ? 'favorite' : null }), {
            status: 200,
          })
        }
        if (url.includes('/papers')) {
          return new Response(JSON.stringify({ items: [{ ...paper, feedback: favorited ? 'favorite' : null }] }), { status: 200 })
        }
        return new Response(JSON.stringify({ items: [source] }), { status: 200 })
      }),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <PapersPage session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />
      </QueryClientProvider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: '收藏' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '取消收藏' }).getAttribute('aria-pressed')).toBe('true'))
    expect(
      calls.some(
        (call) =>
          call.method === 'POST' && call.url.includes(`/information/${paper.information_item_id}/feedback`) && call.body?.includes('favorite'),
      ),
    ).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '取消收藏' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '收藏' }).getAttribute('aria-pressed')).toBe('false'))
    expect(
      calls.some(
        (call) =>
          call.method === 'POST' && call.url.includes(`/information/${paper.information_item_id}/feedback`) && call.body?.includes('clear'),
      ),
    ).toBe(true)
  })

  it('已收藏只显示收藏过的论文', async () => {
    const other: PaperRecord = {
      ...paper,
      id: 'paper-2',
      information_item_id: 'item-2',
      title: '另一篇没有收藏的论文',
      feedback: null,
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/papers')) {
          return new Response(JSON.stringify({ items: [{ ...paper, feedback: 'favorite' }, other] }), { status: 200 })
        }
        return new Response(JSON.stringify({ items: [source] }), { status: 200 })
      }),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <PapersPage session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />
      </QueryClientProvider>,
    )
    expect(await screen.findByText(paper.title)).toBeTruthy()
    expect(screen.getByText('另一篇没有收藏的论文')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '已收藏' }))
    expect(await screen.findByText(paper.title)).toBeTruthy()
    expect(screen.queryByText('另一篇没有收藏的论文')).toBeNull()
    expect(screen.getByRole('button', { name: '取消收藏' })).toBeTruthy()
  })

  it('没有收藏时已收藏显示空状态', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/papers')) return new Response(JSON.stringify({ items: [paper] }), { status: 200 })
        return new Response(JSON.stringify({ items: [source] }), { status: 200 })
      }),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <PapersPage session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />
      </QueryClientProvider>,
    )
    expect(await screen.findByText(paper.title)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '已收藏' }))
    expect(await screen.findByText('还没有收藏的论文。')).toBeTruthy()
    expect(screen.queryByText(paper.title)).toBeNull()
  })
})
