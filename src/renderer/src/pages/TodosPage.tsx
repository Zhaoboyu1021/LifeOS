import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { ErrorBlock, LoadingBlock } from '@/components/StatusBlock'
import { Button } from '@/components/ui/button'
import {
  addTodoToCalendar,
  ApiError,
  deleteTodo,
  fetchTodos,
  saveTodo,
  setTodoDone,
  syncTodoCalendar,
} from '@/lib/api'
import type { LifeOsSession, TodoDetail } from '@/types'

const priorities: { id: TodoDetail['priority']; label: string }[] = [
  { id: 'high', label: '高' },
  { id: 'medium', label: '中' },
  { id: 'low', label: '低' },
]

function toLocalInput(iso: string | null) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function TodosPage({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [title, setTitle] = useState('')
  const [priority, setPriority] = useState<TodoDetail['priority']>('medium')
  const [category, setCategory] = useState('')
  const [due, setDue] = useState('')
  const [repeat, setRepeat] = useState<TodoDetail['recurrence_rule']>(null)
  const [subtaskTitle, setSubtaskTitle] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [calendarAsk, setCalendarAsk] = useState<{ todoId: string; title: string } | null>(null)
  const [calendarNote, setCalendarNote] = useState<string | null>(null)

  const todosQuery = useQuery({
    queryKey: ['todos', keyword],
    queryFn: () => fetchTodos(session, keyword || undefined),
  })

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ['todos'] })
    void queryClient.invalidateQueries({ queryKey: ['today'] })
    void queryClient.invalidateQueries({ queryKey: ['events'] })
  }

  const createMutation = useMutation({
    mutationFn: (body: {
    title: string
    parent_id?: string
    priority?: TodoDetail['priority']
    category?: string | null
    due_at?: string | null
    recurrence_rule?: TodoDetail['recurrence_rule']
  }) =>
      saveTodo(session, {
        title: body.title,
        priority: body.priority ?? 'medium',
        category: body.category ?? null,
        due_at: body.due_at ?? null,
        recurrence_rule: body.recurrence_rule ?? null,
        parent_id: body.parent_id ?? null,
      }),
    onSuccess: () => {
      setTitle('')
      setCategory('')
      setDue('')
      setRepeat(null)
      setFormError(null)
      refresh()
    },
    onError: (error) => setFormError(error instanceof ApiError ? error.message : '保存失败'),
  })

  const doneMutation = useMutation({
    mutationFn: (item: TodoDetail) => setTodoDone(session, item.id, item.status !== 'done'),
    onSuccess: () => refresh(),
  })
  const deleteMutation = useMutation({
    mutationFn: (todoId: string) => deleteTodo(session, todoId),
    onSuccess: () => refresh(),
  })
  const calendarMutation = useMutation({
    mutationFn: (item: TodoDetail) => addTodoToCalendar(session, item.id),
    onSuccess: (result) => {
      setFormError(null)
      setCalendarNote(null)
      setCalendarAsk({ todoId: result.todo.id, title: result.todo.title })
      refresh()
    },
    onError: (error) => setFormError(error instanceof ApiError ? error.message : '没有加入日历'),
  })
  const syncMutation = useMutation({
    mutationFn: (choice: { todoId: string; target: 'reminder' | 'system_calendar' }) =>
      syncTodoCalendar(session, choice.todoId, choice.target),
    onSuccess: (result) => {
      setCalendarAsk(null)
      setFormError(null)
      setCalendarNote(result.message)
      refresh()
    },
    onError: (error) => setFormError(error instanceof ApiError ? error.message : '没有同步'),
  })

  if (todosQuery.isLoading) return <LoadingBlock label="正在读取待办" />
  if (todosQuery.isError || !todosQuery.data) {
    return (
      <ErrorBlock
        message={todosQuery.error instanceof ApiError ? todosQuery.error.message : '待办读取失败'}
        onRetry={() => void todosQuery.refetch()}
      />
    )
  }

  const items = todosQuery.data.items
  const roots = items.filter((item) => !item.parent_id)
  const childrenOf = (id: string) => items.filter((item) => item.parent_id === id)
  const rowPending = doneMutation.isPending || deleteMutation.isPending || calendarMutation.isPending

  return (
    <div className="h-full overflow-auto px-6 py-6">
      <div className="flex items-end justify-between gap-3">
        <h1 className="text-[28px] leading-9 font-semibold tracking-tight">待办</h1>
        <input
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder="搜索待办"
          aria-label="搜索待办"
          className="h-8 w-56 rounded-md border border-border bg-card px-3 text-[13px]"
        />
      </div>
      <form
        className="mt-4 flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (!title.trim()) return
          createMutation.mutate({
            title: title.trim(),
            priority,
            category: category.trim() || null,
            due_at: due ? new Date(due).toISOString() : null,
            recurrence_rule: repeat,
          })
        }}
      >
        <label className="text-[13px]">
          标题
          <input
            required
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            className="mt-1 block h-8 w-64 rounded-md border border-border bg-card px-2"
          />
        </label>
        <label className="text-[13px]">
          优先级
          <select
            value={priority}
            onChange={(event) => setPriority(event.target.value as TodoDetail['priority'])}
            className="mt-1 block h-8 rounded-md border border-border bg-card px-2"
          >
            {priorities.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[13px]">
          分类
          <input
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            className="mt-1 block h-8 w-32 rounded-md border border-border bg-card px-2"
          />
        </label>
        <label className="text-[13px]">
          截止
          <input
            type="datetime-local"
            value={due}
            onChange={(event) => setDue(event.target.value)}
            className="mt-1 block h-8 rounded-md border border-border bg-card px-2"
          />
        </label>
        <label className="text-[13px]">
          重复
          <select
            aria-label="重复"
            value={repeat ?? ''}
            onChange={(event) =>
              setRepeat(event.target.value ? (event.target.value as TodoDetail['recurrence_rule']) : null)
            }
            className="mt-1 block h-8 rounded-md border border-border bg-card px-2"
          >
            <option value="">不重复</option>
            <option value="FREQ=DAILY">每天</option>
            <option value="FREQ=WEEKLY">每周</option>
            <option value="FREQ=MONTHLY">每月</option>
          </select>
        </label>
        <Button type="submit" disabled={createMutation.isPending}>
          添加
        </Button>
      </form>
      {formError ? <p className="mt-2 text-[13px] text-destructive">{formError}</p> : null}
      {calendarNote ? <p className="mt-2 text-[13px] text-muted-foreground">{calendarNote}</p> : null}
      {calendarAsk ? (
        <div className="mt-3 rounded-2xl bg-card px-4 py-3 text-[13px]">
          <p>已把「{calendarAsk.title}」加入日历。要同步到本地提醒，还是系统日历？</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={syncMutation.isPending}
              onClick={() => syncMutation.mutate({ todoId: calendarAsk.todoId, target: 'reminder' })}
            >
              本地提醒
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={syncMutation.isPending}
              onClick={() => syncMutation.mutate({ todoId: calendarAsk.todoId, target: 'system_calendar' })}
            >
              系统日历
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={syncMutation.isPending}
              onClick={() => {
                setCalendarAsk(null)
                setCalendarNote('已加入日历，先不同步。')
              }}
            >
              先不同步
            </Button>
          </div>
        </div>
      ) : null}
      {roots.length === 0 ? <p className="mt-6 text-[13px] text-muted-foreground">还没有待办。</p> : null}
      <ul className="mt-4 space-y-3">
        {roots.map((item) => (
          <li key={item.id} className="rounded-2xl bg-card px-4 py-3">
            <TodoRow
              item={item}
              pending={rowPending}
              onToggle={() => doneMutation.mutate(item)}
              onDelete={() => deleteMutation.mutate(item.id)}
              onAddToCalendar={() => calendarMutation.mutate(item)}
            />
            <ul className="mt-2 space-y-2 pl-6">
              {childrenOf(item.id).map((child) => (
                <li key={child.id}>
                  <TodoRow
                    item={child}
                    pending={rowPending}
                    onToggle={() => doneMutation.mutate(child)}
                    onDelete={() => deleteMutation.mutate(child.id)}
                    onAddToCalendar={() => calendarMutation.mutate(child)}
                  />
                </li>
              ))}
            </ul>
            <form
              className="mt-2 flex gap-2 pl-6"
              onSubmit={(event) => {
                event.preventDefault()
                const value = (subtaskTitle[item.id] ?? '').trim()
                if (!value) {
                  setFormError('先写下子任务。')
                  return
                }
                createMutation.mutate(
                  { title: value, parent_id: item.id, priority: 'medium' },
                  { onSuccess: () => setSubtaskTitle((current) => ({ ...current, [item.id]: '' })) },
                )
              }}
            >
              <input
                value={subtaskTitle[item.id] ?? ''}
                onChange={(event) => setSubtaskTitle((current) => ({ ...current, [item.id]: event.target.value }))}
                placeholder="添加子任务"
                aria-label={`为${item.title}添加子任务`}
                className="h-8 flex-1 rounded-md border border-border bg-background px-2 text-[13px]"
              />
              <Button type="submit" variant="outline">
                添加子任务
              </Button>
            </form>
          </li>
        ))}
      </ul>
    </div>
  )
}

function TodoRow({
  item,
  pending,
  onToggle,
  onDelete,
  onAddToCalendar,
}: {
  item: TodoDetail
  pending: boolean
  onToggle: () => void
  onDelete: () => void
  onAddToCalendar: () => void
}) {
  const priority = priorities.find((entry) => entry.id === item.priority)?.label ?? item.priority
  return (
    <div className="flex items-center gap-3 text-[13px]">
      <input
        type="checkbox"
        checked={item.status === 'done'}
        disabled={pending}
        aria-label={item.status === 'done' ? `重新打开${item.title}` : `完成${item.title}`}
        onChange={onToggle}
      />
      <span className={item.status === 'done' ? 'text-muted-foreground line-through' : ''}>{item.title}</span>
      <span className="text-muted-foreground">{priority}</span>
      {item.category ? <span className="text-muted-foreground">{item.category}</span> : null}
      {item.due_at ? <span className="text-muted-foreground">{toLocalInput(item.due_at).replace('T', ' ')}</span> : null}
      {item.recurrence_rule === 'FREQ=DAILY' ? <span className="text-muted-foreground">每天</span> : null}
      {item.recurrence_rule === 'FREQ=WEEKLY' ? <span className="text-muted-foreground">每周</span> : null}
      {item.recurrence_rule === 'FREQ=MONTHLY' ? <span className="text-muted-foreground">每月</span> : null}
      <button
        type="button"
        className="ml-auto text-muted-foreground hover:text-foreground"
        disabled={pending}
        onClick={onAddToCalendar}
      >
        {item.calendar_event_id ? '已在日历' : '添加到日历'}
      </button>
      <button type="button" className="text-muted-foreground hover:text-destructive" onClick={onDelete}>
        删除
      </button>
    </div>
  )
}
