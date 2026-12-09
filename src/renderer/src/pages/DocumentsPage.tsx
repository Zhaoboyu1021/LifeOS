import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { ErrorBlock, LoadingBlock } from '@/components/StatusBlock'
import { Button } from '@/components/ui/button'
import {
  ApiError,
  confirmImport,
  discardImport,
  fetchDocumentFile,
  fetchDocuments,
  updateCandidate,
  uploadDocument,
} from '@/lib/api'
import type { ExtractedCandidate, LifeOsSession, UploadedDocument } from '@/types'

const reviewLabels: Record<string, string> = {
  date: '日期',
  start_time: '开始时间',
  end_time: '结束时间',
  location: '地点',
}

export function DocumentsPage({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [useModel, setUseModel] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const documentsQuery = useQuery({ queryKey: ['documents'], queryFn: () => fetchDocuments(session) })

  const uploadMutation = useMutation({
    mutationFn: (file: File) => uploadDocument(session, file, useModel ? 'multimodal' : 'local'),
    onSuccess: (document) => {
      setFormError(null)
      setSelectedId(document.id)
      void queryClient.invalidateQueries({ queryKey: ['documents'] })
    },
    onError: (error) => setFormError(error instanceof ApiError ? error.message : '上传失败'),
  })

  if (documentsQuery.isLoading) return <LoadingBlock label="正在读取已上传的文件" />
  if (documentsQuery.isError || !documentsQuery.data) {
    return (
      <ErrorBlock
        message={documentsQuery.error instanceof ApiError ? documentsQuery.error.message : '文件列表读取失败'}
        onRetry={() => void documentsQuery.refetch()}
      />
    )
  }

  const documents = documentsQuery.data.items
  const selected = documents.find((item) => item.id === selectedId) ?? documents[0] ?? null

  return (
    <div className="flex h-full min-h-0 flex-col">
      <form
        className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3"
        onSubmit={(event) => {
          event.preventDefault()
          const input = event.currentTarget.elements.namedItem('file')
          const file = input instanceof HTMLInputElement ? input.files?.[0] : undefined
          if (!file) return
          uploadMutation.mutate(file)
        }}
      >
        <input
          name="file"
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.xlsx,application/pdf,image/png,image/jpeg"
          aria-label="选择考试文件"
          className="text-[13px]"
        />
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={useModel} onChange={(event) => setUseModel(event.target.checked)} />
          本次把提取出的文字发给已配置的多模态模型
        </label>
        <Button type="submit" disabled={uploadMutation.isPending}>
          {uploadMutation.isPending ? '正在识别' : '上传'}
        </Button>
        {formError ? <span className="text-[13px] text-destructive">{formError}</span> : null}
      </form>
      {documents.length === 0 ? (
        <p className="px-6 py-6 text-[13px] text-muted-foreground">还没有上传考试文件。可以上传 PDF、截图或 xlsx。</p>
      ) : (
        <div className="flex min-h-0 flex-1">
          <ul className="w-64 shrink-0 overflow-auto border-r border-border p-2">
            {documents.map((document) => (
              <li key={document.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(document.id)}
                  className={`w-full rounded-md px-2 py-2 text-left text-[13px] ${
                    selected?.id === document.id ? 'bg-accent' : 'hover:bg-muted'
                  }`}
                >
                  <span className="block truncate">{document.original_name}</span>
                  <span className="text-[12px] text-muted-foreground">
                    {document.status === 'failed' ? '识别失败' : `${document.candidates.length} 条候选`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {selected ? <DocumentDetail session={session} document={selected} /> : null}
        </div>
      )}
    </div>
  )
}

function DocumentDetail({ session, document }: { session: LifeOsSession; document: UploadedDocument }) {
  const queryClient = useQueryClient()
  const previewQuery = useQuery({
    queryKey: ['document-file', document.id],
    queryFn: () => fetchDocumentFile(session, document.id),
    enabled: document.media_type === 'application/pdf' || document.media_type.startsWith('image/'),
  })
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!previewQuery.data) return
    const url = URL.createObjectURL(previewQuery.data)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [previewQuery.data])

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ['documents'] })
    void queryClient.invalidateQueries({ queryKey: ['events'] })
    void queryClient.invalidateQueries({ queryKey: ['todos'] })
    void queryClient.invalidateQueries({ queryKey: ['today'] })
  }

  const confirmMutation = useMutation({
    mutationFn: () => confirmImport(session, document.import_id ?? ''),
    onSuccess: refresh,
  })
  const discardMutation = useMutation({
    mutationFn: () => discardImport(session, document.import_id ?? ''),
    onSuccess: refresh,
  })

  return (
    <div className="min-w-0 flex-1 overflow-auto px-4 py-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="truncate text-[20px] font-semibold">{document.original_name}</h1>
        {document.import_status === 'pending' ? (
          <div className="flex gap-2">
            <Button disabled={confirmMutation.isPending || !document.import_id} onClick={() => confirmMutation.mutate()}>
              导入勾选
            </Button>
            <Button variant="outline" disabled={discardMutation.isPending} onClick={() => discardMutation.mutate()}>
              丢弃
            </Button>
          </div>
        ) : (
          <span className="text-[13px] text-muted-foreground">
            {document.import_status === 'confirmed' ? `已导入 ${document.accepted_count} 条` : '已丢弃'}
          </span>
        )}
      </div>
      {document.error_message ? <p className="mt-3 text-[13px] text-destructive">{document.error_message}</p> : null}
      {document.warning ? <p className="mt-3 text-[13px] text-muted-foreground">{document.warning}</p> : null}
      {previewUrl && document.media_type.startsWith('image/') ? (
        <img src={previewUrl} alt="原始截图" className="mt-3 max-h-64 rounded-md border border-border" />
      ) : null}
      {previewUrl && document.media_type === 'application/pdf' ? (
        <iframe title="原始 PDF" src={previewUrl} className="mt-3 h-64 w-full rounded-md border border-border" />
      ) : null}
      {document.media_type.includes('sheet') ? (
        <p className="mt-3 text-[13px] text-muted-foreground">原始表格已保存在本机。下面是解析出的候选，空白字段表示原文没有写明。</p>
      ) : null}
      {document.candidates.length === 0 ? (
        <p className="mt-4 text-[13px] text-muted-foreground">没有识别出事件。可以换一份更清晰的文件，或稍后手动添加日程。</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {document.candidates.map((candidate) => (
            <CandidateRow
              key={candidate.id}
              session={session}
              candidate={candidate}
              locked={document.import_status !== 'pending'}
            />
          ))}
        </ul>
      )}
      {confirmMutation.error instanceof Error ? (
        <p className="mt-3 text-[13px] text-destructive">{confirmMutation.error.message}</p>
      ) : null}
    </div>
  )
}

function CandidateRow({
  session,
  candidate,
  locked,
}: {
  session: LifeOsSession
  candidate: ExtractedCandidate
  locked: boolean
}) {
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState(candidate)
  useEffect(() => setDraft(candidate), [candidate])
  const saveMutation = useMutation({
    mutationFn: () =>
      updateCandidate(session, candidate.id, {
        title: draft.title,
        event_date: draft.event_date ?? '',
        start_time: draft.start_time ?? '',
        end_time: draft.end_time ?? '',
        location: draft.location ?? '',
        import_target: draft.import_target,
        event_type: draft.event_type,
        selected: draft.selected,
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['documents'] }),
  })

  return (
    <li className="rounded-2xl bg-card px-3 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="checkbox"
          checked={draft.selected}
          disabled={locked}
          aria-label={`导入${candidate.title}`}
          onChange={(event) => {
            const selected = event.target.checked
            setDraft({ ...draft, selected })
            void updateCandidate(session, candidate.id, { selected }).then(() =>
              queryClient.invalidateQueries({ queryKey: ['documents'] }),
            )
          }}
        />
        <input
          value={draft.title}
          disabled={locked}
          aria-label="标题"
          onChange={(event) => setDraft({ ...draft, title: event.target.value })}
          className="h-8 min-w-40 flex-1 rounded-md border border-border bg-background px-2 text-[13px]"
        />
        <select
          value={draft.import_target}
          disabled={locked}
          aria-label="导入到"
          onChange={(event) => setDraft({ ...draft, import_target: event.target.value as ExtractedCandidate['import_target'] })}
          className="h-8 rounded-md border border-border bg-background px-2 text-[13px]"
        >
          <option value="calendar">日历</option>
          <option value="todo">待办</option>
        </select>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <input
          type="date"
          value={draft.event_date ?? ''}
          disabled={locked}
          aria-label="日期"
          onChange={(event) => setDraft({ ...draft, event_date: event.target.value || null })}
          className="h-8 rounded-md border border-border bg-background px-2 text-[13px]"
        />
        <input
          type="time"
          value={draft.start_time ?? ''}
          disabled={locked}
          aria-label="开始时间"
          onChange={(event) => setDraft({ ...draft, start_time: event.target.value || null })}
          className="h-8 rounded-md border border-border bg-background px-2 text-[13px]"
        />
        <input
          type="time"
          value={draft.end_time ?? ''}
          disabled={locked}
          aria-label="结束时间"
          onChange={(event) => setDraft({ ...draft, end_time: event.target.value || null })}
          className="h-8 rounded-md border border-border bg-background px-2 text-[13px]"
        />
        <input
          value={draft.location ?? ''}
          disabled={locked}
          aria-label="地点"
          placeholder="地点"
          onChange={(event) => setDraft({ ...draft, location: event.target.value || null })}
          className="h-8 rounded-md border border-border bg-background px-2 text-[13px]"
        />
        {locked ? null : (
          <Button variant="outline" disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
            保存修改
          </Button>
        )}
      </div>
      <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
        {candidate.date_text ? `原文日期：${candidate.date_text}。` : null}
        {candidate.needs_review.length > 0
          ? `待确认：${candidate.needs_review.map((item) => reviewLabels[item] ?? item).join('、')}。`
          : '字段都来自文件原文。'}
        {candidate.duplicate_of ? ' 与已有日程重复，默认不导入。' : null}
        {candidate.excerpt ? ` 摘录：${candidate.excerpt}` : null}
      </p>
      {saveMutation.error instanceof Error ? <p className="mt-1 text-[12px] text-destructive">{saveMutation.error.message}</p> : null}
    </li>
  )
}
