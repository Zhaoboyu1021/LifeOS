import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { TodosPage } from '@/pages/TodosPage'
import type { TodoDetail } from '@/types'

const homework: TodoDetail = {
  id: 'todo-1',
  title: '软件工程作业3',
  detail: null,
  priority: 'high',
  category: '作业',
  due_at: '2027-01-15T03:00:00Z',
  status: 'open',
  parent_id: null,
  completed_at: null,
  calendar_event_id: null,
  recurrence_rule: null,
  created_at: '2026-12-21T00:00:00Z',
  updated_at: '2026-12-21T00:00:00Z',
}

function renderTodos(fetchMock: ReturnType<typeof vi.fn>) {
  vi.stubGlobal('fetch', fetchMock)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <TodosPage session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />
    </QueryClientProvider>,
  )
}

describe('待办页', () => {
  it('没有待办时显示空状态', async () => {
    renderTodos(vi.fn(async () => new Response(JSON.stringify({ items: [] }), { status: 200 })))
    expect(await screen.findByText('还没有待办。')).toBeTruthy()
  })

  it('空着点添加子任务会说明先写下子任务', async () => {
    renderTodos(vi.fn(async () => new Response(JSON.stringify({ items: [homework] }), { status: 200 })))
    expect(await screen.findByText('软件工程作业3')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '添加子任务' }))
    expect(await screen.findByText('先写下子任务。')).toBeTruthy()
  })

  it('添加到日历后询问本地提醒或系统日历', async () => {
    const calls: string[] = []
    renderTodos(
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        calls.push(`${init?.method ?? 'GET'} ${url}`)
        if (url.endsWith('/calendar') && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              todo: { ...homework, calendar_event_id: 'event-1' },
              event: {
                id: 'event-1',
                title: '软件工程作业3',
                event_type: 'assignment',
                start_at: homework.due_at,
                end_at: '2027-01-15T04:00:00Z',
                all_day: false,
                location: null,
                color: '#ff9500',
                recurrence_rule: null,
                reminder_minutes: null,
                origin: 'user',
                status: 'confirmed',
                source_label: null,
                notes: null,
              },
              conflicts: [],
            }),
            { status: 200 },
          )
        }
        if (url.endsWith('/calendar/sync') && init?.method === 'POST') {
          return new Response(JSON.stringify({ status: 'reminded', message: '已加上本地提醒。' }), { status: 200 })
        }
        return new Response(JSON.stringify({ items: [homework] }), { status: 200 })
      }),
    )
    expect(await screen.findByRole('button', { name: '添加到日历' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '添加到日历' }))
    expect(await screen.findByText('已把「软件工程作业3」加入日历。要同步到本地提醒，还是系统日历？')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '本地提醒' }))
    expect(await screen.findByText('已加上本地提醒。')).toBeTruthy()
    await waitFor(() => {
      expect(calls.some((item) => item.includes('/todos/todo-1/calendar/sync'))).toBe(true)
    })
  })

  it('没有截止时间时说明不能加入日历', async () => {
    renderTodos(
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/calendar') && init?.method === 'POST') {
          return new Response(
            JSON.stringify({ error: { message: '这条待办还没有截止时间，先补上截止时间再加入日历。' } }),
            { status: 422 },
          )
        }
        return new Response(JSON.stringify({ items: [{ ...homework, due_at: null, title: '计算机网络作业' }] }), {
          status: 200,
        })
      }),
    )
    expect(await screen.findByText('计算机网络作业')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '添加到日历' }))
    expect(await screen.findByText('这条待办还没有截止时间，先补上截止时间再加入日历。')).toBeTruthy()
  })
})
