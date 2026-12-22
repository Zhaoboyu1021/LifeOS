import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { adaptTextColor } from '@/lib/text-style'
import { SettingsPage } from '@/pages/SettingsPage'

function renderSettings(fetchMock: ReturnType<typeof vi.fn>) {
  vi.stubGlobal('fetch', fetchMock)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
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
      />
    </QueryClientProvider>,
  )
}

const savedProfile = {
  id: 'profile-1',
  identity_type: 'student',
  nickname: '小林',
  school: '一所大学',
  major: '计算机',
  grade_level: '大三',
  education_stage: '本科',
  internship_direction: '算法',
  further_study_goal: '',
  push_preferences: { categories: ['竞赛'] },
  reminder_preferences: { time: '08:00' },
  onboarding_completed: true,
  interests: [{ id: 'tag-1', kind: 'domain', value: '人工智能', origin: 'explicit', active: true }],
}

describe('设置页数据', () => {
  it('切换主题用可见按钮，不滚动设置页', () => {
    const onTheme = vi.fn()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).endsWith('/interests')) return new Response(JSON.stringify({ items: [] }), { status: 200 })
        return new Response(JSON.stringify({ configured: false, base_url: null, model: null, key_saved: false }), { status: 200 })
      }),
    )
    render(
      <QueryClientProvider client={client}>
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
          onTheme={onTheme}
          onWindowClose={() => undefined}
          onOpenAtLogin={() => undefined}
          onSystemCalendar={() => undefined}
          background={false}
          backgroundUrl={null}
          onBackgroundFile={() => undefined}
          onClearBackground={() => undefined}
          onRecognition={() => undefined}
        />
      </QueryClientProvider>,
    )
    const scroller = document.querySelector<HTMLElement>('[data-settings-scroll]')
    expect(scroller).toBeTruthy()
    if (scroller) scroller.scrollTop = 320
    fireEvent.click(screen.getByRole('radio', { name: '深色' }))
    expect(onTheme).toHaveBeenCalledWith('dark')
    expect(screen.getByRole('radio', { name: '深色' }).tagName).toBe('BUTTON')
    expect(document.querySelector('input[name="theme"]')).toBeNull()
    expect(scroller?.scrollTop).toBe(320)
  })

  it('系统日历开关交给设置保存', () => {
    const onSystemCalendar = vi.fn()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).endsWith('/interests')) return new Response(JSON.stringify({ items: [] }), { status: 200 })
        return new Response(JSON.stringify({ configured: false, base_url: null, model: null, key_saved: false }), { status: 200 })
      }),
    )
    render(
      <QueryClientProvider client={client}>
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
          onSystemCalendar={onSystemCalendar}
          background={false}
          backgroundUrl={null}
          onBackgroundFile={() => undefined}
          onClearBackground={() => undefined}
          onRecognition={() => undefined}
        />
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('checkbox', { name: '把已确认的日程同步到系统日历' }))
    expect(onSystemCalendar).toHaveBeenCalledWith(true)
  })

  it('确认后才清除本地数据', async () => {
    const calls: string[] = []
    renderSettings(
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? 'GET'} ${url}`)
        if (String(url).endsWith('/interests')) return new Response(JSON.stringify({ items: [] }), { status: 200 })
        if (String(url).endsWith('/model/status')) {
          return new Response(JSON.stringify({ configured: false, base_url: null, model: null, key_saved: false }), { status: 200 })
        }
        return new Response(JSON.stringify({ status: 'purged' }), { status: 200 })
      }),
    )
    expect(await screen.findByRole('button', { name: '清除本地数据' })).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: '清除本地数据' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '清除本地数据' }))
    expect(screen.getByRole('dialog', { name: '清除本地数据' })).toBeTruthy()
    expect(calls.some((call) => call.startsWith('POST'))).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '确认清除' }))
    expect(await screen.findByText('本机数据已清除。主题和模型地址还在，密钥没有被删。登录窗口里的登录和保存的学校账号也已清除。')).toBeTruthy()
    expect(calls.some((call) => call.includes('/api/v1/data/purge'))).toBe(true)
  })

  it('导出备份会请求压缩包', async () => {
    const calls: string[] = []
    renderSettings(
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? 'GET'} ${url}`)
        if (String(url).includes('/data/export')) return new Response(new Uint8Array([1, 2, 3]), { status: 200 })
        if (String(url).endsWith('/interests')) return new Response(JSON.stringify({ items: [] }), { status: 200 })
        return new Response(JSON.stringify({ configured: false, base_url: null, model: null, key_saved: false }), { status: 200 })
      }),
    )
    fireEvent.click(await screen.findByRole('button', { name: '导出备份' }))
    expect(await screen.findByText('备份已开始下载。里面是数据库和上传的文件，没有密钥。')).toBeTruthy()
    expect(calls.some((call) => call.includes('/api/v1/data/export'))).toBe(true)
  })

  it('保存昵称后首页问候会用这个名字', async () => {
    const calls: { method: string; url: string; body: string | null }[] = []
    renderSettings(
      vi.fn(async (url: string, init?: RequestInit) => {
        const body = typeof init?.body === 'string' ? init.body : null
        calls.push({ method: init?.method ?? 'GET', url: String(url), body })
        if (String(url).endsWith('/profile') && init?.method === 'PUT') {
          return new Response(JSON.stringify({ ...savedProfile, nickname: '小周' }), { status: 200 })
        }
        if (String(url).endsWith('/profile')) return new Response(JSON.stringify(savedProfile), { status: 200 })
        if (String(url).endsWith('/interests')) return new Response(JSON.stringify({ items: [] }), { status: 200 })
        return new Response(JSON.stringify({ configured: false, base_url: null, model: null, key_saved: false }), { status: 200 })
      }),
    )
    const nickname = await screen.findByRole('textbox', { name: '昵称' })
    expect((nickname as HTMLInputElement).value).toBe('小林')
    fireEvent.change(nickname, { target: { value: '小周' } })
    fireEvent.click(screen.getByRole('button', { name: /^保存$/ }))
    expect(await screen.findByText('已保存。首页会显示「你好，小周」。')).toBeTruthy()
    const saved = calls.find((call) => call.method === 'PUT' && call.url.endsWith('/profile'))
    const payload = JSON.parse(saved?.body ?? '{}') as {
      nickname: string
      major: string
      interests: { value: string }[]
      push_preferences: { categories: string[] }
      complete: boolean
    }
    expect(payload.nickname).toBe('小周')
    expect(payload.major).toBe('计算机')
    expect(payload.interests.map((item) => item.value)).toEqual(['人工智能'])
    expect(payload.push_preferences.categories).toEqual(['竞赛'])
    expect(payload.complete).toBe(false)
    expect(calls.some((call) => call.url.endsWith('/profile/identity'))).toBe(false)
  })

  it('在我的里把身份从学生换成工作', async () => {
    const calls: { method: string; url: string; body: string | null }[] = []
    renderSettings(
      vi.fn(async (url: string, init?: RequestInit) => {
        const body = typeof init?.body === 'string' ? init.body : null
        calls.push({ method: init?.method ?? 'GET', url: String(url), body })
        if (String(url).endsWith('/profile/identity') && init?.method === 'POST') {
          return new Response(JSON.stringify({ ...savedProfile, identity_type: 'professional' }), { status: 200 })
        }
        if (String(url).endsWith('/profile') && init?.method === 'PUT') {
          return new Response(JSON.stringify(savedProfile), { status: 200 })
        }
        if (String(url).endsWith('/profile')) return new Response(JSON.stringify(savedProfile), { status: 200 })
        if (String(url).endsWith('/interests')) return new Response(JSON.stringify({ items: [] }), { status: 200 })
        return new Response(JSON.stringify({ configured: false, base_url: null, model: null, key_saved: false }), { status: 200 })
      }),
    )
    const identity = await screen.findByRole('combobox', { name: '身份' })
    expect((identity as HTMLSelectElement).value).toBe('student')
    fireEvent.change(identity, { target: { value: 'professional' } })
    fireEvent.click(screen.getByRole('button', { name: /^保存$/ }))
    expect(await screen.findByText('已保存。首页会显示「你好，小林」。身份已换成工作。')).toBeTruthy()
    expect(screen.queryByRole('textbox', { name: '专业' })).toBeNull()
    expect(screen.queryByRole('textbox', { name: '年级' })).toBeNull()
    expect(screen.queryByRole('textbox', { name: '学校' })).toBeNull()
    expect(screen.getByRole('textbox', { name: '单位/公司' })).toBeTruthy()
    const switched = calls.find((call) => call.method === 'POST' && call.url.endsWith('/profile/identity'))
    expect(JSON.parse(switched?.body ?? '{}')).toEqual({ identity_type: 'professional' })
  })

  it('取消科研后不再要求把科研放进侧栏', () => {
    const onModules = vi.fn()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).endsWith('/interests')) return new Response(JSON.stringify({ items: [] }), { status: 200 })
        if (String(url).endsWith('/profile')) return new Response(JSON.stringify(savedProfile), { status: 200 })
        return new Response(JSON.stringify({ configured: false, base_url: null, model: null, key_saved: false }), { status: 200 })
      }),
    )
    render(
      <QueryClientProvider client={client}>
        <SettingsPage
          session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }}
          theme="system"
          windowClose="tray"
          openAtLogin={false}
          loginState={null}
          systemCalendar={false}
          systemCalendarError={null}
          modules={['today', 'information', 'competitions', 'papers', 'calendar', 'todos', 'timer', 'documents']}
          onModules={onModules}
          background={false}
          backgroundUrl={null}
          recognition={{ mode: 'local', base_url: null, model: null }}
          pending={false}
          error={null}
          onTheme={() => undefined}
          onWindowClose={() => undefined}
          onOpenAtLogin={() => undefined}
          onSystemCalendar={() => undefined}
          onBackgroundFile={() => undefined}
          onClearBackground={() => undefined}
          onRecognition={() => undefined}
        />
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('checkbox', { name: '科研' }))
    expect(onModules).toHaveBeenCalledWith(['today', 'information', 'competitions', 'calendar', 'todos', 'timer', 'documents'])
  })

  it('上传图片和恢复默认都交给设置保存', () => {
    const onBackgroundFile = vi.fn()
    const onClearBackground = vi.fn()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).endsWith('/interests')) return new Response(JSON.stringify({ items: [] }), { status: 200 })
        return new Response(JSON.stringify({ configured: false, base_url: null, model: null, key_saved: false }), { status: 200 })
      }),
    )
    render(
      <QueryClientProvider client={client}>
        <SettingsPage
          session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }}
          theme="system"
          windowClose="tray"
          openAtLogin={false}
          loginState={null}
          systemCalendar={false}
          systemCalendarError={null}
          background
          backgroundUrl="blob:background"
          recognition={{ mode: 'local', base_url: null, model: null }}
          pending={false}
          error={null}
          onTheme={() => undefined}
          onWindowClose={() => undefined}
          onOpenAtLogin={() => undefined}
          onSystemCalendar={() => undefined}
          onBackgroundFile={onBackgroundFile}
          onClearBackground={onClearBackground}
          onRecognition={() => undefined}
        />
      </QueryClientProvider>,
    )
    expect(screen.getByAltText('当前背景').getAttribute('src')).toBe('blob:background')
    fireEvent.change(screen.getByLabelText('上传背景图片'), {
      target: { files: [new File(['<svg></svg>'], 'icon.svg', { type: 'image/svg+xml' })] },
    })
    expect(screen.getByRole('alert').textContent).toContain('只接受 PNG')
    expect(onBackgroundFile).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('上传背景图片'), {
      target: { files: [new File([new Uint8Array([1, 2, 3])], 'room.png', { type: 'image/png' })] },
    })
    expect(onBackgroundFile).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }))
    expect(onClearBackground).toHaveBeenCalledOnce()
  })

  it('取消选择背景后不上传，上传按钮还在', async () => {
    const onBackgroundFile = vi.fn()
    const pickBackground = vi.fn(async () => null)
    window.lifeos = {
      getSession: async () => ({ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }),
      saveModelKey: async () => ({ saved: true }),
      clearModelKey: async () => ({ saved: false }),
      hasModelKey: async () => false,
      setOpenAtLogin: async () => ({ applied: false, openAtLogin: false, status: 'ok' }),
      getDataDir: async () => '/tmp/lifeos',
      pickBackground,
    }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).endsWith('/interests')) return new Response(JSON.stringify({ items: [] }), { status: 200 })
        return new Response(JSON.stringify({ configured: false, base_url: null, model: null, key_saved: false }), { status: 200 })
      }),
    )
    render(
      <QueryClientProvider client={client}>
        <SettingsPage
          session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }}
          theme="system"
          windowClose="tray"
          openAtLogin={false}
          loginState={null}
          systemCalendar={false}
          systemCalendarError={null}
          background={false}
          backgroundUrl={null}
          recognition={{ mode: 'local', base_url: null, model: null }}
          pending={false}
          error={null}
          onTheme={() => undefined}
          onWindowClose={() => undefined}
          onOpenAtLogin={() => undefined}
          onSystemCalendar={() => undefined}
          onBackgroundFile={onBackgroundFile}
          onClearBackground={() => undefined}
          onRecognition={() => undefined}
        />
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: '上传图片' }))
    await vi.waitFor(() => expect(pickBackground).toHaveBeenCalledOnce())
    expect(onBackgroundFile).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '上传图片' })).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    delete window.lifeos
  })

  it('可以选择字体颜色和不透明度，也可以恢复默认', () => {
    const onTextStyle = vi.fn()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).endsWith('/interests')) return new Response(JSON.stringify({ items: [] }), { status: 200 })
        return new Response(JSON.stringify({ configured: false, base_url: null, model: null, key_saved: false }), { status: 200 })
      }),
    )
    render(
      <QueryClientProvider client={client}>
        <SettingsPage
          session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }}
          theme="light"
          windowClose="tray"
          openAtLogin={false}
          loginState={null}
          systemCalendar={false}
          systemCalendarError={null}
          background={false}
          backgroundUrl={null}
          textColor={null}
          textOpacity={100}
          recognition={{ mode: 'local', base_url: null, model: null }}
          pending={false}
          error={null}
          onTheme={() => undefined}
          onWindowClose={() => undefined}
          onOpenAtLogin={() => undefined}
          onSystemCalendar={() => undefined}
          onTextStyle={onTextStyle}
          onBackgroundFile={() => undefined}
          onClearBackground={() => undefined}
          onRecognition={() => undefined}
        />
      </QueryClientProvider>,
    )
    const slider = screen.getByLabelText('字体不透明度')
    fireEvent.change(slider, { target: { value: '80' } })
    fireEvent.pointerUp(slider)
    expect(onTextStyle).toHaveBeenCalledWith(null, 80)
    fireEvent.change(screen.getByLabelText('字体颜色'), { target: { value: '#112233' } })
    expect(onTextStyle).toHaveBeenCalledWith('#112233', 80)
    fireEvent.click(screen.getByRole('button', { name: '恢复主题颜色' }))
    expect(onTextStyle).toHaveBeenCalledWith(null, 100)
  })

  it('深色模式里会把选过的深色调亮', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).endsWith('/interests')) return new Response(JSON.stringify({ items: [] }), { status: 200 })
        return new Response(JSON.stringify({ configured: false, base_url: null, model: null, key_saved: false }), { status: 200 })
      }),
    )
    render(
      <QueryClientProvider client={client}>
        <SettingsPage
          session={{ baseUrl: 'http://127.0.0.1:9', token: 'test-token' }}
          theme="dark"
          windowClose="tray"
          openAtLogin={false}
          loginState={null}
          systemCalendar={false}
          systemCalendarError={null}
          background={false}
          backgroundUrl={null}
          textColor="#112233"
          textOpacity={100}
          recognition={{ mode: 'local', base_url: null, model: null }}
          pending={false}
          error={null}
          onTheme={() => undefined}
          onWindowClose={() => undefined}
          onOpenAtLogin={() => undefined}
          onSystemCalendar={() => undefined}
          onBackgroundFile={() => undefined}
          onClearBackground={() => undefined}
          onRecognition={() => undefined}
        />
      </QueryClientProvider>,
    )
    expect((screen.getByLabelText('字体颜色') as HTMLInputElement).value).toBe(adaptTextColor('#112233', true))
  })

  it('可以恢复默认排序权重', async () => {
    const calls: string[] = []
    renderSettings(
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? 'GET'} ${url}`)
        if (String(url).endsWith('/interests')) return new Response(JSON.stringify({ items: [] }), { status: 200 })
        if (String(url).includes('/rank-weights')) {
          return new Response(JSON.stringify({ alpha: 0.33, beta: 0.31, gamma: 0.16, delta: 0.2 }), { status: 200 })
        }
        if (String(url).endsWith('/model/status')) {
          return new Response(JSON.stringify({ configured: false, base_url: null, model: null, key_saved: false }), { status: 200 })
        }
        return new Response(JSON.stringify({}), { status: 200 })
      }),
    )
    expect(await screen.findByText('相关性 33%')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '恢复默认排序权重' }))
    await waitFor(() => {
      expect(calls.some((call) => call.includes('POST') && call.includes('/api/v1/rank-weights/reset'))).toBe(true)
    })
  })
})
