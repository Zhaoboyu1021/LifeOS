import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bot, UserRound } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import {
  ApiError,
  createConversation,
  decideConfirmation,
  fetchModelStatus,
  loadSecretaryThread,
  sendAssistantMessage,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import type { Confirmation, ConversationMessage, LifeOsSession } from '@/types'

const labels: Record<Confirmation['action_type'], string> = {
  propose_todo: '添加待办',
  propose_event: '加入日历',
  set_feedback: '更新反馈',
}

type Thread = {
  conversationId: string | null
  messages: ConversationMessage[]
  confirmations: Confirmation[]
}

const threadKey = ['secretary-thread'] as const

export function SecretaryPanel({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const statusQuery = useQuery({ queryKey: ['model-status'], queryFn: () => fetchModelStatus(session) })
  const thread = useQuery({
    queryKey: threadKey,
    queryFn: () => loadSecretaryThread(session),
    refetchOnWindowFocus: false,
  })
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const messages = thread.data?.messages ?? []

  useEffect(() => {
    const node = scroller.current
    if (node) node.scrollTop = node.scrollHeight
  }, [messages.length, thread.data?.confirmations.length])

  const send = useMutation({
    mutationFn: async (content: string) => {
      const current = queryClient.getQueryData<Thread>(threadKey)
      const id = current?.conversationId ?? (await createConversation(session)).id
      return sendAssistantMessage(session, id, content)
    },
    onMutate: (content) => {
      setDraft('')
      setError(null)
      const previous = queryClient.getQueryData<Thread>(threadKey)
      queryClient.setQueryData<Thread>(threadKey, {
        conversationId: previous?.conversationId ?? null,
        messages: [
          ...(previous?.messages ?? []),
          { id: `local-${Date.now()}`, role: 'user', content, sources: [], rejected_tools: [] },
        ],
        confirmations: previous?.confirmations ?? [],
      })
      return { previous }
    },
    onSuccess: (next) => {
      void queryClient.invalidateQueries({ queryKey: ['documents'] })
      queryClient.setQueryData<Thread>(threadKey, (current) => ({
        conversationId: next.conversation_id,
        messages: [
          ...(current?.messages ?? []),
          {
            id: next.message_id,
            role: 'assistant',
            content: next.answer,
            sources: next.sources,
            rejected_tools: next.rejected_tools,
          },
        ],
        confirmations: next.confirmations,
      }))
    },
    onError: (reason: unknown, _content, context) => {
      if (context?.previous) queryClient.setQueryData(threadKey, context.previous)
      setError(reason instanceof ApiError ? reason.message : '秘书没有完成这次查询')
    },
  })

  const decision = useMutation({
    mutationFn: ({ id, choice }: { id: string; choice: 'confirm' | 'reject' }) => decideConfirmation(session, id, choice),
    onSuccess: (row) => {
      queryClient.setQueryData<Thread>(threadKey, (current) =>
        current
          ? { ...current, confirmations: current.confirmations.map((item) => (item.id === row.id ? row : item)) }
          : current,
      )
      void queryClient.invalidateQueries({ queryKey: ['today'] })
      void queryClient.invalidateQueries({ queryKey: ['todos'] })
      void queryClient.invalidateQueries({ queryKey: ['information'] })
    },
    onError: (reason: unknown) => {
      setError(reason instanceof ApiError ? reason.message : '确认没有完成')
    },
  })

  return (
    <aside aria-label="秘书" className="flex w-[360px] shrink-0 flex-col border-l border-black/5 bg-sidebar dark:border-white/10">
      <div className="px-4 pt-4 pb-2">
        <h2 className="text-[15px] font-semibold tracking-tight">秘书</h2>
        <p className="mt-1 text-[12px] leading-5 text-muted-foreground">可以问今天的考试、竞赛和待办。</p>
        {statusQuery.data?.configured && statusQuery.data.model ? (
          <p className="mt-1 text-[12px] text-muted-foreground">当前模型 {statusQuery.data.model}</p>
        ) : null}
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-auto px-4 py-3 text-[13px] leading-6">
        {statusQuery.isLoading ? <p className="text-muted-foreground">正在读取模型状态</p> : null}
        {statusQuery.isError ? (
          <p role="alert">{statusQuery.error instanceof ApiError ? statusQuery.error.message : '模型状态查询失败'}</p>
        ) : null}
        {statusQuery.data && !statusQuery.data.configured ? (
          <p>模型还没有配置，秘书不能生成回答。日历、待办和资讯仍可在对应页面使用。</p>
        ) : null}
        {thread.isError ? <p role="alert">对话没有读出来</p> : null}
        {thread.isSuccess && messages.length === 0 ? <p className="text-muted-foreground">还没有对话。</p> : null}
        <SecretaryTranscript messages={messages} pending={send.isPending} />
        <ConfirmationList
          items={thread.data?.confirmations ?? []}
          pending={decision.isPending}
          onDecide={(id, choice) => decision.mutate({ id, choice })}
        />
        {error ? <p role="alert">{error}</p> : null}
      </div>
      <form
        className="p-3"
        onSubmit={(event) => {
          event.preventDefault()
          const content = draft.trim()
          if (!content || send.isPending || thread.isLoading) return
          send.mutate(content)
        }}
      >
        <label className="sr-only" htmlFor="secretary-draft">
          问秘书
        </label>
        <div className="rounded-2xl bg-card px-3 py-2">
          <textarea
            id="secretary-draft"
            value={draft}
            placeholder="问今天的考试、竞赛或待办"
            onChange={(event) => setDraft(event.target.value)}
            className="h-16 w-full resize-none bg-transparent px-0 py-1 outline-none"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={send.isPending || thread.isLoading || !draft.trim()}
              className="h-7 rounded-full bg-primary px-3 text-[12px] text-primary-foreground disabled:opacity-40"
            >
              发送
            </button>
          </div>
        </div>
      </form>
    </aside>
  )
}

function SecretaryTranscript({ messages, pending }: { messages: ConversationMessage[]; pending: boolean }) {
  if (messages.length === 0 && !pending) return null
  return (
    <ol className="space-y-3">
      {messages.map((item) => {
        const mine = item.role === 'user'
        return (
          <li key={item.id} className={cn('flex gap-2', mine && 'flex-row-reverse')}>
            <SpeakerMark mine={mine} />
            <div className={cn('min-w-0', mine && 'flex flex-col items-end')}>
              <p className="text-[12px] text-muted-foreground">{mine ? '我' : '秘书'}</p>
              <p className={mine ? 'w-fit max-w-full whitespace-pre-wrap rounded-2xl bg-card px-3 py-2 text-left' : 'whitespace-pre-wrap'}>
                {item.content}
              </p>
              <ReferenceLinks sources={item.sources} />
              {item.rejected_tools.length > 0 ? <p>已拒绝：{item.rejected_tools.join('、')}</p> : null}
            </div>
          </li>
        )
      })}
      {pending ? (
        <li className="flex gap-2">
          <SpeakerMark mine={false} />
          <p className="text-muted-foreground">正在查询</p>
        </li>
      ) : null}
    </ol>
  )
}

function ReferenceLinks({ sources }: { sources: ConversationMessage['sources'] }) {
  const links = sources.filter((source) => source.url?.startsWith('http://') || source.url?.startsWith('https://'))
  if (links.length === 0) return null
  return (
    <div className="mt-2">
      <p className="text-[12px] text-muted-foreground">参考链接</p>
      <ul className="mt-1 space-y-1 text-[12px]">
        {links.map((source) => (
          <li key={source.url}>
            <a className="underline" href={source.url ?? undefined} target="_blank" rel="noreferrer">
              {source.title}
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
}

function SpeakerMark({ mine }: { mine: boolean }) {
  const label = mine ? '我' : '秘书'
  return (
    <span
      className="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-foreground"
      aria-hidden="true"
      title={label}
    >
      {mine ? <UserRound className="size-3.5" /> : <Bot className="size-3.5" />}
    </span>
  )
}

function ConfirmationList({
  items,
  pending,
  onDecide,
}: {
  items: Confirmation[]
  pending: boolean
  onDecide: (id: string, choice: 'confirm' | 'reject') => void
}) {
  if (items.length === 0) return null
  return (
    <div className="mt-3 space-y-2">
      {items.map((item) => (
        <div key={item.id} className="rounded-2xl bg-card px-3 py-2">
          <p>{labels[item.action_type]}</p>
          <p className="text-[12px] text-muted-foreground">{JSON.stringify(item.payload)}</p>
          {item.status === 'pending' ? (
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                disabled={pending}
                onClick={() => onDecide(item.id, 'confirm')}
                className="h-7 rounded-full bg-primary px-3 text-[12px] text-primary-foreground"
              >
                确认
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => onDecide(item.id, 'reject')}
                className="h-7 rounded-full bg-muted px-3 text-[12px]"
              >
                拒绝
              </button>
            </div>
          ) : (
            <p className="text-[12px] text-muted-foreground">{item.status === 'confirmed' ? '已确认' : '未写入'}</p>
          )}
        </div>
      ))}
    </div>
  )
}
