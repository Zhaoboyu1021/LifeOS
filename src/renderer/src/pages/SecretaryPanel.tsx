import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bot, ChevronDown, UserRound } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import {
  ApiError,
  createConversation,
  decideConfirmation,
  decidePlacement,
  fetchModelStatus,
  loadSecretaryThread,
  sendAssistantAttachment,
  sendAssistantMessage,
} from '@/lib/api'
import { applyAssistantTimer } from '@/lib/timer-store'
import { cn } from '@/lib/utils'
import type { AssistantReply, Confirmation, ConversationMessage, LifeOsSession, Placement, PlacementChoice } from '@/types'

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
const acceptedFile = /\.(pdf|png|jpe?g|xlsx)$/i

type Outgoing = { content: string; file: File | null }

function withReply(messages: ConversationMessage[], next: AssistantReply): ConversationMessage[] {
  const reply: ConversationMessage = {
    id: next.message_id,
    role: 'assistant',
    content: next.answer,
    sources: next.sources,
    rejected_tools: next.rejected_tools,
    placement: next.placement ?? null,
  }
  return messages.some((item) => item.id === reply.id)
    ? messages.map((item) => (item.id === reply.id ? reply : item))
    : [...messages, reply]
}

export function SecretaryPanel({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const statusQuery = useQuery({ queryKey: ['model-status'], queryFn: () => fetchModelStatus(session) })
  const thread = useQuery({
    queryKey: threadKey,
    queryFn: () => loadSecretaryThread(session),
    refetchOnWindowFocus: false,
  })
  const [draft, setDraft] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [introOpen, setIntroOpen] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const messages = thread.data?.messages ?? []

  useEffect(() => {
    const node = scroller.current
    if (node) node.scrollTop = node.scrollHeight
  }, [messages.length, thread.data?.confirmations.length])

  const send = useMutation({
    mutationFn: async ({ content, file: attached }: Outgoing) => {
      const current = queryClient.getQueryData<Thread>(threadKey)
      const id = current?.conversationId ?? (await createConversation(session)).id
      if (!attached && content && window.lifeos?.prepareSecretaryAnswer) {
        await window.lifeos.prepareSecretaryAnswer(content)
      }
      return attached
        ? sendAssistantAttachment(session, id, content, attached)
        : sendAssistantMessage(session, id, content)
    },
    onMutate: ({ content, file: attached }) => {
      setDraft('')
      setFile(null)
      setError(null)
      const previous = queryClient.getQueryData<Thread>(threadKey)
      const shown = content || (attached ? `（附上 ${attached.name}）` : '')
      queryClient.setQueryData<Thread>(threadKey, {
        conversationId: previous?.conversationId ?? null,
        messages: [
          ...(previous?.messages ?? []),
          { id: `local-${Date.now()}`, role: 'user', content: shown, sources: [], rejected_tools: [] },
        ],
        confirmations: previous?.confirmations ?? [],
      })
      return { previous, file: attached }
    },
    onSuccess: (next) => {
      if (next.timer) {
        applyAssistantTimer(next.timer)
        window.dispatchEvent(new Event('lifeos-open-timer'))
      }
      refreshWritten()
      queryClient.setQueryData<Thread>(threadKey, (current) => ({
        conversationId: next.conversation_id,
        messages: withReply(current?.messages ?? [], next),
        confirmations: next.confirmations,
      }))
    },
    onError: (reason: unknown, _content, context) => {
      if (context?.previous) queryClient.setQueryData(threadKey, context.previous)
      if (context?.file) setFile(context.file)
      setError(reason instanceof ApiError ? reason.message : '秘书没有完成这次查询')
    },
  })

  function takeFile(list: FileList | null) {
    const next = list?.[0]
    if (!next) return
    if (!acceptedFile.test(next.name)) {
      setError('只接受 PDF、PNG、JPG 和 xlsx')
      return
    }
    setError(null)
    setFile(next)
  }

  function refreshWritten() {
    void queryClient.invalidateQueries({ queryKey: ['documents'] })
    void queryClient.invalidateQueries({ queryKey: ['today'] })
    void queryClient.invalidateQueries({ queryKey: ['todos'] })
    void queryClient.invalidateQueries({ queryKey: ['events'] })
  }

  const place = useMutation({
    mutationFn: ({
      messageId,
      choice,
      choices,
    }: {
      messageId: string
      choice?: PlacementChoice['id']
      choices?: Array<'calendar' | 'todo'>
    }) => decidePlacement(session, messageId, { choice, choices }),
    onSuccess: (next) => {
      refreshWritten()
      queryClient.setQueryData<Thread>(threadKey, (current) =>
        current
          ? { ...current, messages: withReply(current.messages, next), confirmations: next.confirmations }
          : current,
      )
    },
    onError: (reason: unknown) => {
      setError(reason instanceof ApiError ? reason.message : '这个选择没有写进去')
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
    <aside aria-label="秘书" className="flex h-full min-w-0 flex-1 flex-col border-l border-black/5 bg-sidebar dark:border-white/10">
      <div className="px-4 pt-4 pb-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold tracking-tight">秘书</h2>
          <button
            type="button"
            aria-expanded={introOpen}
            aria-controls="secretary-intro"
            aria-label={introOpen ? '收起说明' : '展开说明'}
            onClick={() => setIntroOpen((open) => !open)}
            className="grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground"
          >
            <ChevronDown className={cn('size-4 transition-transform', introOpen && 'rotate-180')} />
          </button>
        </div>
        {introOpen ? (
          <div id="secretary-intro">
            <p className="mt-1 text-[12px] leading-5 text-muted-foreground">可以问今天的考试、竞赛和待办，也可以说想找实习，或说倒计时 10 分钟。</p>
            <p className="mt-1 text-[12px] leading-5 text-muted-foreground">也可以把考试表或课表拖进来，或直接说下周一开会。</p>
            {statusQuery.data?.configured && statusQuery.data.model ? (
              <p className="mt-1 text-[12px] text-muted-foreground">当前模型 {statusQuery.data.model}</p>
            ) : null}
          </div>
        ) : null}
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-auto px-4 py-3 text-[13px] leading-6">
        {statusQuery.isLoading ? <p className="text-muted-foreground">正在读取模型状态</p> : null}
        {statusQuery.isError ? (
          <p role="alert">{statusQuery.error instanceof ApiError ? statusQuery.error.message : '模型状态查询失败'}</p>
        ) : null}
        {statusQuery.data && !statusQuery.data.configured ? (
          <p>模型还没有配置时，秘书不能生成一般回答。找实习、安排日程、倒计时，以及日历、待办和资讯仍可使用。</p>
        ) : null}
        {thread.isError ? <p role="alert">对话没有读出来</p> : null}
        {thread.isSuccess && messages.length === 0 ? <p className="text-muted-foreground">还没有对话。</p> : null}
        <SecretaryTranscript
          messages={messages}
          pending={send.isPending}
          placing={place.isPending}
          onPlace={(messageId, selection) => place.mutate({ messageId, ...selection })}
        />
        <ConfirmationList
          items={thread.data?.confirmations ?? []}
          pending={decision.isPending}
          onDecide={(id, choice) => decision.mutate({ id, choice })}
        />
        {error ? <p role="alert">{error}</p> : null}
      </div>
      <form
        aria-label="把文件拖给秘书"
        className={cn('p-3', dragOver && 'bg-muted/60')}
        onDragOver={(event) => {
          event.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(event) => {
          event.preventDefault()
          setDragOver(false)
          takeFile(event.dataTransfer.files)
        }}
        onSubmit={(event) => {
          event.preventDefault()
          const content = draft.trim()
          if ((!content && !file) || send.isPending || thread.isLoading) return
          send.mutate({ content, file })
        }}
      >
        <label className="sr-only" htmlFor="secretary-draft">
          问秘书
        </label>
        <div className="rounded-2xl bg-card px-3 py-2">
          <textarea
            id="secretary-draft"
            value={draft}
            placeholder="说想找实习、下周一开会，或把文件拖进来"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return
              event.preventDefault()
              event.currentTarget.form?.requestSubmit()
            }}
            className="h-16 w-full resize-none bg-transparent px-0 py-1 outline-none"
          />
          {file ? (
            <p className="flex items-center justify-between gap-2 text-[12px]">
              <span className="min-w-0 truncate">{file.name}</span>
              <button type="button" onClick={() => setFile(null)} className="shrink-0 text-muted-foreground">
                移除
              </button>
            </p>
          ) : null}
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={send.isPending || thread.isLoading || (!draft.trim() && !file)}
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

function SecretaryTranscript({
  messages,
  pending,
  placing,
  onPlace,
}: {
  messages: ConversationMessage[]
  pending: boolean
  placing: boolean
  onPlace: (messageId: string, selection: { choice?: PlacementChoice['id']; choices?: Array<'calendar' | 'todo'> }) => void
}) {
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
              {item.placement && item.placement.choices.length > 0 ? (
                <PlacementChoices
                  placement={item.placement}
                  placing={placing}
                  onPlace={(selection) => onPlace(item.placement?.message_id ?? item.id, selection)}
                />
              ) : null}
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

function PlacementChoices({
  placement,
  placing,
  onPlace,
}: {
  placement: Placement
  placing: boolean
  onPlace: (selection: { choice?: PlacementChoice['id']; choices?: Array<'calendar' | 'todo'> }) => void
}) {
  const [picked, setPicked] = useState<Array<'calendar' | 'todo'>>([])
  if (placement.multiple) {
    return (
      <div className="mt-2 flex flex-wrap gap-2">
        {placement.choices.map((choice) => {
          const selected = picked.includes(choice.id as 'calendar' | 'todo')
          return (
            <button
              key={choice.id}
              type="button"
              aria-pressed={selected}
              disabled={placing}
              onClick={() =>
                setPicked((current) =>
                  current.includes(choice.id as 'calendar' | 'todo')
                    ? current.filter((item) => item !== choice.id)
                    : [...current, choice.id as 'calendar' | 'todo'],
                )
              }
              className={cn(
                'h-7 rounded-full px-3 text-[12px] disabled:opacity-40',
                selected ? 'bg-primary text-primary-foreground' : 'bg-muted',
              )}
            >
              {choice.label}
            </button>
          )
        })}
        <button
          type="button"
          disabled={placing || picked.length === 0}
          onClick={() => onPlace({ choices: picked })}
          className="h-7 rounded-full bg-primary px-3 text-[12px] text-primary-foreground disabled:opacity-40"
        >
          确定
        </button>
      </div>
    )
  }
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {placement.choices.map((choice) => (
        <button
          key={choice.id}
          type="button"
          disabled={placing}
          onClick={() => onPlace({ choice: choice.id })}
          className="h-7 rounded-full bg-primary px-3 text-[12px] text-primary-foreground disabled:opacity-40"
        >
          {choice.label}
        </button>
      ))}
    </div>
  )
}

function ReferenceLinks({ sources }: { sources: ConversationMessage['sources'] }) {
  const links = sources.filter((source) => source.url?.startsWith('http://') || source.url?.startsWith('https://'))
  if (links.length === 0) return null
  return (
    <div className="mt-2">
      <p className="text-[12px] text-muted-foreground">原文</p>
      <ul className="mt-1 space-y-1 text-[12px]">
        {links.map((source) => (
          <li key={source.url}>
            <a
              className="underline"
              href={source.url ?? undefined}
              target={source.url?.includes('pim_id=') ? undefined : '_blank'}
              rel="noreferrer"
              onClick={(event) => {
                const url = source.url ?? ''
                if (!url.includes('pim_id=') || !window.lifeos?.openSignedInWindow) return
                event.preventDefault()
                void window.lifeos.openSignedInWindow(url)
              }}
            >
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
