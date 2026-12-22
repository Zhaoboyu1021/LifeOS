import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { TagSuggestions } from '@/components/TagSuggestions'
import {
  ApiError,
  addInterest,
  deleteInterest,
  downloadDataExport,
  fetchInterests,
  fetchModelStatus,
  fetchRankWeights,
  resetRankWeights,
  chooseIdentity,
  fetchProfile,
  importDataExport,
  purgeLocalData,
  saveProfile,
  testModelConnection,
} from '@/lib/api'
import { adaptTextColor, applyTextStyle, themeTextColor } from '@/lib/text-style'
import { cn } from '@/lib/utils'
import type {
  AppSettings,
  IdentityType,
  LifeOsSession,
  LoginItemState,
  Profile,
  RecognitionSettings,
  SidebarModule,
} from '@/types'

const themes: { id: AppSettings['theme']; label: string }[] = [
  { id: 'system', label: '跟随系统' },
  { id: 'light', label: '浅色' },
  { id: 'dark', label: '深色' },
]

const closeBehaviors: { id: AppSettings['window_close']; label: string }[] = [
  { id: 'tray', label: '关闭窗口后留在托盘' },
  { id: 'quit', label: '关闭窗口时退出' },
]

export function SettingsPage({
  session,
  theme,
  windowClose,
  openAtLogin,
  loginState,
  systemCalendar,
  systemCalendarError,
  calendarPending = false,
  calendarError = null,
  background,
  backgroundUrl,
  backgroundPending = false,
  backgroundError = null,
  textColor = null,
  textOpacity = 100,
  onTextStyle = () => undefined,
  modules = ['today', 'information', 'competitions', 'papers', 'calendar', 'todos', 'timer', 'documents'],
  modulesPending = false,
  onModules = () => undefined,
  recognition,
  pending,
  error,
  onTheme,
  onWindowClose,
  onOpenAtLogin,
  onSystemCalendar,
  onBackgroundFile,
  onClearBackground,
  onRecognition,
}: {
  session: LifeOsSession
  theme: AppSettings['theme']
  windowClose: AppSettings['window_close']
  openAtLogin: boolean
  loginState: LoginItemState | null
  systemCalendar: boolean
  systemCalendarError: string | null
  calendarPending?: boolean
  calendarError?: string | null
  background: boolean
  backgroundUrl: string | null
  backgroundPending?: boolean
  backgroundError?: string | null
  textColor?: string | null
  textOpacity?: number
  onTextStyle?: (color: string | null, opacity: number) => void
  modules?: SidebarModule[]
  modulesPending?: boolean
  onModules?: (modules: SidebarModule[]) => void
  recognition: RecognitionSettings
  pending: boolean
  error: string | null
  onTheme: (theme: AppSettings['theme']) => void
  onWindowClose: (behavior: AppSettings['window_close']) => void
  onOpenAtLogin: (enabled: boolean) => void
  onSystemCalendar: (enabled: boolean) => void
  onBackgroundFile: (file: File) => void
  onClearBackground: () => void
  onRecognition: (recognition: RecognitionSettings) => void
}) {
  const [modelForm, setModelForm] = useState(recognition)
  return (
    <div className="h-full overflow-auto px-6 py-6" data-settings-scroll="" style={{ overflowAnchor: 'none' }}>
      <h1 className="text-[28px] leading-9 font-semibold">设置</h1>
      <MineSection session={session} />
      <FeatureChoices modules={modules} pending={modulesPending} onChange={onModules} />
      <section className="mt-3 max-w-xl rounded-2xl bg-card px-4 py-4">
        <h2 className="text-[13px] font-medium text-muted-foreground">外观</h2>
        <div className="mt-3 inline-flex rounded-full bg-muted p-0.5" role="radiogroup" aria-label="主题">
          {themes.map((item) => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={theme === item.id}
              disabled={pending}
              onClick={() => onTheme(item.id)}
              className={cn(
                'inline-flex h-7 cursor-pointer items-center rounded-full px-3 text-[13px]',
                theme === item.id && 'bg-card font-medium shadow-[0_1px_2px_rgba(0,0,0,0.08)]',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
        <TextStyleChooser theme={theme} color={textColor} opacity={textOpacity} onChange={onTextStyle} />
        <BackgroundChooser
          background={background}
          backgroundUrl={backgroundUrl}
          pending={backgroundPending}
          error={backgroundError}
          onFile={onBackgroundFile}
          onClear={onClearBackground}
        />
      </section>
      <section className="mt-3 max-w-xl rounded-2xl bg-card px-4 py-4">
        <h2 className="text-[13px] font-medium text-muted-foreground">关闭窗口</h2>
        <div className="mt-3 flex flex-col gap-2" role="radiogroup" aria-label="关闭窗口">
          {closeBehaviors.map((item) => (
            <label key={item.id} className="inline-flex h-8 items-center gap-2 text-[13px]">
              <input
                type="radio"
                name="window-close"
                value={item.id}
                checked={windowClose === item.id}
                disabled={pending}
                onChange={() => onWindowClose(item.id)}
              />
              {item.label}
            </label>
          ))}
        </div>
        <p className="mt-2 text-[12px] leading-5 text-muted-foreground">留在托盘时，提醒调度会继续运行。从托盘选择退出后，调度会停止。</p>
      </section>
      <section className="mt-3 max-w-xl rounded-2xl bg-card px-4 py-4">
        <h2 className="text-[13px] font-medium text-muted-foreground">开机启动</h2>
        <label className="mt-3 inline-flex h-8 items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={openAtLogin}
            disabled={pending}
            onChange={(event) => onOpenAtLogin(event.target.checked)}
          />
          登录后打开 LifeOS
        </label>
        <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
          这个选项会保存在本机。只有安装后的应用才会向系统登记。当前应用没有 Apple 签名，macOS 可能不会真正在登录时打开它。
          {loginState && !loginState.applied ? ' 这次没有改系统登录项。' : ''}
          {loginState?.applied && openAtLogin && !loginState.openAtLogin ? ' 系统还没有允许登录时打开。' : ''}
        </p>
      </section>
      <section className="mt-3 max-w-xl rounded-2xl bg-card px-4 py-4">
        <h2 className="text-[13px] font-medium text-muted-foreground">系统日历</h2>
        <label className="mt-3 inline-flex h-8 items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={systemCalendar}
            disabled={pending}
            onChange={(event) => onSystemCalendar(event.target.checked)}
          />
          把已确认的日程同步到系统日历
        </label>
        <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
          会在「日历」里单独建一本名为 LifeOS 的日历，只写入已经确认的日程。待确认的不会写进去。关掉之后，这本日历会从系统里删除。第一次打开时，系统会询问是否允许控制「日历」。如果「日历」使用 iCloud，这些日程会跟着系统账户同步。
        </p>
        {calendarPending ? <p className="mt-2 text-[13px] text-muted-foreground">正在写入系统日历…</p> : null}
        {calendarError ?? systemCalendarError ? (
          <p className="mt-2 text-[13px] text-destructive">{calendarError ?? systemCalendarError}</p>
        ) : null}
      </section>
      <section className="mt-3 max-w-xl rounded-2xl bg-card px-4 py-4">
        <h2 className="text-[13px] font-medium text-muted-foreground">模型</h2>
        <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
          默认使用本机文本提取和 OCR。秘书和识别里的多模态识别使用同一套地址、模型和密钥。上传时勾选，才会把已经提取出的文字发给这个模型。密钥由系统加密保存在本机，不写入数据库。
        </p>
        <div className="mt-3 flex gap-2" role="radiogroup" aria-label="识别方式">
          <label className="inline-flex h-8 items-center gap-2 text-[13px]">
            <input
              type="radio"
              name="recognition-mode"
              checked={modelForm.mode === 'local'}
              onChange={() => setModelForm({ ...modelForm, mode: 'local' })}
            />
            本地
          </label>
          <label className="inline-flex h-8 items-center gap-2 text-[13px]">
            <input
              type="radio"
              name="recognition-mode"
              checked={modelForm.mode === 'multimodal'}
              onChange={() => setModelForm({ ...modelForm, mode: 'multimodal' })}
            />
            多模态
          </label>
        </div>
        <label className="mt-3 block text-[13px]">
          模型地址
          <input
            value={modelForm.base_url ?? ''}
            onChange={(event) => setModelForm({ ...modelForm, base_url: event.target.value || null })}
            placeholder="https://example.com/v1"
            className="mt-1 h-8 w-full rounded-[8px] border-0 bg-muted px-2"
          />
        </label>
        <label className="mt-3 block text-[13px]">
          模型名称
          <input
            value={modelForm.model ?? ''}
            onChange={(event) => setModelForm({ ...modelForm, model: event.target.value || null })}
            className="mt-1 h-8 w-full rounded-[8px] border-0 bg-muted px-2"
          />
        </label>
        <button
          type="button"
          disabled={pending}
          onClick={() => onRecognition(modelForm)}
          className="mt-3 h-8 rounded-full bg-primary px-4 text-[13px] text-primary-foreground disabled:opacity-40"
        >
          保存模型设置
        </button>
        <ModelKey session={session} />
        {error ? <p className="mt-3 text-[13px] text-destructive">{error}</p> : null}
      </section>
      <LocalData session={session} />
      <section className="mt-3 max-w-xl rounded-2xl bg-card px-4 py-4">
        <h2 className="text-[13px] font-medium text-muted-foreground">关于</h2>
        <p className="mt-2 text-[13px] leading-6 text-muted-foreground">
          LifeOS 1.6.1。本地优先的个人秘书。日历、待办和提醒都保存在这台电脑的 SQLite 里。
        </p>
        <DataDirectory />
      </section>
    </div>
  )
}

const stages = ['本科', '硕士', '博士', '其他']

const moduleChoices: { id: SidebarModule; label: string }[] = [
  { id: 'today', label: '今日' },
  { id: 'information', label: '资讯' },
  { id: 'competitions', label: '竞赛' },
  { id: 'papers', label: '科研' },
  { id: 'calendar', label: '日历' },
  { id: 'todos', label: '待办' },
  { id: 'timer', label: '计时' },
  { id: 'documents', label: '识别' },
]

function FeatureChoices({
  modules,
  pending,
  onChange,
}: {
  modules: SidebarModule[]
  pending: boolean
  onChange: (modules: SidebarModule[]) => void
}) {
  return (
    <section className="mt-3 max-w-xl rounded-2xl bg-card px-4 py-4">
      <h2 className="text-[13px] font-medium text-muted-foreground">功能选择</h2>
      <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
        勾选的板块会出现在侧栏。学生、老师和工作都可以按自己的需要打开竞赛或科研。设置始终保留。
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        {moduleChoices.map((item) => (
          <label key={item.id} className="inline-flex h-8 items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              checked={modules.includes(item.id)}
              disabled={pending}
              onChange={(event) => {
                const enabled = new Set(modules)
                if (event.target.checked) enabled.add(item.id)
                else enabled.delete(item.id)
                onChange(moduleChoices.map((choice) => choice.id).filter((id) => enabled.has(id)))
              }}
            />
            {item.label}
          </label>
        ))}
      </div>
    </section>
  )
}

function isProfile(value: Profile | undefined): value is Profile {
  return Boolean(value && Array.isArray(value.interests))
}

function MineSection({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const profileQuery = useQuery({ queryKey: ['profile'], queryFn: () => fetchProfile(session) })
  const profile = isProfile(profileQuery.data) ? profileQuery.data : undefined
  const [identity, setIdentity] = useState<IdentityType>('student')
  const [nickname, setNickname] = useState('')
  const [school, setSchool] = useState('')
  const [major, setMajor] = useState('')
  const [gradeLevel, setGradeLevel] = useState('')
  const [educationStage, setEducationStage] = useState('')
  const [internship, setInternship] = useState('')
  const [furtherStudy, setFurtherStudy] = useState('')
  const [ready, setReady] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)

  useEffect(() => {
    if (!profile || ready) return
    setIdentity(profile.identity_type === 'professional' ? 'professional' : 'student')
    setNickname(profile.nickname ?? '')
    setSchool(profile.school ?? '')
    setMajor(profile.major ?? '')
    setGradeLevel(profile.grade_level ?? '')
    setEducationStage(profile.education_stage ?? '')
    setInternship(profile.internship_direction ?? '')
    setFurtherStudy(profile.further_study_goal ?? '')
    setReady(true)
  }, [profile, ready])

  const save = useMutation({
    mutationFn: async () => {
      if (!profile) throw new Error('画像还没有读到')
      const saved = await saveProfile(session, {
        nickname,
        school,
        major,
        grade_level: gradeLevel,
        education_stage: educationStage,
        internship_direction: internship,
        further_study_goal: furtherStudy,
        push_preferences: profile.push_preferences ?? {},
        reminder_preferences: profile.reminder_preferences ?? {},
        interests: profile.interests.map((item) => ({ kind: item.kind, value: item.value, origin: item.origin })),
        complete: false,
      })
      if (identity === profile.identity_type) return saved
      return chooseIdentity(session, identity)
    },
    onSuccess: (next) => {
      queryClient.setQueryData(['profile'], next)
      void queryClient.invalidateQueries({ queryKey: ['today'] })
      const greeting = nickname.trim() ? `首页会显示「你好，${nickname.trim()}」。` : '首页会显示「你好」。'
      const switched =
        identity !== profile?.identity_type ? (identity === 'professional' ? '身份已换成工作。' : '身份已换成学生。') : ''
      if (switched) void queryClient.invalidateQueries({ queryKey: ['settings'] })
      setMessage(`已保存。${greeting}${switched}`)
      setSaveError(null)
    },
    onError: (reason: unknown) => {
      setMessage(null)
      setSaveError(reason instanceof ApiError ? reason.message : '没有保存')
    },
  })

  return (
    <section className="mt-6 max-w-xl rounded-2xl bg-card px-4 py-4">
      <h2 className="text-[13px] font-medium text-muted-foreground">我的</h2>
      <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
        {identity === 'professional'
          ? '工作身份填写昵称和单位/公司。年级、专业、学历、实习方向和升学目标不在这里填写；以前保存过的内容还在，换回学生可以再看到。'
          : '昵称会用在首页的问候。身份可以在学生和工作之间更换。学校、专业和兴趣与原来的画像是同一份，保存在这台电脑上。'}
      </p>
      {profileQuery.isLoading ? <p className="mt-3 text-[13px] text-muted-foreground">正在读取画像。</p> : null}
      {!profileQuery.isLoading && !profile ? <p className="mt-3 text-[13px] text-destructive">画像读取失败。</p> : null}
      {profile && ready ? (
        <form
          className="mt-3 grid gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (!save.isPending) save.mutate()
          }}
        >
          <label className="block text-[13px]">
            身份
            <select
              aria-label="身份"
              value={identity}
              onChange={(event) => setIdentity(event.target.value === 'professional' ? 'professional' : 'student')}
              className="mt-1 h-8 w-full rounded-[8px] border-0 bg-muted px-2"
            >
              <option value="student">学生</option>
              <option value="professional">工作</option>
            </select>
          </label>
          <label className="block text-[13px]">
            昵称
            <input
              aria-label="昵称"
              value={nickname}
              onChange={(event) => setNickname(event.target.value)}
              className="mt-1 h-8 w-full rounded-[8px] border-0 bg-muted px-2"
            />
          </label>
          <label className="block text-[13px]">
            {identity === 'professional' ? '单位/公司' : '学校'}
            <input
              aria-label={identity === 'professional' ? '单位/公司' : '学校'}
              value={school}
              onChange={(event) => setSchool(event.target.value)}
              className="mt-1 h-8 w-full rounded-[8px] border-0 bg-muted px-2"
            />
          </label>
          {identity === 'student' ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-[13px]">
                  专业
                  <input
                    aria-label="专业"
                    value={major}
                    onChange={(event) => setMajor(event.target.value)}
                    className="mt-1 h-8 w-full rounded-[8px] border-0 bg-muted px-2"
                  />
                </label>
                <label className="block text-[13px]">
                  年级
                  <input
                    aria-label="年级"
                    value={gradeLevel}
                    onChange={(event) => setGradeLevel(event.target.value)}
                    className="mt-1 h-8 w-full rounded-[8px] border-0 bg-muted px-2"
                  />
                </label>
                <label className="block text-[13px]">
                  学历阶段
                  <select
                    aria-label="学历阶段"
                    value={educationStage}
                    onChange={(event) => setEducationStage(event.target.value)}
                    className="mt-1 h-8 w-full rounded-[8px] border-0 bg-muted px-2"
                  >
                    <option value="">暂不填写</option>
                    {stages.map((stage) => (
                      <option key={stage}>{stage}</option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block text-[13px]">
                实习与就业方向
                <input
                  aria-label="实习与就业方向"
                  value={internship}
                  onChange={(event) => setInternship(event.target.value)}
                  className="mt-1 h-8 w-full rounded-[8px] border-0 bg-muted px-2"
                />
              </label>
              <label className="block text-[13px]">
                升学目标
                <input
                  aria-label="升学目标"
                  value={furtherStudy}
                  onChange={(event) => setFurtherStudy(event.target.value)}
                  className="mt-1 h-8 w-full rounded-[8px] border-0 bg-muted px-2"
                />
              </label>
            </>
          ) : null}
          <button
            type="submit"
            disabled={save.isPending}
            className="h-8 w-fit rounded-full bg-primary px-4 text-[13px] text-primary-foreground disabled:opacity-40"
          >
            {save.isPending ? '正在保存' : '保存'}
          </button>
          {message ? <p className="text-[13px] text-muted-foreground">{message}</p> : null}
          {saveError ? <p className="text-[13px] text-destructive">{saveError}</p> : null}
        </form>
      ) : null}
      <ProfileTags session={session} />
      <RankWeights session={session} />
    </section>
  )
}

function ProfileTags({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const interests = useQuery({ queryKey: ['interests'], queryFn: () => fetchInterests(session) })
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const tags = interests.data?.items ?? []
  const add = useMutation({
    mutationFn: (value: string) => addInterest(session, value),
    onSuccess: (interest) => {
      setDraft('')
      setMessage(`已加入「${interest.value}」`)
      void queryClient.invalidateQueries({ queryKey: ['interests'] })
      void queryClient.invalidateQueries({ queryKey: ['information'] })
      void queryClient.invalidateQueries({ queryKey: ['today'] })
    },
    onError: (reason: unknown) => setMessage(reason instanceof ApiError ? reason.message : '标签没有加入'),
  })
  const remove = useMutation({
    mutationFn: (interestId: string) => deleteInterest(session, interestId),
    onSuccess: () => {
      setMessage(null)
      void queryClient.invalidateQueries({ queryKey: ['interests'] })
      void queryClient.invalidateQueries({ queryKey: ['information'] })
      void queryClient.invalidateQueries({ queryKey: ['today'] })
    },
    onError: (reason: unknown) => setMessage(reason instanceof ApiError ? reason.message : '标签没有取消'),
  })

  function submit(value: string) {
    const trimmed = value.trim()
    if (!trimmed || add.isPending) return
    add.mutate(trimmed)
  }

  return (
    <div className="mt-4 border-t border-border pt-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[13px] font-medium text-muted-foreground">兴趣标签</h3>
        <button
          type="button"
          aria-label="添加标签"
          onClick={() => setOpen((current) => !current)}
          className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-muted"
        >
          <Search size={15} />
        </button>
      </div>
      <p className="mt-2 text-[12px] leading-5 text-muted-foreground">这些标签来自你保存的兴趣和搜索。资讯会按它们优先显示相关内容。</p>
      {interests.isLoading ? <p className="mt-3 text-[13px] text-muted-foreground">正在读取标签。</p> : null}
      {interests.isError ? <p className="mt-3 text-[13px] text-destructive">标签读取失败。</p> : null}
      {!interests.isLoading && tags.length === 0 ? <p className="mt-3 text-[13px] text-muted-foreground">还没有标签。</p> : null}
      {tags.length > 0 ? (
        <ul className="mt-4 flex flex-wrap gap-x-3 gap-y-4">
          {tags.map((tag) => (
            <li key={tag.id ?? tag.value} className="relative">
              <span className="inline-flex h-8 items-center rounded-full bg-muted px-3 text-[13px]">{tag.value}</span>
              {tag.id ? (
                <button
                  type="button"
                  aria-label={`取消${tag.value}`}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(tag.id!)}
                  className="absolute left-0 top-0 flex h-4 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card text-[11px] leading-none"
                >
                  ×
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {open ? (
        <form
          className="mt-3"
          onSubmit={(event) => {
            event.preventDefault()
            submit(draft)
          }}
        >
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            aria-label="搜索标签"
            placeholder="搜索或输入标签"
            className="h-8 w-full rounded-full bg-muted px-3 text-[13px]"
          />
          <TagSuggestions query={draft} onPick={submit} />
        </form>
      ) : null}
      {message ? <p className="mt-3 text-[13px]">{message}</p> : null}
    </div>
  )
}

function RankWeights({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const weights = useQuery({ queryKey: ['rank-weights'], queryFn: () => fetchRankWeights(session) })
  const reset = useMutation({
    mutationFn: () => resetRankWeights(session),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['rank-weights'] })
      void queryClient.invalidateQueries({ queryKey: ['information'] })
      void queryClient.invalidateQueries({ queryKey: ['today'] })
    },
  })
  const rows = weights.data
    ? [
        ['相关性', weights.data.alpha],
        ['紧迫程度', weights.data.beta],
        ['来源可信度', weights.data.gamma],
        ['历史反馈', weights.data.delta],
      ]
    : []
  return (
    <div className="mt-4 border-t border-border pt-4">
      <h3 className="text-[13px] font-medium text-muted-foreground">排序权重</h3>
      <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
        综合评分由相关性、紧迫程度、来源可信度和历史反馈加权得到。反馈会在小范围内调整这些权重。
      </p>
      {weights.isLoading ? <p className="mt-3 text-[13px] text-muted-foreground">正在读取排序权重。</p> : null}
      {weights.isError ? <p className="mt-3 text-[13px] text-destructive">排序权重读取失败。</p> : null}
      {rows.length > 0 ? (
        <ul className="mt-3 space-y-1 text-[13px]">
          {rows.map(([label, value]) => (
            <li key={label}>
              {label} {Math.round(Number(value) * 100)}%
            </li>
          ))}
        </ul>
      ) : null}
      <button
        type="button"
        disabled={reset.isPending}
        onClick={() => reset.mutate()}
        className="mt-3 h-8 rounded-full bg-muted px-4 text-[13px] disabled:opacity-40"
      >
        恢复默认排序权重
      </button>
      {reset.isError ? <p className="mt-2 text-[13px] text-destructive">默认权重没有恢复。</p> : null}
    </div>
  )
}

function LocalData({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const fileInput = useRef<HTMLInputElement>(null)
  const [backup, setBackup] = useState<File | null>(null)
  const [confirmPurge, setConfirmPurge] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const refresh = () => {
    void queryClient.invalidateQueries()
  }
  const exportData = useMutation({
    mutationFn: () => downloadDataExport(session),
    onSuccess: () => {
      setError(null)
      setMessage('备份已开始下载。里面是数据库和上传的文件，没有密钥。')
    },
    onError: (reason: unknown) => setError(reason instanceof ApiError ? reason.message : '没有导出'),
  })
  const importData = useMutation({
    mutationFn: (file: File) => importDataExport(session, file),
    onSuccess: () => {
      setBackup(null)
      setError(null)
      setMessage('已用这份备份替换本机数据。密钥没有变。')
      refresh()
    },
    onError: (reason: unknown) => setError(reason instanceof ApiError ? reason.message : '没有导入'),
  })
  const purge = useMutation({
    mutationFn: () => purgeLocalData(session),
    onSuccess: () => {
      setConfirmPurge(false)
      setError(null)
      setMessage('本机数据已清除。主题和模型地址还在，密钥没有被删。登录窗口里的登录和保存的学校账号也已清除。')
      void window.lifeos?.clearSignedInSession?.()
      void window.lifeos?.clearSchoolLogin?.()
      refresh()
    },
    onError: (reason: unknown) => setError(reason instanceof ApiError ? reason.message : '没有清除'),
  })

  return (
    <section className="mt-3 max-w-xl rounded-2xl bg-card px-4 py-4">
      <h2 className="text-[13px] font-medium text-muted-foreground">数据</h2>
      <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
        导出一个压缩包，换到另一台安装了同一版本 LifeOS 的电脑后可以导入。密钥不在备份里，清除时也不会删掉。登录窗口里的登录和保存的学校账号不在备份里，清除本地数据时会一起删掉。
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={exportData.isPending}
          onClick={() => exportData.mutate()}
          className="h-8 rounded-full bg-primary px-3 text-[13px] text-primary-foreground disabled:opacity-40"
        >
          {exportData.isPending ? '正在导出' : '导出备份'}
        </button>
        <button
          type="button"
          disabled={importData.isPending}
          onClick={() => fileInput.current?.click()}
          className="h-8 rounded-full bg-muted px-3 text-[13px] disabled:opacity-40"
        >
          选择备份
        </button>
        <button
          type="button"
          disabled={purge.isPending}
          onClick={() => {
            setConfirmPurge(true)
            setBackup(null)
          }}
          className="h-8 rounded-full bg-muted px-3 text-[13px] text-destructive disabled:opacity-40"
        >
          清除本地数据
        </button>
      </div>
      <input
        ref={fileInput}
        type="file"
        accept=".zip,application/zip"
        aria-label="选择备份"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0] ?? null
          event.target.value = ''
          if (file) {
            setBackup(file)
            setConfirmPurge(false)
          }
        }}
      />
      {backup ? (
        <div className="mt-3 rounded-2xl bg-muted px-3 py-3 text-[13px] leading-5" role="dialog" aria-label="导入备份">
          <p>要用「{backup.name}」替换这台电脑上的画像、日历、待办、文件、资讯和主题吗？现在的这些内容会被换掉。密钥不会变。</p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={importData.isPending}
              onClick={() => importData.mutate(backup)}
              className="h-8 rounded-full bg-primary px-3 text-[13px] text-primary-foreground disabled:opacity-40"
            >
              {importData.isPending ? '正在导入' : '替换为本机数据'}
            </button>
            <button type="button" onClick={() => setBackup(null)} className="h-8 rounded-full bg-card px-3 text-[13px]">
              取消
            </button>
          </div>
        </div>
      ) : null}
      {confirmPurge ? (
        <div className="mt-3 rounded-2xl bg-muted px-3 py-3 text-[13px] leading-5" role="dialog" aria-label="清除本地数据">
          <p>会删掉这台电脑上的画像、日历、待办、上传的文件、自定义背景、资讯和对话。主题和模型地址会留下。密钥不会被删。删掉之后不能恢复。</p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={purge.isPending}
              onClick={() => purge.mutate()}
              className="h-8 rounded-full bg-primary px-3 text-[13px] text-primary-foreground disabled:opacity-40"
            >
              {purge.isPending ? '正在清除' : '确认清除'}
            </button>
            <button type="button" onClick={() => setConfirmPurge(false)} className="h-8 rounded-full bg-card px-3 text-[13px]">
              取消
            </button>
          </div>
        </div>
      ) : null}
      {message ? <p className="mt-3 text-[13px]">{message}</p> : null}
      {error ? <p className="mt-3 text-[13px] text-destructive">{error}</p> : null}
    </section>
  )
}

function DataDirectory() {
  const directory = useQuery({
    queryKey: ['data-dir'],
    queryFn: async () => {
      if (!window.lifeos?.getDataDir) return null
      return window.lifeos.getDataDir()
    },
  })
  if (!directory.data) return null
  return <p className="mt-2 text-[12px] leading-5 text-muted-foreground">数据目录：{directory.data}</p>
}

function ModelKey({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const statusQuery = useQuery({ queryKey: ['model-status'], queryFn: () => fetchModelStatus(session) })
  const [apiKey, setApiKey] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: async () => {
      if (!window.lifeos?.saveModelKey) throw new Error('只有桌面应用可以加密保存密钥')
      await window.lifeos.saveModelKey(apiKey)
    },
    onSuccess: () => {
      setApiKey('')
      setMessage('密钥已加密保存在本机')
      void queryClient.invalidateQueries({ queryKey: ['model-status'] })
    },
    onError: (reason: unknown) => setMessage(reason instanceof Error ? reason.message : '密钥没有保存'),
  })
  const clear = useMutation({
    mutationFn: async () => {
      if (!window.lifeos?.clearModelKey) throw new Error('只有桌面应用可以清除密钥')
      await window.lifeos.clearModelKey()
    },
    onSuccess: () => {
      setMessage('本机密钥已清除')
      void queryClient.invalidateQueries({ queryKey: ['model-status'] })
    },
    onError: (reason: unknown) => setMessage(reason instanceof Error ? reason.message : '密钥没有清除'),
  })
  const test = useMutation({
    mutationFn: () => testModelConnection(session),
    onSuccess: (result) => setMessage(result.message),
    onError: (reason: unknown) => setMessage(reason instanceof ApiError ? reason.message : '模型没有连上'),
  })
  return (
    <div className="mt-4 border-t border-border pt-3">
      <p className="text-[12px] leading-5 text-muted-foreground">
        {statusQuery.isLoading
          ? '正在读取密钥状态。'
          : statusQuery.data?.key_saved
            ? '本机已经保存密钥。'
            : '还没有保存密钥。'}
        密钥不会写入数据库。
      </p>
      <label className="mt-3 block text-[13px]">
        模型密钥
        <input
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
          className="mt-1 h-8 w-full rounded-[8px] border-0 bg-muted px-2"
        />
      </label>
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={!apiKey.trim() || save.isPending} onClick={() => save.mutate()} className="h-8 rounded-full bg-primary px-3 text-[13px] text-primary-foreground disabled:opacity-40">
          加密保存
        </button>
        <button type="button" disabled={clear.isPending} onClick={() => clear.mutate()} className="h-8 rounded-full bg-muted px-3 text-[13px]">
          清除密钥
        </button>
        <button type="button" disabled={test.isPending} onClick={() => test.mutate()} className="h-8 rounded-full bg-muted px-3 text-[13px]">
          测试连接
        </button>
      </div>
      {message ? <p className="mt-3 text-[13px]">{message}</p> : null}
    </div>
  )
}

function themeIsDark(theme: AppSettings['theme']): boolean {
  return theme === 'dark' || (theme === 'system' && document.documentElement.classList.contains('dark'))
}

function TextStyleChooser({
  theme,
  color,
  opacity,
  onChange,
}: {
  theme: AppSettings['theme']
  color: string | null
  opacity: number
  onChange: (color: string | null, opacity: number) => void
}) {
  const dark = themeIsDark(theme)
  const fallback = themeTextColor(dark)
  const shown = color ? adaptTextColor(color, dark) : fallback
  const [draftColor, setDraftColor] = useState(shown)
  const [draftOpacity, setDraftOpacity] = useState(opacity)
  useEffect(() => setDraftColor(color ? adaptTextColor(color, dark) : fallback), [color, dark, fallback])
  useEffect(() => setDraftOpacity(opacity), [opacity])
  useEffect(() => {
    applyTextStyle(color, opacity, dark)
  }, [color, dark, opacity])
  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-4">
        <label className="inline-flex items-center gap-2 text-[13px]">
          字体颜色
          <input
            type="color"
            aria-label="字体颜色"
            value={draftColor}
            onChange={(event) => {
              const next = event.target.value
              setDraftColor(next)
              applyTextStyle(next, draftOpacity, dark)
              onChange(next, draftOpacity)
            }}
            className="h-8 w-10 cursor-pointer rounded-full border-0 bg-transparent p-0"
          />
        </label>
        <label className="inline-flex min-w-56 flex-1 items-center gap-2 text-[13px]">
          不透明度
          <input
            type="range"
            min={20}
            max={100}
            aria-label="字体不透明度"
            value={draftOpacity}
            onChange={(event) => {
              const next = Number(event.target.value)
              setDraftOpacity(next)
              applyTextStyle(color, next, dark)
            }}
            onPointerUp={(event) => onChange(color, Number(event.currentTarget.value))}
            onKeyUp={(event) => onChange(color, Number(event.currentTarget.value))}
            className="min-w-0 flex-1"
          />
          <span className="w-10 tabular-nums">{draftOpacity}%</span>
        </label>
        <button
          type="button"
          onClick={() => {
            applyTextStyle(null, 100, dark)
            onChange(null, 100)
          }}
          className="h-8 rounded-full bg-muted px-3 text-[13px]"
        >
          恢复主题颜色
        </button>
      </div>
      <p className="mt-2 text-[12px] leading-5 text-muted-foreground">没有单独选颜色时，深色模式用浅色字，浅色模式用深色字。自己选的颜色会保留色相，深色模式调亮，浅色模式调暗。</p>
    </div>
  )
}

const backgroundTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

function BackgroundChooser({
  background,
  backgroundUrl,
  pending,
  error,
  onFile,
  onClear,
}: {
  background: boolean
  backgroundUrl: string | null
  pending: boolean
  error: string | null
  onFile: (file: File) => void
  onClear: () => void
}) {
  const [localError, setLocalError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const shown = localError ?? error
  const nativePicker = typeof window.lifeos?.pickBackground === 'function'

  function acceptFile(file: File) {
    if (file.size === 0) {
      setLocalError('图片是空的')
      return
    }
    if (file.size > 30 * 1024 * 1024) {
      setLocalError('图片超过 30 MB')
      return
    }
    if (file.type && !backgroundTypes.has(file.type)) {
      setLocalError('只接受 PNG、JPG、WEBP 和 GIF')
      return
    }
    setLocalError(null)
    onFile(file)
  }

  async function chooseFile() {
    if (!window.lifeos?.pickBackground) {
      inputRef.current?.click()
      return
    }
    const picked = await window.lifeos.pickBackground()
    if (!picked) return
    if ('error' in picked) {
      setLocalError(picked.error)
      return
    }
    const bytes = new Uint8Array(picked.bytes.byteLength)
    bytes.set(picked.bytes)
    acceptFile(new File([bytes], picked.name, { type: picked.type }))
  }

  return (
    <div className="mt-4 border-t border-border pt-3">
      <h3 className="text-[13px] font-medium">背景</h3>
      <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
        上传一张 PNG、JPG、WEBP 或 GIF，铺在窗口后面。超过 2 MB 会自动缩小到适合窗口的大小，超过 30 MB 的不收。卡片仍用原来的底色。图片只留在这台电脑，会跟着备份走，清除本地数据时会删掉，不会发给模型。
      </p>
      {backgroundUrl ? (
        <img src={backgroundUrl} alt="当前背景" className="mt-3 h-24 w-full rounded-xl object-cover" />
      ) : background && !shown ? (
        <p className="mt-3 text-[13px] text-muted-foreground">正在读取背景</p>
      ) : (
        <p className="mt-3 text-[13px] text-muted-foreground">还没有自定义背景。</p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={() => void chooseFile()}
          className="inline-flex h-8 cursor-pointer items-center rounded-full bg-primary px-3 text-[13px] text-primary-foreground disabled:opacity-40"
        >
          {pending ? '正在保存背景' : '上传图片'}
        </button>
        {nativePicker ? null : (
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            aria-label="上传背景图片"
            className="sr-only"
            disabled={pending}
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (!file) return
              acceptFile(file)
            }}
          />
        )}
        {background ? (
          <button type="button" disabled={pending} onClick={onClear} className="h-8 rounded-full bg-muted px-3 text-[13px] disabled:opacity-40">
            恢复默认
          </button>
        ) : null}
      </div>
      {shown ? (
        <p role="alert" className="mt-3 text-[13px] text-destructive">
          {shown}
        </p>
      ) : null}
    </div>
  )
}
