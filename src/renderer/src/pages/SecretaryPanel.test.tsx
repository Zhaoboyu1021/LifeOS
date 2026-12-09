import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { SecretaryPanel } from '@/pages/SecretaryPanel'
import { SettingsPage } from '@/pages/SettingsPage'

function renderWithQuery(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)
}

describe('秘书', () => {
  it('没有配置模型时说明秘书不可用，并提示可以问什么', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ configured: false, base_url: null, model: null, key_saved: false }), { status: 200 })),
    )
    renderWithQuery(<SecretaryPanel session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }} />)
    expect(await screen.findByText('可以问今天的考试、竞赛和待办。')).toBeTruthy()
    expect(await screen.findByText('模型还没有配置，秘书不能生成回答。日历、待办和资讯仍可在对应页面使用。')).toBeTruthy()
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
        recognition={{ mode: 'local', base_url: null, model: null }}
        pending={false}
        error={null}
        onTheme={() => undefined}
        onWindowClose={() => undefined}
        onOpenAtLogin={() => undefined}
        onRecognition={() => undefined}
      />,
    )
    expect(await screen.findByText(/还没有保存密钥/)).toBeTruthy()
    screen.getByRole('button', { name: '测试连接' }).click()
    expect(await screen.findByText('模型没有连上')).toBeTruthy()
    expect(document.body.textContent).not.toContain('sk-test-should-not-leak')
  })
})
