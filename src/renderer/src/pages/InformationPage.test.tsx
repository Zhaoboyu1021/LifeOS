import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { InformationPage } from '@/pages/InformationPage'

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
    expect(screen.getByRole('button', { name: '添加全国大学生数学建模竞赛' })).toBeTruthy()
  })
})
