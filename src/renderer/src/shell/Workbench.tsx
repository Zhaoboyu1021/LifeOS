import { BookOpen, Calendar, CalendarDays, ListTodo, Newspaper, PanelLeft, ScanText, Settings, Timer, Trophy } from 'lucide-react'
import { useEffect, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'

import { cn } from '@/lib/utils'
import { SecretaryPanel } from '@/pages/SecretaryPanel'
import { SECRETARY_MAX, SECRETARY_MIN, SIDEBAR_MAX, SIDEBAR_MIN, useUiStore } from '@/store'
import type { LifeOsSession, SidebarModule } from '@/types'

export type PageId = 'today' | 'information' | 'competitions' | 'papers' | 'calendar' | 'todos' | 'timer' | 'documents' | 'settings'

const items: { id: PageId; label: string; icon: typeof CalendarDays }[] = [
  { id: 'today', label: '今日', icon: CalendarDays },
  { id: 'information', label: '资讯', icon: Newspaper },
  { id: 'competitions', label: '竞赛', icon: Trophy },
  { id: 'papers', label: '科研', icon: BookOpen },
  { id: 'calendar', label: '日历', icon: Calendar },
  { id: 'todos', label: '待办', icon: ListTodo },
  { id: 'timer', label: '计时', icon: Timer },
  { id: 'documents', label: '识别', icon: ScanText },
  { id: 'settings', label: '设置', icon: Settings },
]

const titles: Record<PageId, string> = {
  today: '今日工作台',
  information: '资讯',
  competitions: '竞赛',
  papers: '科研',
  calendar: '日历',
  todos: '待办',
  timer: '计时',
  documents: '识别',
  settings: '设置',
}

export function Workbench({
  page,
  onPage,
  session,
  modules,
  backgroundUrl = null,
  children,
}: {
  page: PageId
  onPage: (page: PageId) => void
  session: LifeOsSession
  modules: SidebarModule[]
  backgroundUrl?: string | null
  children: ReactNode
}) {
  const collapsed = useUiStore((state) => state.collapsed)
  const setCollapsed = useUiStore((state) => state.setCollapsed)
  const secretaryOpen = useUiStore((state) => state.secretaryOpen)
  const setSecretaryOpen = useUiStore((state) => state.setSecretaryOpen)
  const sidebarWidth = useUiStore((state) => state.sidebarWidth)
  const setSidebarWidth = useUiStore((state) => state.setSidebarWidth)
  const secretaryWidth = useUiStore((state) => state.secretaryWidth)
  const setSecretaryWidth = useUiStore((state) => state.setSecretaryWidth)

  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 1180) setSecretaryOpen(false)
      if (window.innerWidth < 960) setCollapsed(true)
    }
    onResize()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [setCollapsed, setSecretaryOpen])

  const wallpaper = backgroundUrl
    ? { backgroundImage: `url(${JSON.stringify(backgroundUrl)})`, backgroundSize: 'cover', backgroundPosition: 'center' }
    : undefined

  return (
    <div className={cn('flex h-full', !backgroundUrl && 'bg-background')} style={wallpaper}>
      <nav
        aria-label="主导航"
        style={{ width: collapsed ? 56 : sidebarWidth }}
        className={cn('flex shrink-0 flex-col', backgroundUrl ? 'bg-sidebar/80' : 'bg-sidebar')}
      >
        <div className={cn('flex h-12 items-center px-4', collapsed && 'justify-center px-0')}>
          {collapsed ? (
            <span className="text-[13px] font-semibold tracking-tight">L</span>
          ) : (
            <span className="text-[15px] font-semibold tracking-tight">LifeOS</span>
          )}
        </div>
        <div className="flex flex-1 flex-col gap-0.5 px-2 py-2">
          {items
            .filter((item) => item.id === 'settings' || modules.some((id) => id === item.id))
            .map((item) => {
            const Icon = item.icon
            const active = page === item.id
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => onPage(item.id)}
                className={cn(
                  'flex h-8 items-center gap-2.5 rounded-xl px-2.5 text-left text-[13px]',
                  active ? 'bg-card font-medium text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.06)]' : 'text-foreground/80 hover:bg-black/5 dark:hover:bg-white/8',
                  collapsed && 'justify-center px-0',
                )}
              >
                <Icon aria-hidden="true" className={cn('size-4', active ? 'text-primary' : 'text-muted-foreground')} />
                {collapsed ? <span className="sr-only">{item.label}</span> : item.label}
              </button>
            )
          })}
        </div>
        <button
          type="button"
          className="m-2 flex h-8 items-center justify-center gap-2 rounded-xl text-[12px] text-muted-foreground hover:bg-black/5 dark:hover:bg-white/8"
          onClick={() => setCollapsed(!collapsed)}
        >
          <PanelLeft aria-hidden="true" className="size-4" />
          {collapsed ? <span className="sr-only">展开侧栏</span> : '收起侧栏'}
        </button>
      </nav>
      {collapsed ? null : (
        <ResizeHandle
          label="调整侧栏宽度"
          value={sidebarWidth}
          min={SIDEBAR_MIN}
          max={SIDEBAR_MAX}
          sign={1}
          onChange={setSidebarWidth}
        />
      )}
      <div className="relative flex min-w-0 flex-1 flex-col">
        {backgroundUrl ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{ backgroundColor: 'color-mix(in srgb, var(--background) 68%, transparent)' }}
          />
        ) : null}
        <header className="relative flex h-12 items-center justify-end border-b border-black/5 px-3 dark:border-white/8">
          <span className="pointer-events-none absolute inset-x-0 text-center text-[13px] font-semibold">{titles[page]}</span>
          <button
            type="button"
            className="relative z-10 h-7 rounded-full bg-muted px-3 text-[12px] text-foreground"
            onClick={() => setSecretaryOpen(!secretaryOpen)}
          >
            {secretaryOpen ? '收起秘书' : '打开秘书'}
          </button>
        </header>
        <div className="relative flex min-h-0 flex-1">
          <div className="min-w-0 flex-1">{children}</div>
          {secretaryOpen ? (
            <>
              <ResizeHandle
                label="调整秘书宽度"
                value={secretaryWidth}
                min={SECRETARY_MIN}
                max={SECRETARY_MAX}
                sign={-1}
                onChange={setSecretaryWidth}
              />
              <div className="flex h-full shrink-0" style={{ width: secretaryWidth }}>
                <SecretaryPanel session={session} />
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  )
}

function ResizeHandle({
  label,
  value,
  min,
  max,
  sign,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  sign: 1 | -1
  onChange: (width: number) => void
}) {
  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    event.preventDefault()
    const handle = event.currentTarget
    const startX = event.clientX
    const start = value
    if (typeof handle.setPointerCapture === 'function') handle.setPointerCapture(event.pointerId)
    const move = (pointer: PointerEvent) => onChange(start + (pointer.clientX - startX) * sign)
    const end = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', end)
      handle.removeEventListener('pointercancel', end)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', end)
    handle.addEventListener('pointercancel', end)
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 32 : 16
        if (event.key === 'ArrowRight') onChange(value + step * sign)
        if (event.key === 'ArrowLeft') onChange(value - step * sign)
      }}
      className="group relative z-20 w-1.5 shrink-0 cursor-col-resize touch-none"
    >
      <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-black/10 group-hover:w-0.5 group-hover:bg-primary group-focus-visible:bg-primary dark:bg-white/15" />
    </div>
  )
}
