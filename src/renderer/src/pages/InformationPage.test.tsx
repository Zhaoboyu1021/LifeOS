import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { InformationPage } from '@/pages/InformationPage'
import type { SourceRecord } from '@/types'

describe('资讯页', () => {
  it('没有来源时显示空状态', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        const body = url.includes('/sources') ? { items: [] } : { items: [] }
        return new Response(JSON.stringify(body), { status: 200 })
      }),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <InformationPage session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />
      </QueryClientProvider>,
    )
    expect(await screen.findByText('还没有添加信息源。')).toBeTruthy()
    expect(screen.getByRole('textbox', { name: '搜索资讯' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: '专业' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: '岗位' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '添加arXiv' })).toBeNull()
    expect(screen.getByRole('button', { name: '奖学金' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '开源项目' })).toBeTruthy()
  })

  it('选中搜索出的标签会写入画像', async () => {
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        calls.push(`${init?.method ?? 'GET'} ${url}`)
        if (url.includes('/interests') && init?.method === 'POST') {
          return new Response(
            JSON.stringify({ id: 'tag-1', kind: 'custom', value: '机器学习', origin: 'explicit', active: true }),
            { status: 200 },
          )
        }
        return new Response(JSON.stringify({ items: [] }), { status: 200 })
      }),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <InformationPage session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />
      </QueryClientProvider>,
    )
    fireEvent.change(await screen.findByRole('textbox', { name: '搜索资讯' }), { target: { value: '机器' } })
    fireEvent.click(screen.getByRole('button', { name: '机器学习' }))
    expect(await screen.findByText('已把「机器学习」加入画像，之后会优先显示相关资讯。')).toBeTruthy()
    expect(calls.some((call) => call.startsWith('POST') && call.includes('/api/v1/interests'))).toBe(true)
  })

  it('全部刷新会采集每个来源，单条刷新只采集被点的那一条', async () => {
    const sources: SourceRecord[] = [
      {
        id: 'source-arxiv',
        name: 'arXiv',
        source_type: 'arxiv',
        endpoint: 'https://export.arxiv.org/api/query',
        config: {},
        credibility: 'high',
        enabled: true,
        fetch_interval_minutes: 360,
        category: 'research',
        last_fetched_at: null,
        last_status: null,
        last_error: null,
      },
      {
        id: 'source-rss',
        name: 'arXiv cs.AI RSS',
        source_type: 'rss',
        endpoint: 'https://rss.arxiv.org/rss/cs.AI',
        config: {},
        credibility: 'high',
        enabled: true,
        fetch_interval_minutes: 360,
        category: 'research',
        last_fetched_at: null,
        last_status: null,
        last_error: null,
      },
    ]
    let releaseArxiv: () => void = () => {}
    const arxivGate = new Promise<void>((resolve) => {
      releaseArxiv = resolve
    })
    const posts: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (init?.method === 'POST' && url.includes('/fetch')) {
          posts.push(url)
          if (url.includes('source-arxiv')) await arxivGate
          return new Response(JSON.stringify({ status: 'ok', error: null, inserted: 0, items: [] }), { status: 200 })
        }
        const body = url.includes('/sources') ? { items: sources } : { items: [] }
        return new Response(JSON.stringify(body), { status: 200 })
      }),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <InformationPage session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />
      </QueryClientProvider>,
    )
    const refreshArxiv = await screen.findByRole('button', { name: 'arXiv刷新' })
    const refreshRss = screen.getByRole('button', { name: 'arXiv cs.AI RSS刷新' })
    expect(screen.getByRole('button', { name: '全部刷新' })).toBeTruthy()
    fireEvent.click(refreshArxiv)
    await waitFor(() => expect(refreshArxiv.textContent).toBe('正在刷新'))
    expect(refreshRss.textContent).toBe('刷新')
    expect(refreshRss.hasAttribute('disabled')).toBe(false)
    expect(posts).toEqual(['http://127.0.0.1:9/api/v1/sources/source-arxiv/fetch'])
    releaseArxiv()
    await waitFor(() => expect(refreshArxiv.textContent).toBe('刷新'))
    fireEvent.click(screen.getByRole('button', { name: '全部刷新' }))
    await waitFor(() => expect(posts.filter((url) => url.includes('/fetch'))).toHaveLength(3))
    expect(posts.filter((url) => url.includes('source-rss'))).toHaveLength(1)
  })

  it('右键资讯可以删除', async () => {
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        calls.push(`${init?.method ?? 'GET'} ${url}`)
        if (init?.method === 'DELETE') return new Response(JSON.stringify({ status: 'deleted' }), { status: 200 })
        const body = url.includes('/information')
          ? {
              items: [
                {
                  id: 'item-arxiv',
                  source_id: 'source-arxiv',
                  source_name: 'arXiv',
                  title: '一篇实习论文',
                  category: 'internship',
                  canonical_url: null,
                  summary: null,
                  recommendation_reason: null,
                  published_at: null,
                  fetched_at: '2026-12-10T00:00:00Z',
                  updated_at: null,
                  credibility: 'high',
                  time_status: 'unconfirmed',
                  read: false,
                  feedback: null,
                  score: 0,
                },
              ],
            }
          : { items: [] }
        return new Response(JSON.stringify(body), { status: 200 })
      }),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <InformationPage session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />
      </QueryClientProvider>,
    )
    fireEvent.contextMenu(await screen.findByText('一篇实习论文'))
    fireEvent.click(screen.getByRole('menuitem', { name: '删除一篇实习论文' }))
    await waitFor(() => expect(calls.some((call) => call === 'DELETE http://127.0.0.1:9/api/v1/information/item-arxiv')).toBe(true))
  })
})
