import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { useTimerStore } from '@/lib/timer-store'
import { SecretaryPanel } from '@/pages/SecretaryPanel'
import { SettingsPage } from '@/pages/SettingsPage'

function renderWithQuery(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)
}

function secretaryFetch(input: RequestInfo | URL, init?: RequestInit) {
  const url = String(input)
  if (url.endsWith('/api/v1/model/status')) {
    return new Response(JSON.stringify({ configured: false, base_url: null, model: null, key_saved: false }), { status: 200 })
  }
  if (url.endsWith('/api/v1/conversations') && init?.method !== 'POST') {
    return new Response(JSON.stringify({ items: [] }), { status: 200 })
  }
  return new Response(JSON.stringify({ items: [], confirmations: [] }), { status: 200 })
}

describe('秘书', () => {
  it('没有配置模型时说明秘书不可用，并提示可以问什么', async () => {
    vi.stubGlobal('fetch', vi.fn(secretaryFetch))
    renderWithQuery(<SecretaryPanel session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />)
    expect(await screen.findByText('还没有对话。')).toBeTruthy()
    expect(screen.queryByText('可以问今天的考试、竞赛和待办，也可以说想找实习，或说倒计时 10 分钟。')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '展开说明' }))
    expect(await screen.findByText('可以问今天的考试、竞赛和待办，也可以说想找实习，或说倒计时 10 分钟。')).toBeTruthy()
    expect(await screen.findByText('模型还没有配置时，秘书不能生成一般回答。找实习、安排日程、倒计时，以及日历、待办和资讯仍可使用。')).toBeTruthy()
  })

  it('点箭头会展开和收起秘书说明', async () => {
    vi.stubGlobal('fetch', vi.fn(secretaryFetch))
    renderWithQuery(<SecretaryPanel session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />)
    expect(await screen.findByRole('button', { name: '展开说明' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('也可以把考试表或课表拖进来，或直接说下周一开会。')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '展开说明' }))
    expect(screen.getByRole('button', { name: '收起说明' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('也可以把考试表或课表拖进来，或直接说下周一开会。')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '收起说明' }))
    expect(screen.getByRole('button', { name: '展开说明' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('也可以把考试表或课表拖进来，或直接说下周一开会。')).toBeNull()
    expect(screen.getByText('还没有对话。')).toBeTruthy()
  })

  it('会显示已经发出的话和秘书的回答', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/api/v1/model/status')) {
          return new Response(
            JSON.stringify({ configured: true, base_url: 'https://example.com/v1', model: 'glm-4-flash-250414', key_saved: true }),
            { status: 200 },
          )
        }
        if (url.endsWith('/api/v1/conversations') && init?.method !== 'POST') {
          return new Response(
            JSON.stringify({
              items: [{ id: 'c1', title: '今天的考试', created_at: '2026-12-14T00:00:00Z', updated_at: '2026-12-14T00:00:00Z' }],
            }),
            { status: 200 },
          )
        }
        if (url.endsWith('/messages') && init?.method === 'POST') {
          const body = JSON.parse(String(init.body)) as { content: string }
          return new Response(
            JSON.stringify({
              conversation_id: 'c1',
              message_id: 'a2',
              answer: '今天没有已确认的考试。',
              sources: [],
              confirmations: [],
              rejected_tools: [],
              available: true,
              echo: body.content,
            }),
            { status: 200 },
          )
        }
        if (url.endsWith('/messages')) {
          return new Response(
            JSON.stringify({
              items: [
                { id: 'u1', role: 'user', content: '今天有什么考试', sources: [], rejected_tools: [] },
                {
                  id: 'a1',
                  role: 'assistant',
                  content: '这个模型现在请求太频繁。稍后再问，或在设置里换成别的模型 没有修改任何数据。',
                  sources: [{ source_type: 'link', source_id: 'https://example.edu/timeline', title: '留学申请时间规划', url: 'https://example.edu/timeline' }],
                  rejected_tools: [],
                },
              ],
              confirmations: [],
            }),
            { status: 200 },
          )
        }
        return secretaryFetch(input, init)
      }),
    )
    renderWithQuery(<SecretaryPanel session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />)
    expect(await screen.findByText('今天有什么考试')).toBeTruthy()
    expect(screen.getByText('我')).toBeTruthy()
    expect(screen.getByTitle('我')).toBeTruthy()
    expect(screen.getByTitle('秘书')).toBeTruthy()
    expect(screen.getByText(/请求太频繁/)).toBeTruthy()
    expect(screen.getByText('原文')).toBeTruthy()
    expect(screen.getByRole('link', { name: '留学申请时间规划' }).getAttribute('href')).toBe('https://example.edu/timeline')
    expect(screen.queryByText(/来源：/)).toBeNull()
    fireEvent.change(screen.getByRole('textbox', { name: '问秘书' }), { target: { value: '明天呢' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(await screen.findByText('明天呢')).toBeTruthy()
    expect(await screen.findByText('今天没有已确认的考试。')).toBeTruthy()
  })

  it('发送前先补通知正文，回答下面给出这条原文', async () => {
    const prepared: string[] = []
    window.lifeos = {
      prepareSecretaryAnswer: async (question: string) => {
        prepared.push(question)
      },
    } as Window['lifeos']
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/api/v1/model/status')) {
          return new Response(
            JSON.stringify({ configured: true, base_url: 'https://example.com/v1', model: 'demo', key_saved: true }),
            { status: 200 },
          )
        }
        if (url.endsWith('/api/v1/conversations') && init?.method !== 'POST') {
          return new Response(
            JSON.stringify({
              items: [{ id: 'c1', title: '奖学金', created_at: '2026-12-19T00:00:00Z', updated_at: '2026-12-19T00:00:00Z' }],
            }),
            { status: 200 },
          )
        }
        if (url.endsWith('/messages') && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              conversation_id: 'c1',
              message_id: 'a2',
              answer: '找到 1 条相关通知。\n「研究生奖学金公示」（校内通知，2026-12-01）\n本次公示列出拟获奖研究生名单，公示期为五个工作日。',
              sources: [
                {
                  source_type: 'information',
                  source_id: 'n1',
                  title: '研究生奖学金公示',
                  url: 'https://portal.example.com/scholarship',
                },
              ],
              confirmations: [],
              rejected_tools: [],
              available: true,
            }),
            { status: 200 },
          )
        }
        if (url.endsWith('/messages')) {
          return new Response(JSON.stringify({ items: [], confirmations: [] }), { status: 200 })
        }
        return secretaryFetch(input, init)
      }),
    )
    renderWithQuery(<SecretaryPanel session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />)
    fireEvent.change(await screen.findByRole('textbox', { name: '问秘书' }), {
      target: { value: '最近学校有什么奖学金相关内容' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(await screen.findByText(/本次公示列出拟获奖研究生名单/)).toBeTruthy()
    expect(prepared).toEqual(['最近学校有什么奖学金相关内容'])
    expect(screen.getByText('原文')).toBeTruthy()
    expect(screen.getByRole('link', { name: '研究生奖学金公示' }).getAttribute('href')).toBe(
      'https://portal.example.com/scholarship',
    )
    expect(screen.queryByText('参考链接')).toBeNull()
    delete window.lifeos
  })

  it('学校通知的原文在登录窗口里打开', async () => {
    const opened: string[] = []
    window.lifeos = {
      openSignedInWindow: async (url?: string) => {
        if (url) opened.push(url)
      },
    } as Window['lifeos']
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/api/v1/model/status')) {
          return new Response(
            JSON.stringify({ configured: true, base_url: 'https://example.com/v1', model: 'demo', key_saved: true }),
            { status: 200 },
          )
        }
        if (url.endsWith('/api/v1/conversations') && init?.method !== 'POST') {
          return new Response(
            JSON.stringify({
              items: [{ id: 'c1', title: '奖学金', created_at: '2026-12-19T00:00:00Z', updated_at: '2026-12-19T00:00:00Z' }],
            }),
            { status: 200 },
          )
        }
        if (url.endsWith('/messages')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'a1',
                  role: 'assistant',
                  content: '找到 1 条相关通知。',
                  sources: [
                    {
                      source_type: 'information',
                      source_id: 'n1',
                      title: '研究生奖学金公示',
                      url: 'https://portal.example.com/notices#act=detail&pim_id=1002',
                    },
                  ],
                  rejected_tools: [],
                },
              ],
              confirmations: [],
            }),
            { status: 200 },
          )
        }
        return secretaryFetch(input, init)
      }),
    )
    renderWithQuery(<SecretaryPanel session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />)
    fireEvent.click(await screen.findByRole('link', { name: '研究生奖学金公示' }))
    expect(opened).toEqual(['https://portal.example.com/notices#act=detail&pim_id=1002'])
    delete window.lifeos
  })

  it('回车会发送，Shift 加回车仍换行', async () => {
    const posts: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/api/v1/model/status')) {
          return new Response(
            JSON.stringify({ configured: true, base_url: 'https://example.com/v1', model: 'demo', key_saved: true }),
            { status: 200 },
          )
        }
        if (url.endsWith('/api/v1/conversations') && init?.method !== 'POST') {
          return new Response(
            JSON.stringify({
              items: [{ id: 'c1', title: '今天的考试', created_at: '2026-12-14T00:00:00Z', updated_at: '2026-12-14T00:00:00Z' }],
            }),
            { status: 200 },
          )
        }
        if (url.endsWith('/messages') && init?.method === 'POST') {
          const body = JSON.parse(String(init.body)) as { content: string }
          posts.push(body.content)
          return new Response(
            JSON.stringify({
              conversation_id: 'c1',
              message_id: 'a2',
              answer: '今天没有已确认的考试。',
              sources: [],
              confirmations: [],
              rejected_tools: [],
              available: true,
            }),
            { status: 200 },
          )
        }
        if (url.endsWith('/messages')) {
          return new Response(JSON.stringify({ items: [], confirmations: [] }), { status: 200 })
        }
        return secretaryFetch(input, init)
      }),
    )
    renderWithQuery(<SecretaryPanel session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />)
    const box = await screen.findByRole('textbox', { name: '问秘书' })
    fireEvent.change(box, { target: { value: '明天呢' } })
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
    expect(posts).toEqual([])
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(await screen.findByText('明天呢')).toBeTruthy()
    expect(posts).toEqual(['明天呢'])
  })

  it('连接失败时只显示错误，不显示密钥', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.endsWith('/api/v1/model/test')) {
          return new Response(JSON.stringify({ ok: false, message: '模型没有连上' }), { status: 200 })
        }
        return new Response(JSON.stringify({ configured: false, base_url: null, model: null, key_saved: false }), { status: 200 })
      }),
    )
    renderWithQuery(
      <SettingsPage
        session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }}
        theme="system"
        windowClose="tray"
        openAtLogin={false}
        loginState={null}
        systemCalendar={false}
        systemCalendarError={null}
        recognition={{ mode: 'local', base_url: null, model: null }}
        pending={false}
        error={null}
        onTheme={() => undefined}
        onWindowClose={() => undefined}
        onOpenAtLogin={() => undefined}
        onSystemCalendar={() => undefined}
        background={false}
        backgroundUrl={null}
        onBackgroundFile={() => undefined}
        onClearBackground={() => undefined}
        onRecognition={() => undefined}
      />,
    )
    expect(await screen.findByText(/还没有保存密钥/)).toBeTruthy()
    screen.getByRole('button', { name: '测试连接' }).click()
    expect(await screen.findByText('模型没有连上')).toBeTruthy()
    expect(document.body.textContent).not.toContain('sk-test-should-not-leak')
  })

  it('用户画像里的标签可以取消，也可以搜索添加', async () => {
    let tags = [{ id: 'tag-1', kind: 'custom', value: '机器学习', origin: 'explicit', active: true }]
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.includes('/api/v1/interests') && init?.method === 'DELETE') {
          tags = []
          return new Response(JSON.stringify({ status: 'deleted' }), { status: 200 })
        }
        if (url.includes('/api/v1/interests') && init?.method === 'POST') {
          tags = [{ id: 'tag-2', kind: 'custom', value: '考研', origin: 'explicit', active: true }]
          return new Response(JSON.stringify(tags[0]), { status: 200 })
        }
        if (url.includes('/api/v1/interests')) {
          return new Response(JSON.stringify({ items: tags }), { status: 200 })
        }
        return new Response(JSON.stringify({ configured: false, base_url: null, model: null, key_saved: false }), { status: 200 })
      }),
    )
    renderWithQuery(
      <SettingsPage
        session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }}
        theme="system"
        windowClose="tray"
        openAtLogin={false}
        loginState={null}
        systemCalendar={false}
        systemCalendarError={null}
        recognition={{ mode: 'local', base_url: null, model: null }}
        pending={false}
        error={null}
        onTheme={() => undefined}
        onWindowClose={() => undefined}
        onOpenAtLogin={() => undefined}
        onSystemCalendar={() => undefined}
        background={false}
        backgroundUrl={null}
        onBackgroundFile={() => undefined}
        onClearBackground={() => undefined}
        onRecognition={() => undefined}
      />,
    )
    expect(await screen.findByText('机器学习')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '取消机器学习' }))
    expect(await screen.findByText('还没有标签。')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '添加标签' }))
    fireEvent.change(screen.getByRole('textbox', { name: '搜索标签' }), { target: { value: '考研' } })
    fireEvent.click(screen.getByRole('button', { name: '考研' }))
    expect(await screen.findByText('考研')).toBeTruthy()
  })

  it('拖进考试表后显示文件名，别的类型会说明不能收', async () => {
    vi.stubGlobal('fetch', vi.fn(secretaryFetch))
    renderWithQuery(<SecretaryPanel session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />)
    const form = await screen.findByRole('form', { name: '把文件拖给秘书' })
    fireEvent.drop(form, { dataTransfer: { files: [new File(['%PDF'], '考试.pdf', { type: 'application/pdf' })] } })
    expect(await screen.findByText('考试.pdf')).toBeTruthy()
    fireEvent.drop(form, { dataTransfer: { files: [new File(['hi'], '笔记.txt', { type: 'text/plain' })] } })
    expect(await screen.findByRole('alert')).toHaveTextContent('只接受 PDF、PNG、JPG 和 xlsx')
  })

  it('日历和待办可以一起选，确定后才询问系统日历', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/api/v1/model/status')) {
          return new Response(JSON.stringify({ configured: true, base_url: 'https://example.com/v1', model: 'demo', key_saved: true }), {
            status: 200,
          })
        }
        if (url.endsWith('/api/v1/conversations') && init?.method !== 'POST') {
          return new Response(
            JSON.stringify({ items: [{ id: 'c1', title: '开会', created_at: '2026-12-17T00:00:00Z', updated_at: '2026-12-17T00:00:00Z' }] }),
            { status: 200 },
          )
        }
        if (url.includes('/assistant/placements/') && init?.method === 'POST') {
          const body = JSON.parse(String(init.body)) as { choices?: string[] }
          if (!body.choices?.includes('calendar') || !body.choices?.includes('todo')) {
            return new Response(JSON.stringify({ error: { message: '没有同时选中' } }), { status: 422 })
          }
          return new Response(
            JSON.stringify({
              conversation_id: 'c1',
              message_id: 'a1',
              answer: '已写入日历：开会，2026-12-21 15:00。已写入待办：开会，2026-12-21 15:00。要同步到系统日历吗？',
              sources: [],
              confirmations: [],
              rejected_tools: [],
              available: true,
              placement: {
                message_id: 'a1',
                summary: '要同步到系统日历吗？',
                multiple: false,
                choices: [
                  { id: 'sync', label: '同步到系统日历' },
                  { id: 'skip', label: '不同步' },
                ],
              },
            }),
            { status: 200 },
          )
        }
        if (url.endsWith('/messages')) {
          return new Response(
            JSON.stringify({
              items: [
                { id: 'u1', role: 'user', content: '下周一15:00开会', sources: [], rejected_tools: [] },
                {
                  id: 'a1',
                  role: 'assistant',
                  content: '「开会」是 2026-12-21 15:00。要写入日历还是待办？',
                  sources: [],
                  rejected_tools: [],
                  placement: {
                    message_id: 'a1',
                    summary: '「开会」是 2026-12-21 15:00。可以写入日历、待办，或两个都写。',
                    multiple: true,
                    choices: [
                      { id: 'calendar', label: '写入日历' },
                      { id: 'todo', label: '写入待办' },
                    ],
                  },
                },
              ],
              confirmations: [],
            }),
            { status: 200 },
          )
        }
        return secretaryFetch(input, init)
      }),
    )
    renderWithQuery(<SecretaryPanel session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />)
    expect(await screen.findByRole('button', { name: '确定' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '写入日历' }))
    fireEvent.click(screen.getByRole('button', { name: '写入待办' }))
    fireEvent.click(screen.getByRole('button', { name: '确定' }))
    expect(await screen.findByRole('button', { name: '同步到系统日历' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '不同步' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '确定' })).toBeNull()
  })

  it('找实习后给出岗位和对应链接', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/api/v1/model/status')) {
          return new Response(
            JSON.stringify({ configured: false, base_url: null, model: null, key_saved: false }),
            { status: 200 },
          )
        }
        if (url.endsWith('/api/v1/conversations') && init?.method !== 'POST') {
          return new Response(JSON.stringify({ items: [] }), { status: 200 })
        }
        if (url.endsWith('/api/v1/conversations') && init?.method === 'POST') {
          return new Response(
            JSON.stringify({ id: 'c1', title: '新的对话', created_at: '2026-12-20T00:00:00Z', updated_at: '2026-12-20T00:00:00Z' }),
            { status: 200 },
          )
        }
        if (url.endsWith('/messages') && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              conversation_id: 'c1',
              message_id: 'a1',
              answer: '按「计算机」找到这些实习岗位：\n1. 计算机算法实习\n下面是对应链接。',
              sources: [
                {
                  source_type: 'information',
                  source_id: 'j1',
                  title: '计算机算法实习',
                  url: 'https://www.shixiseng.com/intern/inn_cs',
                },
              ],
              confirmations: [],
              rejected_tools: [],
              available: true,
            }),
            { status: 200 },
          )
        }
        if (url.endsWith('/messages')) {
          return new Response(JSON.stringify({ items: [], confirmations: [] }), { status: 200 })
        }
        return secretaryFetch(input, init)
      }),
    )
    renderWithQuery(<SecretaryPanel session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />)
    fireEvent.change(await screen.findByRole('textbox', { name: '问秘书' }), {
      target: { value: '我想找实习' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(await screen.findByText(/按「计算机」找到这些实习岗位/)).toBeTruthy()
    expect(screen.getByText('原文')).toBeTruthy()
    expect(screen.getByRole('link', { name: '计算机算法实习' }).getAttribute('href')).toBe(
      'https://www.shixiseng.com/intern/inn_cs',
    )
  })

  it('倒计时回答会把计时改成这段并开始', async () => {
    const opened: string[] = []
    const onOpen = () => opened.push('timer')
    window.addEventListener('lifeos-open-timer', onOpen)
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
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/messages') && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              conversation_id: 'c1',
              message_id: 'a1',
              answer: '已开始 10 分钟倒计时。',
              sources: [],
              confirmations: [],
              rejected_tools: [],
              available: true,
              timer: { action: 'start', minutes: 10 },
            }),
            { status: 200 },
          )
        }
        if (url.endsWith('/messages')) {
          return new Response(JSON.stringify({ items: [], confirmations: [] }), { status: 200 })
        }
        return secretaryFetch(input, init)
      }),
    )
    renderWithQuery(<SecretaryPanel session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />)
    fireEvent.change(await screen.findByRole('textbox', { name: '问秘书' }), {
      target: { value: '帮我倒计时10分钟' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(await screen.findByText('已开始 10 分钟倒计时。')).toBeTruthy()
    expect(useTimerStore.getState().focusMinutes).toBe(10)
    expect(useTimerStore.getState().running).toBe(true)
    expect(opened).toEqual(['timer'])
    window.removeEventListener('lifeos-open-timer', onOpen)
  })
})
