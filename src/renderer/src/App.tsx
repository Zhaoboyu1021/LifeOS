import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'

import {
  ApiError,
  chooseIdentity,
  clearBackground,
  fetchBackgroundBlob,
  fetchProfile,
  fetchSettings,
  fetchToday,
  saveProfile,
  saveSettings,
  saveTheme,
  uploadBackground,
} from '@/lib/api'
import { ErrorBlock, LoadingBlock } from '@/components/StatusBlock'
import { applyTextStyle } from '@/lib/text-style'
import { CalendarPage } from '@/pages/CalendarPage'
import { CompetitionsPage } from '@/pages/CompetitionsPage'
import { DocumentsPage } from '@/pages/DocumentsPage'
import { InformationPage } from '@/pages/InformationPage'
import { PapersPage } from '@/pages/PapersPage'
import { SettingsPage } from '@/pages/SettingsPage'
import { TimerPage } from '@/pages/TimerPage'
import { StudentProfilePage } from '@/pages/StudentProfilePage'
import { TodayPage } from '@/pages/TodayPage'
import { TodosPage } from '@/pages/TodosPage'
import { WelcomePage } from '@/pages/WelcomePage'
import { useTimerTicker } from '@/lib/timer-store'
import { Workbench, type PageId } from '@/shell/Workbench'
import type { AppSettings, IdentityType, LifeOsSession, RecognitionSettings, SidebarModule } from '@/types'

function holdSettingsScroll(): () => void {
  const scroller = document.querySelector<HTMLElement>('[data-settings-scroll]')
  const top = scroller?.scrollTop ?? 0
  const restore = () => {
    document.documentElement.scrollTop = 0
    document.body.scrollTop = 0
    if (scroller) scroller.scrollTop = top
  }
  return () => {
    restore()
    requestAnimationFrame(restore)
    window.setTimeout(restore, 50)
  }
}

async function applyTheme(theme: AppSettings['theme']) {
  const restore = holdSettingsScroll()
  const native = await window.lifeos?.setNativeTheme?.(theme)
  const dark = native
    ? native.dark
    : theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)
  restore()
}

function useSession() {
  return useQuery({
    queryKey: ['session'],
    queryFn: async () => {
      if (!window.lifeos) throw new Error('找不到本机会话接口')
      return window.lifeos.getSession()
    },
    retry: false,
    staleTime: Infinity,
  })
}

export function App() {
  const sessionQuery = useSession()
  if (sessionQuery.isLoading) return <LoadingBlock label="正在连接本地服务" />
  if (sessionQuery.isError || !sessionQuery.data) {
    return <ErrorBlock message={sessionQuery.error instanceof Error ? sessionQuery.error.message : '无法连接本地服务'} />
  }
  return <SignedIn session={sessionQuery.data} />
}

function SignedIn({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const [page, setPage] = useState<PageId>('today')
  useTimerTicker()
  useEffect(() => {
    const openTimer = () => setPage('timer')
    window.addEventListener('lifeos-open-timer', openTimer)
    return () => window.removeEventListener('lifeos-open-timer', openTimer)
  }, [])
  const profileQuery = useQuery({
    queryKey: ['profile'],
    queryFn: () => fetchProfile(session),
  })
  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: () => fetchSettings(session),
  })
  const backgroundImage = useQuery({
    queryKey: ['background-image'],
    enabled: settingsQuery.data?.background === true,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    queryFn: async () => URL.createObjectURL(await fetchBackgroundBlob(session)),
  })

  const themeRef = useRef(settingsQuery.data?.theme)
  themeRef.current = settingsQuery.data?.theme
  const textRef = useRef({ color: settingsQuery.data?.text_color ?? null, opacity: settingsQuery.data?.text_opacity ?? 100 })
  textRef.current = { color: settingsQuery.data?.text_color ?? null, opacity: settingsQuery.data?.text_opacity ?? 100 }

  useEffect(() => {
    if (!settingsQuery.data) return
    void applyTheme(settingsQuery.data.theme).then(() => {
      applyTextStyle(textRef.current.color, textRef.current.opacity)
    })
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => {
      if (themeRef.current !== 'system') return
      const restore = holdSettingsScroll()
      document.documentElement.classList.toggle('dark', media.matches)
      applyTextStyle(textRef.current.color, textRef.current.opacity)
      restore()
    }
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [settingsQuery.data])

  useEffect(() => {
    if (!settingsQuery.data) return
    applyTextStyle(settingsQuery.data.text_color, settingsQuery.data.text_opacity)
  }, [settingsQuery.data])

  useEffect(() => {
    const url = backgroundImage.data
    if (!url) return
    return () => URL.revokeObjectURL(url)
  }, [backgroundImage.data])

  const identityMutation = useMutation({
    mutationFn: (identity: IdentityType | null) => chooseIdentity(session, identity),
    onSuccess: (profile) => queryClient.setQueryData(['profile'], profile),
  })
  const profileMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) => saveProfile(session, body),
    onSuccess: (profile) => queryClient.setQueryData(['profile'], profile),
  })
  const textStyleMutation = useMutation({
    mutationFn: (style: { color: string | null; opacity: number }) =>
      saveSettings(session, { text_color: style.color, text_opacity: style.opacity }),
    onSuccess: (settings) => {
      queryClient.setQueryData(['settings'], settings)
      applyTextStyle(settings.text_color, settings.text_opacity)
    },
  })
  const themeMutation = useMutation({
    mutationFn: (theme: AppSettings['theme']) => saveTheme(session, theme),
    onSuccess: (settings) => {
      queryClient.setQueryData(['settings'], settings)
      applyTheme(settings.theme)
    },
  })
  const closeMutation = useMutation({
    mutationFn: (windowClose: AppSettings['window_close']) => saveSettings(session, { window_close: windowClose }),
    onSuccess: (settings) => queryClient.setQueryData(['settings'], settings),
  })
  const loginMutation = useMutation({
    mutationFn: async (enabled: boolean) => {
      const settings = await saveSettings(session, { open_at_login: enabled })
      const os = window.lifeos?.setOpenAtLogin ? await window.lifeos.setOpenAtLogin(enabled) : null
      return { settings, os }
    },
    onSuccess: ({ settings }) => queryClient.setQueryData(['settings'], settings),
  })
  const calendarSyncMutation = useMutation({
    mutationFn: async (enabled: boolean) => {
      const settings = await saveSettings(session, { system_calendar: enabled })
      if (settings.system_calendar !== enabled) {
        throw new ApiError('这次没有写入系统日历。请退出 LifeOS 后重新打开，再试一次。', 409)
      }
      return settings
    },
    onSuccess: (settings) => queryClient.setQueryData(['settings'], settings),
  })
  const modulesMutation = useMutation({
    mutationFn: (modules: SidebarModule[]) => saveSettings(session, { modules }),
    onSuccess: (settings) => queryClient.setQueryData(['settings'], settings),
  })
  const recognitionMutation = useMutation({
    mutationFn: (recognition: RecognitionSettings) => saveSettings(session, { recognition }),
    onSuccess: (settings) => queryClient.setQueryData(['settings'], settings),
  })
  const uploadBackgroundMutation = useMutation({
    mutationFn: (file: File) => uploadBackground(session, file),
    onSuccess: async (result) => {
      queryClient.setQueryData<AppSettings>(['settings'], (current) =>
        current ? { ...current, background: result.background } : current,
      )
      await queryClient.invalidateQueries({ queryKey: ['background-image'] })
    },
  })
  const clearBackgroundMutation = useMutation({
    mutationFn: () => clearBackground(session),
    onSuccess: (result) => {
      queryClient.setQueryData<AppSettings>(['settings'], (current) =>
        current ? { ...current, background: result.background } : current,
      )
      queryClient.removeQueries({ queryKey: ['background-image'] })
    },
  })

  if (profileQuery.isLoading || settingsQuery.isLoading) return <LoadingBlock label="正在读取本地数据" />
  if (profileQuery.isError) {
    return (
      <ErrorBlock
        message={profileQuery.error instanceof ApiError ? profileQuery.error.message : '读取画像失败'}
        onRetry={() => void profileQuery.refetch()}
      />
    )
  }
  const profile = profileQuery.data
  if (!profile) return <ErrorBlock message="没有读到画像" onRetry={() => void profileQuery.refetch()} />

  const work = profile.identity_type === 'professional'
  const modules = settingsQuery.data?.modules ?? []
  const openModules = new Set<string>(modules)
  const visiblePage: PageId = page !== 'settings' && !openModules.has(page) ? (modules[0] ?? 'settings') : page

  if (!profile.onboarding_completed && !work) {
    if (profile.identity_type === 'student') {
      return (
        <StudentProfilePage
          profile={profile}
          pending={profileMutation.isPending || identityMutation.isPending}
          error={
            profileMutation.error instanceof Error
              ? profileMutation.error.message
              : identityMutation.error instanceof Error
                ? identityMutation.error.message
                : null
          }
          onSubmit={(body) => profileMutation.mutate(body)}
          onBack={() => identityMutation.mutate(null)}
        />
      )
    }
    return (
      <WelcomePage
        pending={identityMutation.isPending}
        error={identityMutation.error instanceof Error ? identityMutation.error.message : null}
        onContinue={(identity) => identityMutation.mutate(identity)}
      />
    )
  }

  return (
    <Workbench
      page={visiblePage}
      onPage={setPage}
      session={session}
      modules={modules}
      backgroundUrl={settingsQuery.data?.background ? (backgroundImage.data ?? null) : null}
    >
      {visiblePage === 'today' ? <TodayGate session={session} /> : null}
      {visiblePage === 'information' ? <InformationPage session={session} /> : null}
      {visiblePage === 'competitions' ? <CompetitionsPage session={session} /> : null}
      {visiblePage === 'papers' ? <PapersPage session={session} /> : null}
      {visiblePage === 'calendar' ? <CalendarPage session={session} /> : null}
      {visiblePage === 'todos' ? <TodosPage session={session} /> : null}
      {visiblePage === 'timer' ? <TimerPage /> : null}
      {visiblePage === 'documents' ? <DocumentsPage session={session} /> : null}
      {visiblePage === 'settings' ? (
        <SettingsPage
          session={session}
          theme={settingsQuery.data?.theme ?? 'system'}
          windowClose={settingsQuery.data?.window_close ?? 'tray'}
          openAtLogin={settingsQuery.data?.open_at_login ?? false}
          loginState={loginMutation.data?.os ?? null}
          systemCalendar={settingsQuery.data?.system_calendar ?? false}
          systemCalendarError={settingsQuery.data?.system_calendar_error ?? null}
          calendarPending={calendarSyncMutation.isPending}
          calendarError={calendarSyncMutation.error instanceof Error ? calendarSyncMutation.error.message : null}
          background={settingsQuery.data?.background ?? false}
          backgroundUrl={settingsQuery.data?.background ? (backgroundImage.data ?? null) : null}
          backgroundPending={uploadBackgroundMutation.isPending || clearBackgroundMutation.isPending}
          textColor={settingsQuery.data?.text_color ?? null}
          textOpacity={settingsQuery.data?.text_opacity ?? 100}
          backgroundError={
            uploadBackgroundMutation.error instanceof Error
              ? uploadBackgroundMutation.error.message
              : clearBackgroundMutation.error instanceof Error
                ? clearBackgroundMutation.error.message
                : backgroundImage.error instanceof Error
                  ? backgroundImage.error.message
                  : null
          }
          modules={modules}
          modulesPending={modulesMutation.isPending}
          onModules={(next) => modulesMutation.mutate(next)}
          recognition={settingsQuery.data?.recognition ?? { mode: 'local', base_url: null, model: null }}
          pending={
            themeMutation.isPending ||
            closeMutation.isPending ||
            loginMutation.isPending ||
            calendarSyncMutation.isPending ||
            recognitionMutation.isPending
          }
          error={
            themeMutation.error instanceof Error
              ? themeMutation.error.message
              : closeMutation.error instanceof Error
                ? closeMutation.error.message
                : loginMutation.error instanceof Error
                  ? loginMutation.error.message
                  : recognitionMutation.error instanceof Error
                    ? recognitionMutation.error.message
                    : null
          }
          onTheme={(theme) => themeMutation.mutate(theme)}
          onWindowClose={(behavior) => closeMutation.mutate(behavior)}
          onOpenAtLogin={(enabled) => loginMutation.mutate(enabled)}
          onSystemCalendar={(enabled) => calendarSyncMutation.mutate(enabled)}
          onTextStyle={(color, opacity) => textStyleMutation.mutate({ color, opacity })}
          onBackgroundFile={(file) => uploadBackgroundMutation.mutate(file)}
          onClearBackground={() => clearBackgroundMutation.mutate()}
          onRecognition={(recognition) => recognitionMutation.mutate(recognition)}
        />
      ) : null}
    </Workbench>
  )
}

function TodayGate({ session }: { session: LifeOsSession }) {
  const todayQuery = useQuery({ queryKey: ['today'], queryFn: () => fetchToday(session) })
  if (todayQuery.isLoading) return <LoadingBlock label="正在查询今天的记录" />
  if (todayQuery.isError || !todayQuery.data) {
    return (
      <ErrorBlock
        message={todayQuery.error instanceof ApiError ? todayQuery.error.message : '今日数据查询失败'}
        onRetry={() => void todayQuery.refetch()}
      />
    )
  }
  return <TodayPage data={todayQuery.data} />
}
