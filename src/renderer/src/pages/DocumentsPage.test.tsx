import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { DocumentsPage } from '@/pages/DocumentsPage'
import type { UploadedDocument } from '@/types'

describe('文件页', () => {
  it('没有上传记录时显示空状态', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ items: [] }), { status: 200 })),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <DocumentsPage session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />
      </QueryClientProvider>,
    )
    expect(await screen.findByText('还没有上传考试文件。可以上传 PDF、截图或 xlsx。')).toBeTruthy()
    expect(screen.getByRole('region', { name: '也可以拖动文件或图片至此处' })).toBeTruthy()
  })

  it('把文件拖进虚线框会上传', async () => {
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET'
        calls.push(method)
        if (method === 'POST') {
          return new Response(
            JSON.stringify({
              id: 'doc-drop',
              original_name: '考试.png',
              media_type: 'image/png',
              byte_size: 3,
              status: 'extracted',
              error_message: null,
              warning: null,
              extractor: 'vision',
              created_at: '2026-12-09T00:00:00Z',
              import_id: 'import-drop',
              import_status: 'pending',
              accepted_count: 0,
              candidates: [],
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
        <DocumentsPage session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />
      </QueryClientProvider>,
    )
    const zone = await screen.findByRole('region', { name: '也可以拖动文件或图片至此处' })
    const file = new File(['png'], '考试.png', { type: 'image/png' })
    fireEvent.drop(zone, { dataTransfer: { files: [file] } })
    await waitFor(() => expect(calls).toContain('POST'))
  })

  it('导入勾选时会同时提交日历和待办', async () => {
    const document: UploadedDocument = {
      id: 'doc-1',
      original_name: '考试截图.png',
      media_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      byte_size: 100,
      status: 'extracted',
      error_message: null,
      warning: null,
      extractor: 'vision',
      created_at: '2026-12-09T00:00:00Z',
      import_id: 'import-1',
      import_status: 'pending',
      accepted_count: 0,
      candidates: [
        {
          id: 'cand-1',
          title: '大学物理',
          event_type: 'exam',
          event_date: '2026-12-21',
          start_time: null,
          end_time: null,
          location: null,
          exam_kind: null,
          date_text: '12月21日',
          needs_review: ['start_time'],
          confidence: 0.5,
          status: 'pending',
          selected: true,
          import_target: 'todo',
          recurrence_rule: null,
          excerpt: null,
          duplicate_of: null,
          calendar_event_id: null,
          todo_id: null,
        },
      ],
    }
    const calls: { url: string; method: string; body: string | null }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET'
        calls.push({ url: String(url), method, body: typeof init?.body === 'string' ? init.body : null })
        if (method === 'GET' && String(url).endsWith('/documents')) {
          return new Response(JSON.stringify({ items: [document] }), { status: 200 })
        }
        if (method === 'PATCH') {
          return new Response(JSON.stringify(document.candidates[0]), { status: 200 })
        }
        if (method === 'POST') {
          return new Response(JSON.stringify({ id: 'import-1', status: 'confirmed', accepted_count: 1 }), { status: 200 })
        }
        return new Response(JSON.stringify({ items: [] }), { status: 200 })
      }),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <DocumentsPage session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />
      </QueryClientProvider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: '大学物理导入日历' }))
    fireEvent.click(screen.getByRole('button', { name: '导入勾选' }))
    await waitFor(() => {
      expect(calls.some((call) => call.method === 'POST' && call.url.endsWith('/confirm'))).toBe(true)
    })
    const patch = calls.find((call) => call.method === 'PATCH')
    const confirm = calls.find((call) => call.method === 'POST' && call.url.endsWith('/confirm'))
    expect(patch?.body && JSON.parse(patch.body).import_target).toBe('both')
    expect(calls.indexOf(patch!)).toBeLessThan(calls.indexOf(confirm!))
  })

  it('两个都选中时再点其中一个会取消，并且至少保留一个', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            items: [
              {
                id: 'doc-1',
                original_name: '考试截图.png',
                media_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                byte_size: 100,
                status: 'extracted',
                error_message: null,
                warning: null,
                extractor: 'vision',
                created_at: '2026-12-09T00:00:00Z',
                import_id: 'import-1',
                import_status: 'pending',
                accepted_count: 0,
                candidates: [
                  {
                    id: 'cand-1',
                    title: '大学物理',
                    event_type: 'exam',
                    event_date: '2026-12-21',
                    start_time: null,
                    end_time: null,
                    location: null,
                    exam_kind: null,
                    date_text: null,
                    needs_review: [],
                    confidence: 0.5,
                    status: 'pending',
                    selected: true,
                    import_target: 'todo',
                    recurrence_rule: null,
                    excerpt: null,
                    duplicate_of: null,
                    calendar_event_id: null,
                    todo_id: null,
                  },
                ],
              },
            ],
          }),
          { status: 200 },
        ),
      ),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <DocumentsPage session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />
      </QueryClientProvider>,
    )
    const calendar = await screen.findByRole('button', { name: '大学物理导入日历' })
    const todo = screen.getByRole('button', { name: '大学物理导入待办' })
    expect(calendar.getAttribute('aria-pressed')).toBe('false')
    expect(todo.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(calendar)
    expect(calendar.getAttribute('aria-pressed')).toBe('true')
    expect(todo.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(todo)
    expect(calendar.getAttribute('aria-pressed')).toBe('true')
    expect(todo.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(calendar)
    expect(calendar.getAttribute('aria-pressed')).toBe('true')
    expect(todo.getAttribute('aria-pressed')).toBe('false')
  })

  it('选择不保留课程编号时会去掉标题前面的编号', async () => {
    const document: UploadedDocument = {
      id: 'doc-code',
      original_name: '考试截图.png',
      media_type: 'image/png',
      byte_size: 100,
      status: 'extracted',
      error_message: null,
      warning: null,
      extractor: 'vision',
      created_at: '2026-12-10T00:00:00Z',
      import_id: 'import-code',
      import_status: 'pending',
      accepted_count: 0,
      candidates: [
        {
          id: 'cand-code',
          title: '[SAI02001]概率统计与随机过程',
          event_type: 'exam',
          event_date: '2026-12-30',
          start_time: '13:00',
          end_time: '14:40',
          location: '教八楼101',
          exam_kind: null,
          date_text: null,
          needs_review: [],
          confidence: 0.8,
          status: 'pending',
          selected: true,
          import_target: 'calendar',
          recurrence_rule: null,
          excerpt: null,
          duplicate_of: null,
          calendar_event_id: null,
          todo_id: null,
        },
      ],
    }
    const calls: { url: string; method: string; body: string | null }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET'
        calls.push({ url: String(url), method, body: typeof init?.body === 'string' ? init.body : null })
        if (method === 'GET' && String(url).endsWith('/documents')) {
          return new Response(JSON.stringify({ items: [document] }), { status: 200 })
        }
        if (method === 'PATCH') {
          return new Response(JSON.stringify({ ...document.candidates[0], title: '概率统计与随机过程' }), { status: 200 })
        }
        if (method === 'POST') {
          return new Response(JSON.stringify({ id: 'import-code', status: 'confirmed', accepted_count: 1 }), { status: 200 })
        }
        return new Response(JSON.stringify({ items: [document] }), { status: 200 })
      }),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <DocumentsPage session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />
      </QueryClientProvider>,
    )
    const title = await screen.findByRole('textbox', { name: '标题' })
    expect((title as HTMLInputElement).value).toBe('[SAI02001]概率统计与随机过程')
    const keep = screen.getByRole('button', { name: '是' })
    const drop = screen.getByRole('button', { name: '否' })
    expect(keep.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(drop)
    expect(drop.getAttribute('aria-pressed')).toBe('true')
    expect((title as HTMLInputElement).value).toBe('概率统计与随机过程')
    fireEvent.click(keep)
    expect((title as HTMLInputElement).value).toBe('[SAI02001]概率统计与随机过程')
    fireEvent.click(drop)
    fireEvent.click(screen.getByRole('button', { name: '导入勾选' }))
    await waitFor(() => {
      const patch = calls.find((call) => call.method === 'PATCH')
      expect(patch?.body && JSON.parse(patch.body).title).toBe('概率统计与随机过程')
    })
  })
})
