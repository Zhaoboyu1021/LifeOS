import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Workbench } from '@/shell/Workbench'
import { useUiStore } from '@/store'

function renderWorkbench() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <Workbench page="today" onPage={() => undefined} session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} modules={['today']}>
        <p>工作区</p>
      </Workbench>
    </QueryClientProvider>,
  )
}

describe('工作台宽度', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })
    localStorage.clear()
    useUiStore.setState({ collapsed: false, secretaryOpen: true, sidebarWidth: 240, secretaryWidth: 360 })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ items: [], confirmations: [], configured: false, base_url: null, model: null, key_saved: false }), { status: 200 })),
    )
  })

  it('向右拖动侧栏会变宽，向左拖动秘书会变宽', () => {
    renderWorkbench()
    const sidebar = screen.getByRole('separator', { name: '调整侧栏宽度' })
    fireEvent.pointerDown(sidebar, { button: 0, clientX: 240, pointerId: 1 })
    fireEvent.pointerMove(sidebar, { clientX: 300, pointerId: 1 })
    expect(sidebar.getAttribute('aria-valuenow')).toBe('300')
    expect(screen.getByRole('navigation', { name: '主导航' }).style.width).toBe('300px')

    const secretary = screen.getByRole('separator', { name: '调整秘书宽度' })
    fireEvent.pointerDown(secretary, { button: 0, clientX: 400, pointerId: 2 })
    fireEvent.pointerMove(secretary, { clientX: 340, pointerId: 2 })
    expect(secretary.getAttribute('aria-valuenow')).toBe('420')
  })

  it('侧栏不会拖过上限', () => {
    renderWorkbench()
    const sidebar = screen.getByRole('separator', { name: '调整侧栏宽度' })
    fireEvent.pointerDown(sidebar, { button: 0, clientX: 0, pointerId: 1 })
    fireEvent.pointerMove(sidebar, { clientX: 800, pointerId: 1 })
    expect(sidebar.getAttribute('aria-valuenow')).toBe('420')
  })
})
