import FullCalendar from '@fullcalendar/react'
import interactionPlugin from '@fullcalendar/react/interaction'
import dayGridPlugin from '@fullcalendar/react/daygrid'
import timeGridPlugin from '@fullcalendar/react/timegrid'
import classicThemePlugin from '@fullcalendar/react/themes/classic'
import zhCn from '@fullcalendar/react/locales/zh-cn'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import '@fullcalendar/react/skeleton.css'
import '@fullcalendar/react/themes/classic/theme.css'
import '@fullcalendar/react/themes/classic/palette.css'

import { ErrorBlock, LoadingBlock } from '@/components/StatusBlock'
import { Button } from '@/components/ui/button'
import {
  ApiError,
  confirmEvent,
  deleteEvent,
  fetchEvent,
  fetchOccurrences,
  saveEvent,
  type EventDraft,
} from '@/lib/api'
import type { CalendarEventRecord, EventType, LifeOsSession, ScheduleConflict } from '@/types'

const eventTypes: { id: EventType; label: string }[] = [
  { id: 'course', label: '课程' },
  { id: 'exam', label: '考试' },
  { id: 'assignment', label: '作业' },
  { id: 'competition', label: '竞赛' },
  { id: 'research', label: '科研' },
  { id: 'internship', label: '实习' },
  { id: 'personal', label: '个人' },
]

const colors = ['#007aff', '#ff3b30', '#ff9500', '#af52de', '#34c759', '#5ac8fa', '#8e8e93']
const reminders = [
  { value: '', label: '不提醒' },
  { value: '0', label: '开始时' },
  { value: '5', label: '提前 5 分钟' },
  { value: '15', label: '提前 15 分钟' },
  { value: '30', label: '提前 30 分钟' },
  { value: '60', label: '提前 1 小时' },
  { value: '120', label: '提前 2 小时' },
  { value: '1440', label: '提前 1 天' },
]

function pad(value: number) {
  return String(value).padStart(2, '0')
}

function toLocalInput(iso: string | null) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function toDateInput(iso: string | null) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function emptyDraft(start: Date): EventDraft {
  const end = new Date(start.getTime() + 60 * 60 * 1000)
  return {
    title: '',
    event_type: 'personal',
    start_at: start.toISOString(),
    end_at: end.toISOString(),
    all_day: false,
    location: null,
    color: '#007aff',
    recurrence_rule: null,
    reminder_minutes: 15,
    notes: null,
  }
}

function draftFromRecord(record: CalendarEventRecord): EventDraft {
  return {
    title: record.title,
    event_type: record.event_type,
    start_at: record.start_at,
    end_at: record.end_at,
    all_day: record.all_day,
    location: record.location,
    color: record.color,
    recurrence_rule: record.recurrence_rule,
    reminder_minutes: record.reminder_minutes,
    notes: record.notes,
    status: record.status,
  }
}

export function CalendarPage({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const [range, setRange] = useState<{ start: string; end: string } | null>(null)
  const [keyword, setKeyword] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState<EventDraft | null>(null)
  const [conflicts, setConflicts] = useState<ScheduleConflict[]>([])
  const [formError, setFormError] = useState<string | null>(null)
  const [syncError, setSyncError] = useState<string | null>(null)

  const eventsQuery = useQuery({
    queryKey: ['events', range?.start, range?.end, keyword],
    enabled: range !== null,
    queryFn: () => fetchOccurrences(session, { start: range?.start, end: range?.end, q: keyword || undefined, status: 'confirmed' }),
  })
  const pendingQuery = useQuery({
    queryKey: ['events', 'pending'],
    queryFn: () => fetchOccurrences(session, { status: 'pending' }),
  })
  const detailQuery = useQuery({
    queryKey: ['event', editingId],
    enabled: editingId !== null,
    queryFn: () => fetchEvent(session, editingId ?? ''),
  })

  useEffect(() => {
    if (!detailQuery.data || detailQuery.data.id !== editingId) return
    setDraft(draftFromRecord(detailQuery.data))
  }, [detailQuery.data, editingId])

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ['events'] })
    void queryClient.invalidateQueries({ queryKey: ['today'] })
    void queryClient.invalidateQueries({ queryKey: ['event'] })
  }

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!draft) throw new Error('没有可保存的日程')
      return saveEvent(session, draft, editingId ?? undefined)
    },
    onSuccess: (result) => {
      setConflicts(result.conflicts)
      setSyncError(result.sync_error)
      setFormError(null)
      setEditingId(null)
      setDraft(null)
      refresh()
    },
    onError: (error) => setFormError(error instanceof ApiError ? error.message : '保存失败'),
  })
  const deleteMutation = useMutation({
    mutationFn: () => deleteEvent(session, editingId ?? ''),
    onSuccess: (result) => {
      setSyncError(result.sync_error)
      setEditingId(null)
      setDraft(null)
      setConflicts([])
      refresh()
    },
    onError: (error) => setFormError(error instanceof ApiError ? error.message : '删除失败'),
  })
  const confirmMutation = useMutation({
    mutationFn: (eventId: string) => confirmEvent(session, eventId),
    onSuccess: (result) => {
      setConflicts(result.conflicts)
      setSyncError(result.sync_error)
      refresh()
    },
  })

  function closeEditor() {
    setEditingId(null)
    setDraft(null)
    setFormError(null)
  }

  function openCreate(start: Date) {
    setEditingId(null)
    setDraft(emptyDraft(start))
    setConflicts([])
    setFormError(null)
  }

  function updateTime(field: 'start_at' | 'end_at', value: string) {
    setDraft((current) => {
      if (!current) return current
      if (!value) return { ...current, [field]: field === 'end_at' ? null : current.start_at }
      if (current.all_day) {
        const instant = new Date(`${value}T00:00:00`)
        return { ...current, [field]: instant.toISOString() }
      }
      return { ...current, [field]: new Date(value).toISOString() }
    })
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 px-5 py-3">
        <input
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder="搜索日程"
          aria-label="搜索日程"
          className="h-8 w-56 rounded-full border-0 bg-card px-3 text-[13px]"
        />
        <Button onClick={() => openCreate(new Date())}>新建日程</Button>
        {eventsQuery.isFetching ? <span className="text-[12px] text-muted-foreground">正在读取</span> : null}
      </div>
      {syncError ? <p className="px-5 pb-1 text-[13px] text-destructive">{syncError}</p> : null}
      {eventsQuery.isError ? (
        <ErrorBlock
          message={eventsQuery.error instanceof ApiError ? eventsQuery.error.message : '日程读取失败'}
          onRetry={() => void eventsQuery.refetch()}
        />
      ) : null}
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col gap-3 overflow-auto p-4">
          {pendingQuery.data && pendingQuery.data.items.length > 0 ? (
            <section className="rounded-2xl bg-card px-4 py-3">
              <h2 className="text-[13px] font-medium">待确认</h2>
              <ul className="mt-2 space-y-2">
                {pendingQuery.data.items.map((item) => (
                  <li key={item.event_id} className="flex items-center justify-between gap-3 text-[13px]">
                    <span>
                      {item.title}
                      <span className="ml-2 text-muted-foreground">{new Date(item.start_at).toLocaleString('zh-CN')}</span>
                    </span>
                    <Button variant="outline" disabled={confirmMutation.isPending} onClick={() => confirmMutation.mutate(item.event_id)}>
                      确认
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {conflicts.length > 0 ? (
            <p className="rounded-md border border-border bg-card px-3 py-2 text-[13px] text-destructive">
              已保存，但和这些已确认日程重叠：{conflicts.map((item) => item.title).join('、')}
            </p>
          ) : null}
          {eventsQuery.data && eventsQuery.data.items.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">这个范围里还没有已确认日程。</p>
          ) : null}
          <div className="lifeos-calendar min-h-[520px] flex-1">
            <FullCalendar
              plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin, classicThemePlugin]}
              initialView="dayGridMonth"
              headerToolbar={{ left: 'prev,next today', center: 'title', right: 'dayGridMonth,timeGridWeek,timeGridDay' }}
              locale={zhCn}
              height="100%"
              eventDisplay="block"
              views={{ dayGridMonth: { displayEventTime: false } }}
              events={(eventsQuery.data?.items ?? []).map((item) => ({
                id: `${item.event_id}@${item.start_at}`,
                title: item.title,
                start: item.start_at,
                end: item.end_at ?? undefined,
                allDay: item.all_day,
                color: item.color ?? '#007aff',
                extendedProps: { eventId: item.event_id },
              }))}
              datesSet={(info: { start: Date; end: Date }) => {
                const next = { start: info.start.toISOString(), end: info.end.toISOString() }
                setRange((current) => (current?.start === next.start && current.end === next.end ? current : next))
              }}
              dateClick={(info: { date: Date }) => openCreate(info.date)}
              eventClick={(info: { event: { extendedProps: { eventId?: string } } }) => {
                const eventId = info.event.extendedProps.eventId
                if (!eventId) return
                setEditingId(eventId)
                setConflicts([])
                setFormError(null)
              }}
            />
          </div>
        </div>
        {draft ? (
          <form
            className="flex w-80 shrink-0 flex-col gap-3 overflow-auto bg-sidebar/40 p-4"
            onSubmit={(event) => {
              event.preventDefault()
              saveMutation.mutate()
            }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium">{editingId ? '编辑日程' : '新建日程'}</h2>
              <button type="button" onClick={closeEditor} className="h-7 rounded-full bg-muted px-3 text-[12px]">
                关闭
              </button>
            </div>
            {editingId && detailQuery.isLoading ? <LoadingBlock label="正在读取这条日程" /> : null}
            <label className="text-[13px]">
              标题
              <input
                required
                value={draft.title}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                className="mt-1 h-8 w-full rounded-xl border-0 bg-muted px-2"
              />
            </label>
            <label className="text-[13px]">
              类型
              <select
                value={draft.event_type}
                onChange={(event) => setDraft({ ...draft, event_type: event.target.value as EventType })}
                className="mt-1 h-8 w-full rounded-xl border-0 bg-muted px-2"
              >
                {eventTypes.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-[13px]">
              <input
                type="checkbox"
                checked={draft.all_day}
                onChange={(event) => setDraft({ ...draft, all_day: event.target.checked })}
              />
              全天
            </label>
            <label className="text-[13px]">
              开始
              <input
                required
                type={draft.all_day ? 'date' : 'datetime-local'}
                value={draft.all_day ? toDateInput(draft.start_at) : toLocalInput(draft.start_at)}
                onChange={(event) => updateTime('start_at', event.target.value)}
                className="mt-1 h-8 w-full rounded-xl border-0 bg-muted px-2"
              />
            </label>
            <label className="text-[13px]">
              结束
              <input
                type={draft.all_day ? 'date' : 'datetime-local'}
                value={draft.all_day ? toDateInput(draft.end_at) : toLocalInput(draft.end_at)}
                onChange={(event) => updateTime('end_at', event.target.value)}
                className="mt-1 h-8 w-full rounded-xl border-0 bg-muted px-2"
              />
            </label>
            <label className="text-[13px]">
              地点
              <input
                value={draft.location ?? ''}
                onChange={(event) => setDraft({ ...draft, location: event.target.value || null })}
                className="mt-1 h-8 w-full rounded-xl border-0 bg-muted px-2"
              />
            </label>
            <div className="text-[13px]">
              颜色
              <div className="mt-1 flex gap-2">
                {colors.map((color) => (
                  <button
                    key={color}
                    type="button"
                    aria-label={color}
                    onClick={() => setDraft({ ...draft, color })}
                    className="size-6 rounded-full"
                    style={{ backgroundColor: color, boxShadow: draft.color === color ? '0 0 0 2px #fff, 0 0 0 4px #0071e3' : undefined }}
                  />
                ))}
              </div>
            </div>
            <label className="text-[13px]">
              重复
              <select
                value={draft.recurrence_rule ?? ''}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    recurrence_rule: event.target.value
                      ? (event.target.value as EventDraft['recurrence_rule'])
                      : null,
                  })
                }
                className="mt-1 h-8 w-full rounded-xl border-0 bg-muted px-2"
              >
                <option value="">不重复</option>
                <option value="FREQ=DAILY">每天</option>
                <option value="FREQ=WEEKLY">每周</option>
                <option value="FREQ=MONTHLY">每月</option>
              </select>
            </label>
            <label className="text-[13px]">
              提醒
              <select
                value={draft.reminder_minutes === null || draft.reminder_minutes === undefined ? '' : String(draft.reminder_minutes)}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    reminder_minutes: event.target.value === '' ? null : Number(event.target.value),
                  })
                }
                className="mt-1 h-8 w-full rounded-xl border-0 bg-muted px-2"
              >
                {reminders.map((item) => (
                  <option key={item.label} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-[13px]">
              备注
              <textarea
                value={draft.notes ?? ''}
                onChange={(event) => setDraft({ ...draft, notes: event.target.value || null })}
                className="mt-1 h-20 w-full rounded-xl border-0 bg-muted px-2 py-1"
              />
            </label>
            {editingId ? <p className="text-[12px] text-muted-foreground">重复日程会修改整个系列。</p> : null}
            {formError ? <p className="text-[13px] text-destructive">{formError}</p> : null}
            <div className="flex gap-2">
              <Button type="submit" disabled={saveMutation.isPending}>
                保存
              </Button>
              {editingId ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={deleteMutation.isPending}
                  onClick={() => {
                    if (window.confirm('删除这条日程？')) deleteMutation.mutate()
                  }}
                >
                  删除
                </Button>
              ) : null}
            </div>
          </form>
        ) : null}
      </div>
    </div>
  )
}
