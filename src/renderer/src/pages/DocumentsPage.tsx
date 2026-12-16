import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Minus } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { ErrorBlock, LoadingBlock } from '@/components/StatusBlock'
import { Button } from '@/components/ui/button'
import {
  ApiError,
  confirmImport,
  deleteDocument,
  discardImport,
  fetchDocumentFile,
  fetchDocuments,
  updateCandidate,
  uploadDocument,
} from '@/lib/api'
import { titleWithCourseCodeChoice } from '@/lib/courseCode'
import type { ExtractedCandidate, LifeOsSession, UploadedDocument } from '@/types'

const eventTypeOptions: { id: ExtractedCandidate['event_type']; label: string }[] = [
  { id: 'course', label: '课程' },
  { id: 'exam', label: '考试' },
  { id: 'assignment', label: '作业' },
  { id: 'competition', label: '竞赛' },
  { id: 'research', label: '科研' },
  { id: 'internship', label: '实习' },
  { id: 'personal', label: '个人' },
]

const reviewLabels: Record<string, string> = {
  date: '日期',
  start_time: '开始时间',
  end_time: '结束时间',
  location: '地点',
}

type ImportTarget = ExtractedCandidate['import_target']

function toggleImportTarget(current: ImportTarget, choice: 'calendar' | 'todo'): ImportTarget {
  const calendar = current === 'calendar' || current === 'both'
  const todo = current === 'todo' || current === 'both'
  const nextCalendar = choice === 'calendar' ? !calendar : calendar
  const nextTodo = choice === 'todo' ? !todo : todo
  if (!nextCalendar && !nextTodo) return current
  if (nextCalendar && nextTodo) return 'both'
  return nextCalendar ? 'calendar' : 'todo'
}

export function DocumentsPage({ session }: { session: LifeOsSession }) {
  const queryClient = useQueryClient()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [useModel, setUseModel] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const dragDepth = useRef(0)
  const documentsQuery = useQuery({ queryKey: ['documents'], queryFn: () => fetchDocuments(session) })

  const uploadMutation = useMutation({
    mutationFn: (file: File) => uploadDocument(session, file, useModel ? 'multimodal' : 'local'),
    onSuccess: (document) => {
      setFormError(null)
      setSelectedId(document.id)
      void queryClient.invalidateQueries({ queryKey: ['documents'] })
      void queryClient.invalidateQueries({ queryKey: ['secretary-thread'] })
    },
    onError: (error) => setFormError(error instanceof ApiError ? error.message : '上传失败'),
  })
  const deleteMutation = useMutation({
    mutationFn: (documentId: string) => deleteDocument(session, documentId),
    onSuccess: (_result, documentId) => {
      if (selectedId === documentId) setSelectedId(null)
      setDeleteId(null)
      void queryClient.invalidateQueries({ queryKey: ['documents'] })
      void queryClient.invalidateQueries({ queryKey: ['events'] })
      void queryClient.invalidateQueries({ queryKey: ['todos'] })
      void queryClient.invalidateQueries({ queryKey: ['today'] })
    },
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
        className="border-b border-border px-4 py-3"
        onSubmit={(event) => {
          event.preventDefault()
          const input = event.currentTarget.elements.namedItem('file')
          const file = input instanceof HTMLInputElement ? input.files?.[0] : undefined
          if (!file || uploadMutation.isPending) return
          uploadMutation.mutate(file)
        }}
      >
        <div className="flex flex-wrap items-center gap-3">
          <input
            name="file"
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.xlsx,application/pdf,image/png,image/jpeg"
            aria-label="选择要识别的文件"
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
        </div>
        <div
          role="region"
          aria-label="也可以拖动文件或图片至此处"
          onDragEnter={(event) => {
            event.preventDefault()
            dragDepth.current += 1
            setDragOver(true)
          }}
          onDragOver={(event) => {
            event.preventDefault()
            event.dataTransfer.dropEffect = 'copy'
          }}
          onDragLeave={() => {
            dragDepth.current = Math.max(0, dragDepth.current - 1)
            if (dragDepth.current === 0) setDragOver(false)
          }}
          onDrop={(event) => {
            event.preventDefault()
            dragDepth.current = 0
            setDragOver(false)
            const file = event.dataTransfer.files?.[0]
            if (!file || uploadMutation.isPending) return
            uploadMutation.mutate(file)
          }}
          className={`mt-3 flex h-28 items-center justify-center rounded-2xl border border-dashed px-6 text-center text-[13px] text-muted-foreground ${
            dragOver ? 'border-primary bg-accent' : 'border-border bg-card'
          }`}
        >
          也可以拖动文件或图片至此处
        </div>
      </form>
      {documents.length === 0 ? (
        <p className="px-6 py-6 text-[13px] text-muted-foreground">还没有要识别的文件。可以上传 PDF、截图或 xlsx。</p>
      ) : (
        <div className="flex min-h-0 flex-1">
          <ul className="w-64 shrink-0 overflow-auto border-r border-border p-2">
            {documents.map((document) => (
              <li key={document.id} className="flex items-start gap-1">
                <button
                  type="button"
                  aria-label={`删除${document.original_name}`}
                  onClick={() => setDeleteId(document.id)}
                  className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#ff3b30] hover:bg-[#ff3b30]/10"
                >
                  <Minus size={16} />
                </button>
                <div className="min-w-0 flex-1">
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
                  {deleteId === document.id ? (
                    <div className="px-2 pb-2 text-[12px] leading-5">
                      <p>删除这份上传的文件？已经写入日历和待办的内容会保留。</p>
                      <div className="mt-1 flex gap-2">
                        <button
                          type="button"
                          className="text-[#ff3b30]"
                          disabled={deleteMutation.isPending}
                          onClick={() => deleteMutation.mutate(document.id)}
                        >
                          删除
                        </button>
                        <button type="button" className="text-muted-foreground" onClick={() => setDeleteId(null)}>
                          取消
                        </button>
                      </div>
                      {deleteMutation.error instanceof Error ? (
                        <p className="text-destructive">{deleteMutation.error.message}</p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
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

  const drafts = useRef(new Map<string, ExtractedCandidate>())
  const rememberDraft = useCallback((candidateId: string, draft: ExtractedCandidate) => {
    drafts.current.set(candidateId, draft)
  }, [])
  const [replacePrompt, setReplacePrompt] = useState(false)
  const [keepCourseCode, setKeepCourseCode] = useState(true)
  useEffect(() => {
    setReplacePrompt(false)
    setKeepCourseCode(true)
  }, [document.id])
  const confirmMutation = useMutation({
    mutationFn: async (replace: boolean) => {
      await Promise.all(
        document.candidates.map((candidate) => {
          const draft = drafts.current.get(candidate.id) ?? candidate
          return updateCandidate(session, candidate.id, {
            title: draft.title,
            event_date: draft.event_date ?? '',
            start_time: draft.start_time ?? '',
            end_time: draft.end_time ?? '',
            location: draft.location ?? '',
            import_target: draft.import_target,
            event_type: draft.event_type,
            recurrence_rule: draft.recurrence_rule,
            selected: draft.selected,
          })
        }),
      )
      return confirmImport(session, document.import_id ?? '', replace)
    },
    onSuccess: () => {
      setReplacePrompt(false)
      refresh()
    },
  })
  function startConfirm() {
    const placed = document.candidates.some((candidate) => candidate.calendar_event_id || candidate.todo_id)
    if (document.import_status === 'confirmed' && placed) {
      setReplacePrompt(true)
      return
    }
    confirmMutation.mutate(false)
  }
  const discardMutation = useMutation({
    mutationFn: () => discardImport(session, document.import_id ?? ''),
    onSuccess: refresh,
  })

  return (
    <div className="min-w-0 flex-1 overflow-auto px-4 py-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="truncate text-[20px] font-semibold">{document.original_name}</h1>
        <div className="flex shrink-0 gap-2">
          <Button disabled={confirmMutation.isPending || !document.import_id} onClick={startConfirm}>
            {document.import_status === 'confirmed' ? '提交修改' : '导入勾选'}
          </Button>
          {document.import_status === 'pending' ? (
            <Button variant="outline" disabled={discardMutation.isPending} onClick={() => discardMutation.mutate()}>
              丢弃
            </Button>
          ) : (
            <span className="self-center text-[13px] text-muted-foreground">
              {document.import_status === 'confirmed' ? `已导入 ${document.accepted_count} 条` : '已丢弃'}
            </span>
          )}
        </div>
      </div>
      {replacePrompt ? (
        <div className="mt-3 rounded-2xl bg-card px-3 py-3 text-[13px] leading-5" role="dialog" aria-label="替换已导入的内容">
          <p>
            已经放入日历或待办的项目，要用现在的勾选和内容替换吗？选择替换后，取消勾选的会从原来的位置去掉。新勾选的项目会照常导入。
          </p>
          <div className="mt-2 flex gap-2">
            <Button disabled={confirmMutation.isPending} onClick={() => confirmMutation.mutate(true)}>
              替换之前的
            </Button>
            <Button variant="outline" disabled={confirmMutation.isPending} onClick={() => confirmMutation.mutate(false)}>
              保留之前的
            </Button>
          </div>
        </div>
      ) : null}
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
        <>
          <div role="group" aria-label="是否保留课程编号" className="mt-4 flex items-center gap-2 text-[13px]">
            <span>是否保留课程编号</span>
            <Button
              variant={keepCourseCode ? 'default' : 'outline'}
              aria-pressed={keepCourseCode}
              onClick={() => setKeepCourseCode(true)}
            >
              是
            </Button>
            <Button
              variant={keepCourseCode ? 'outline' : 'default'}
              aria-pressed={!keepCourseCode}
              onClick={() => setKeepCourseCode(false)}
            >
              否
            </Button>
          </div>
          <ul className="mt-4 space-y-3">
            {document.candidates.map((candidate) => (
              <CandidateRow
                key={candidate.id}
                session={session}
                candidate={candidate}
                keepCourseCode={keepCourseCode}
                onDraft={rememberDraft}
              />
            ))}
          </ul>
        </>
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
  keepCourseCode,
  onDraft,
}: {
  session: LifeOsSession
  candidate: ExtractedCandidate
  keepCourseCode: boolean
  onDraft: (candidateId: string, draft: ExtractedCandidate) => void
}) {
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState(candidate)
  const touched = useRef(false)
  const codedTitle = useRef(candidate.title)
  useEffect(() => {
    const stripped = titleWithCourseCodeChoice(candidate.title, candidate.title, false)
    if (stripped !== candidate.title.trim()) codedTitle.current = candidate.title
  }, [candidate.title])
  useEffect(() => {
    setDraft((current) => {
      const fields = touched.current ? current : candidate
      const sourceTitle = touched.current ? current.title : candidate.title
      const nextTitle = titleWithCourseCodeChoice(codedTitle.current, sourceTitle, keepCourseCode)
      if (fields === current && nextTitle === current.title) return current
      return { ...fields, title: nextTitle }
    })
  }, [candidate, keepCourseCode])
  useEffect(() => {
    onDraft(candidate.id, draft)
  }, [candidate.id, draft, onDraft])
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
        recurrence_rule: draft.recurrence_rule,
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
aria-label="标题"
          onChange={(event) => {
            touched.current = true
            setDraft({ ...draft, title: event.target.value })
          }}
          className="h-8 min-w-40 flex-1 rounded-md border border-border bg-background px-2 text-[13px]"
        />
        <div role="group" aria-label={`导入${candidate.title}`} className="flex gap-1">
          <Button
            variant={draft.import_target === 'calendar' || draft.import_target === 'both' ? 'default' : 'outline'}
            aria-pressed={draft.import_target === 'calendar' || draft.import_target === 'both'}
            aria-label={`${candidate.title}导入日历`}
  onClick={() => {
              const importTarget = toggleImportTarget(draft.import_target, 'calendar')
              if (importTarget === draft.import_target) return
              touched.current = true
              setDraft({ ...draft, import_target: importTarget })
            }}
          >
            日历
          </Button>
          <Button
            variant={draft.import_target === 'todo' || draft.import_target === 'both' ? 'default' : 'outline'}
            aria-pressed={draft.import_target === 'todo' || draft.import_target === 'both'}
            aria-label={`${candidate.title}导入待办`}
  onClick={() => {
              const importTarget = toggleImportTarget(draft.import_target, 'todo')
              if (importTarget === draft.import_target) return
              touched.current = true
              setDraft({ ...draft, import_target: importTarget })
            }}
          >
            待办
          </Button>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <input
          type="date"
          value={draft.event_date ?? ''}
aria-label="日期"
          onChange={(event) => {
            touched.current = true
            setDraft({ ...draft, event_date: event.target.value || null })
          }}
          className="h-8 rounded-md border border-border bg-background px-2 text-[13px]"
        />
        <input
          type="time"
          value={draft.start_time ?? ''}
aria-label="开始时间"
          onChange={(event) => {
            touched.current = true
            setDraft({ ...draft, start_time: event.target.value || null })
          }}
          className="h-8 rounded-md border border-border bg-background px-2 text-[13px]"
        />
        <input
          type="time"
          value={draft.end_time ?? ''}
aria-label="结束时间"
          onChange={(event) => {
            touched.current = true
            setDraft({ ...draft, end_time: event.target.value || null })
          }}
          className="h-8 rounded-md border border-border bg-background px-2 text-[13px]"
        />
        <input
          value={draft.location ?? ''}
aria-label="地点"
          placeholder="地点"
          onChange={(event) => {
            touched.current = true
            setDraft({ ...draft, location: event.target.value || null })
          }}
          className="h-8 rounded-md border border-border bg-background px-2 text-[13px]"
        />
        <select
          aria-label={`${candidate.title}类型`}
          value={draft.event_type}
          onChange={(event) => {
            touched.current = true
            setDraft({ ...draft, event_type: event.target.value as ExtractedCandidate['event_type'] })
          }}
          className="h-8 rounded-md border border-border bg-background px-2 text-[13px]"
        >
          {eventTypeOptions.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
        <select
          aria-label={`${candidate.title}重复`}
          value={draft.recurrence_rule ?? ''}
          onChange={(event) => {
            touched.current = true
            const value = event.target.value
            setDraft({
              ...draft,
              recurrence_rule: value ? (value as ExtractedCandidate['recurrence_rule']) : null,
            })
          }}
          className="h-8 rounded-md border border-border bg-background px-2 text-[13px]"
        >
          <option value="">不重复</option>
          <option value="FREQ=DAILY">每天</option>
          <option value="FREQ=WEEKLY">每周</option>
          <option value="FREQ=MONTHLY">每月</option>
        </select>
        <Button variant="outline" disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
          保存修改
        </Button>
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
