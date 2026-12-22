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
    expect(screen.getByRole('button', { name: '已收藏' })).toBeTruthy()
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

  it('添加网站后立刻刷新这个来源', async () => {
    const calls: { method: string; url: string; body: string | null }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const body = typeof init?.body === 'string' ? init.body : null
        calls.push({ method: init?.method ?? 'GET', url, body })
        if (init?.method === 'POST' && url.endsWith('/sources/site')) {
          return new Response(
            JSON.stringify({
              id: 'source-site',
              name: 'news.example.com',
              source_type: 'web',
              endpoint: 'https://news.example.com/',
              config: { kind: 'site' },
              credibility: 'unknown',
              enabled: true,
              fetch_interval_minutes: 360,
              category: 'custom',
              last_fetched_at: null,
              last_status: null,
              last_error: null,
            }),
            { status: 200 },
          )
        }
        if (init?.method === 'POST' && url.includes('/fetch')) {
          return new Response(JSON.stringify({ status: 'ok', error: null, inserted: 1, items: [] }), { status: 200 })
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
    fireEvent.change(await screen.findByRole('textbox', { name: '网站链接' }), {
      target: { value: 'https://news.example.com/' },
    })
    fireEvent.click(screen.getByRole('button', { name: '添加' }))
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.url.includes('/sources/source-site/fetch'))).toBe(true))
    const created = calls.find((call) => call.method === 'POST' && call.url.endsWith('/sources/site'))
    expect(JSON.parse(created?.body ?? '{}')).toEqual({ url: 'https://news.example.com/', name: null })
  })

  it('来源地址过长时仍把刷新留在右侧', async () => {
    const endpoint = `https://www.example.com/interns?keyword=${'a'.repeat(180)}&type=intern`
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        const body = url.includes('/sources')
          ? {
              items: [
                {
                  id: 'source-jobs',
                  name: '搜索：实习招聘',
                  source_type: 'web',
                  endpoint,
                  config: {},
                  credibility: 'unknown',
                  enabled: true,
                  fetch_interval_minutes: 360,
                  category: 'internship',
                  last_fetched_at: null,
                  last_status: 'error',
                  last_error: '来源暂时连不上，已保留原来的条目',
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
    const address = await screen.findByText(/实习招聘 · https:\/\/www\.example\.com/)
    expect(address.className).toContain('truncate')
    const row = address.closest('li')
    expect(row?.className).not.toContain('flex-wrap')
    expect(row?.querySelector('button')?.textContent).toBe('刷新')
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
                  route: 'display',
                  deadline_status: null,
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

  it('保存学校页面后直接刷新，不再勾选', async () => {
    const saveSchoolPage = vi.fn(async () => ({ saved: true }))
    const refreshSignedPages = vi.fn(async () => '已放入 2 条资讯')
    window.lifeos = {
      getSession: async () => ({ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }),
      saveModelKey: async () => ({ saved: true }),
      clearModelKey: async () => ({ saved: false }),
      hasModelKey: async () => false,
      setOpenAtLogin: async () => ({ applied: false, openAtLogin: false, status: 'ok' }),
      getDataDir: async () => '/tmp/lifeos',
      pickBackground: async () => null,
      schoolLoginSaved: async () => false,
      saveSchoolPage,
      refreshSignedPages,
    }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ items: [] }), { status: 200 })))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <InformationPage session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />
      </QueryClientProvider>,
    )
    expect(await screen.findByPlaceholderText('需要登录的网站，例如 https://example.edu/notices')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('学校页面'), { target: { value: 'https://portal.example.com/notices' } })
    fireEvent.change(screen.getByLabelText('学校账号'), { target: { value: 'student' } })
    fireEvent.change(screen.getByLabelText('学校密码'), { target: { value: 'secret' } })
    fireEvent.click(screen.getByRole('button', { name: '保存并刷新' }))
    await waitFor(() => expect(saveSchoolPage).toHaveBeenCalledWith('https://portal.example.com/notices', 'student', 'secret'))
    expect(refreshSignedPages).toHaveBeenCalledWith('https://portal.example.com/notices')
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(await screen.findByText('已放入 2 条资讯')).toBeTruthy()
    delete window.lifeos
  })

  it('学校来源在后台刷新，只有验证码才打开窗口', async () => {
    const calls: string[] = []
    const openSignedInWindow = vi.fn(async () => undefined)
    const refreshSignedPages = vi.fn(async () => '这次没有新的链接，原来的条目还在')
    window.lifeos = {
      getSession: async () => ({ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }),
      saveModelKey: async () => ({ saved: true }),
      clearModelKey: async () => ({ saved: false }),
      hasModelKey: async () => false,
      setOpenAtLogin: async () => ({ applied: false, openAtLogin: false, status: 'ok' }),
      getDataDir: async () => '/tmp/lifeos',
      pickBackground: async () => null,
      openSignedInWindow,
      schoolLoginSaved: async () => true,
      refreshSignedPages,
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        calls.push(`${init?.method ?? 'GET'} ${url}`)
        if (url.endsWith('/sources')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'source-signed',
                  name: '校内通知',
                  source_type: 'web',
                  endpoint: 'https://portal.example.com/notices',
                  config: { kind: 'signed-in' },
                  credibility: 'unknown',
                  enabled: false,
                  fetch_interval_minutes: 360,
                  category: 'custom',
                  last_fetched_at: null,
                  last_status: 'error',
                  last_error: '登录页有验证码，原来的条目还在',
                },
              ],
            }),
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
    fireEvent.click(await screen.findByRole('button', { name: '校内通知刷新' }))
    await waitFor(() => expect(refreshSignedPages).toHaveBeenCalledWith('https://portal.example.com/notices'))
    expect(openSignedInWindow).not.toHaveBeenCalled()
    expect(calls.some((call) => call.includes('/fetch'))).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '验证码需要自己完成' }))
    expect(openSignedInWindow).toHaveBeenCalledWith('https://portal.example.com/notices', undefined)
    delete window.lifeos
  })

  it('右键删除登录来源时不再保存这个页面', async () => {
    const forgetSchoolPage = vi.fn(async () => undefined)
    const calls: string[] = []
    window.lifeos = {
      getSession: async () => ({ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }),
      saveModelKey: async () => ({ saved: true }),
      clearModelKey: async () => ({ saved: false }),
      hasModelKey: async () => false,
      setOpenAtLogin: async () => ({ applied: false, openAtLogin: false, status: 'ok' }),
      getDataDir: async () => '/tmp/lifeos',
      pickBackground: async () => null,
      schoolLoginSaved: async () => true,
      forgetSchoolPage,
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        calls.push(`${init?.method ?? 'GET'} ${url}`)
        if (init?.method === 'DELETE') return new Response(JSON.stringify({ status: 'deleted' }), { status: 200 })
        if (url.endsWith('/sources')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'source-signed',
                  name: '校内通知',
                  source_type: 'web',
                  endpoint: 'https://portal.example.com/notices',
                  config: { kind: 'signed-in' },
                  credibility: 'unknown',
                  enabled: false,
                  fetch_interval_minutes: 360,
                  category: 'custom',
                  last_fetched_at: null,
                  last_status: 'error',
                  last_error: '这个页面里没有读出通知标题，原来的条目还在',
                },
              ],
            }),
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
    fireEvent.contextMenu(await screen.findByText('校内通知'))
    fireEvent.click(screen.getByRole('menuitem', { name: '删除校内通知' }))
    await waitFor(() => expect(forgetSchoolPage).toHaveBeenCalledWith('https://portal.example.com/notices'))
    expect(calls.some((call) => call === 'DELETE http://127.0.0.1:9/api/v1/sources/source-signed')).toBe(true)
    delete window.lifeos
  })

  it('学校通知的原文在登录窗口里打开', async () => {
    const openSignedInWindow = vi.fn(async () => undefined)
    window.lifeos = {
      getSession: async () => ({ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }),
      saveModelKey: async () => ({ saved: true }),
      clearModelKey: async () => ({ saved: false }),
      hasModelKey: async () => false,
      setOpenAtLogin: async () => ({ applied: false, openAtLogin: false, status: 'ok' }),
      getDataDir: async () => '/tmp/lifeos',
      pickBackground: async () => null,
      openSignedInWindow,
      schoolLoginSaved: async () => true,
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.endsWith('/sources')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'source-signed',
                  name: '校内通知',
                  source_type: 'web',
                  endpoint: 'https://vpn.example/prefix/portal/index.html',
                  config: { kind: 'signed-in' },
                  credibility: 'unknown',
                  enabled: false,
                  fetch_interval_minutes: 360,
                  category: 'custom',
                  last_fetched_at: null,
                  last_status: 'ok',
                  last_error: null,
                },
              ],
            }),
            { status: 200 },
          )
        }
        if (url.includes('/information')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'item-notice',
                  source_id: 'source-signed',
                  source_name: '校内通知',
                  title: '一条校内通知',
                  category: 'campus',
                  canonical_url: 'https://campus.example/portal/index.html#act=sems-demo_detail&pim_id=1002',
                  summary: null,
                  recommendation_reason: null,
                  published_at: '2026-12-01T09:00:00Z',
                  fetched_at: '2026-12-19T00:00:00Z',
                  updated_at: null,
                  credibility: 'unknown',
                  time_status: 'confirmed',
                  read: false,
                  feedback: null,
                  score: 0,
                  route: 'display',
                  deadline_status: null,
                },
              ],
            }),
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
    fireEvent.click(await screen.findByRole('link', { name: '原文' }))
    expect(openSignedInWindow).toHaveBeenCalledWith(
      'https://vpn.example/prefix/portal/index.html#act=sems-demo_detail&pim_id=1002',
      'https://vpn.example/prefix/portal/index.html',
    )
    delete window.lifeos
  })

  it('点星星会收藏，再点会取消', async () => {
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
          return new Response(JSON.stringify({ id: 'item-arxiv', feedback: favorited ? 'favorite' : null }), { status: 200 })
        }
        if (url.includes('/information')) {
          return new Response(
            JSON.stringify({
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
                  read: favorited,
                  feedback: favorited ? 'favorite' : null,
                  score: favorited ? 5 : 0,
                  route: 'display',
                  deadline_status: null,
                },
              ],
            }),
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
    fireEvent.click(await screen.findByRole('button', { name: '收藏' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '取消收藏' }).getAttribute('aria-pressed')).toBe('true'))
    expect(calls.some((call) => call.method === 'POST' && call.url.includes('/information/item-arxiv/feedback') && call.body?.includes('favorite'))).toBe(
      true,
    )
    fireEvent.click(screen.getByRole('button', { name: '取消收藏' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '收藏' }).getAttribute('aria-pressed')).toBe('false'))
    expect(calls.some((call) => call.method === 'POST' && call.url.includes('/information/item-arxiv/feedback') && call.body?.includes('clear'))).toBe(
      true,
    )
  })

  it('已收藏只显示收藏过的资讯', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/information')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'item-kept',
                  source_id: 'source-arxiv',
                  source_name: 'arXiv',
                  title: '收藏过的实习',
                  category: 'internship',
                  canonical_url: null,
                  summary: null,
                  recommendation_reason: null,
                  published_at: null,
                  fetched_at: '2026-12-10T00:00:00Z',
                  updated_at: null,
                  credibility: 'high',
                  time_status: 'unconfirmed',
                  read: true,
                  feedback: 'favorite',
                  score: 5,
                  route: 'display',
                  deadline_status: null,
                },
                {
                  id: 'item-other',
                  source_id: 'source-arxiv',
                  source_name: 'arXiv',
                  title: '没有收藏的实习',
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
                  route: 'display',
                  deadline_status: null,
                },
              ],
            }),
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
    expect(await screen.findByText('收藏过的实习')).toBeTruthy()
    expect(screen.getByText('没有收藏的实习')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '已收藏' }))
    expect(await screen.findByText('收藏过的实习')).toBeTruthy()
    expect(screen.queryByText('没有收藏的实习')).toBeNull()
    expect(screen.getByRole('button', { name: '取消收藏' })).toBeTruthy()
  })

  it('没有收藏时已收藏显示空状态', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/information')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'item-other',
                  source_id: 'source-arxiv',
                  source_name: 'arXiv',
                  title: '没有收藏的实习',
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
                  route: 'display',
                  deadline_status: null,
                },
              ],
            }),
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
    expect(await screen.findByText('没有收藏的实习')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '已收藏' }))
    expect(await screen.findByText('还没有收藏的资讯。')).toBeTruthy()
    expect(screen.queryByText('没有收藏的实习')).toBeNull()
  })

  it('列出综合评分、分流去向和原文链接', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/information')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'item-rank',
                  source_id: 'source-arxiv',
                  source_name: 'arXiv',
                  title: '一篇建议先看的论文',
                  category: 'research',
                  canonical_url: 'https://arxiv.org/abs/0000.00000',
                  summary: null,
                  recommendation_reason: '与你填写的兴趣「科研前沿」相符',
                  published_at: '2026-12-18T00:00:00Z',
                  fetched_at: '2026-12-19T00:00:00Z',
                  updated_at: null,
                  credibility: 'high',
                  time_status: 'confirmed',
                  read: false,
                  feedback: null,
                  score: 72,
                  route: 'briefing',
                  deadline_status: null,
                },
              ],
            }),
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
    expect(await screen.findByText('一篇建议先看的论文')).toBeTruthy()
    expect(screen.getByText('综合评分 72 · 建议先看')).toBeTruthy()
    expect(screen.getByRole('link', { name: '原文' }).getAttribute('href')).toBe('https://arxiv.org/abs/0000.00000')
  })
})
