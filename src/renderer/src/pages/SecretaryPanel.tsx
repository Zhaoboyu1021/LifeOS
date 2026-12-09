import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { ApiError, createConversation, decideConfirmation, fetchModelStatus, sendAssistantMessage } from '@/lib/api'
import type { AssistantReply, Confirmation, LifeOsSession } from '@/types'

const labels: Record<Confirmation['action_type'], string> = {
  propose_todo: '添加待办',
  propose_event: '加入日历',
  set_feedback: '更新反馈',
}

export function SecretaryPanel({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const statusQuery = useQuery({ queryKey: ['model-status'], queryFn: () => fetchModelStatus(session) })
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [reply, setReply] = useState<AssistantReply | null>(null)
  const [error, setError] = useState<string | null>(null)

  const send = useMutation({
    mutationFn: async (content: string) => {
      const id = conversationId ?? (await createConversation(session)).id
      setConversationId(id)
      return sendAssistantMessage(session, id, content)
    },
    onSuccess: (next) => {
      setReply(next)
      setError(null)
      setDraft('')
    },
    onError: (reason: unknown) => {
      setError(reason instanceof ApiError ? reason.message : '秘书没有完成这次查询')
    },
  })

  const decision = useMutation({
    mutationFn: ({ id, choice }: { id: string; choice: 'confirm' | 'reject' }) => decideConfirmation(session, id, choice),
    onSuccess: (row) => {
      setReply((current) =>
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
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-4 py-3 text-[13px] leading-6">
        {statusQuery.isLoading ? <p className="text-muted-foreground">正在读取模型状态</p> : null}
        {statusQuery.isError ? (
          <p role="alert">{statusQuery.error instanceof ApiError ? statusQuery.error.message : '模型状态查询失败'}</p>
        ) : null}
        {statusQuery.data && !statusQuery.data.configured ? (
          <p>模型还没有配置，秘书不能生成回答。日历、待办和资讯仍可在对应页面使用。</p>
        ) : null}
        {send.isPending ? <p className="text-muted-foreground">正在查询</p> : null}
        {error ? <p role="alert">{error}</p> : null}
        {reply ? (
          <div className="space-y-3">
            <p className="whitespace-pre-wrap">{reply.answer}</p>
            {reply.sources.length > 0 ? (
              <ul className="text-[12px] text-muted-foreground">
                {reply.sources.map((source) => (
                  <li key={`${source.source_type}:${source.source_id}`}>
                    来源：{source.title}（{source.source_type}）
                  </li>
                ))}
              </ul>
            ) : null}
            {reply.rejected_tools.length > 0 ? <p>已拒绝：{reply.rejected_tools.join('、')}</p> : null}
            {reply.confirmations.map((item) => (
              <div key={item.id} className="rounded-2xl bg-card px-3 py-2">
                <p>{labels[item.action_type]}</p>
                <p className="text-[12px] text-muted-foreground">{JSON.stringify(item.payload)}</p>
                {item.status === 'pending' ? (
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      disabled={decision.isPending}
                      onClick={() => decision.mutate({ id: item.id, choice: 'confirm' })}
                      className="h-7 rounded-full bg-primary px-3 text-[12px] text-primary-foreground"
                    >
                      确认
                    </button>
                    <button
                      type="button"
                      disabled={decision.isPending}
                      onClick={() => decision.mutate({ id: item.id, choice: 'reject' })}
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
        ) : null}
      </div>
      <form
        className="p-3"
        onSubmit={(event) => {
          event.preventDefault()
          const content = draft.trim()
          if (!content || send.isPending) return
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
              disabled={send.isPending || !draft.trim()}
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
