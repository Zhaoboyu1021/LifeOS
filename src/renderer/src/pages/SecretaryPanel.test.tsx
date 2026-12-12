import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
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
        recognition={{ mode: 'local', base_url: null, model: null }}
        pending={false}
        error={null}
        onTheme={() => undefined}
        onWindowClose={() => undefined}
        onOpenAtLogin={() => undefined}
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
})
