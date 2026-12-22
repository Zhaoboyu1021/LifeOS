import type {
  AppSettings,
  CompetitionRecord,
  CalendarEventRecord,
  DashboardToday,
  EventMutation,
  EventType,
  ExtractedCandidate,
  IdentityType,
  InfoCategory,
  Occurrence,
  Interest,
  Profile,
  TodoCalendarResult,
  TodoCalendarSyncResult,
  TodoDetail,
  InformationRecord,
  RankWeights,
  PaperRecord,
  SourceRecord,
  UploadedDocument,
  AssistantReply,
  Confirmation,
  ConversationMessage,
  ModelStatus,
  PlacementChoice,
} from '@/types'

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

type Session = {
  baseUrl: string
  token: string
}

export async function apiRequest<T>(session: Session, path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${session.baseUrl}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${session.token}`,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new ApiError(body?.error?.message ?? '请求失败', response.status)
  }
  return (await response.json()) as T
}

export function fetchInterests(session: Session) {
  return apiRequest<{ items: Interest[] }>(session, '/api/v1/interests')
}

export function addInterest(session: Session, value: string) {
  return apiRequest<Interest>(session, '/api/v1/interests', {
    method: 'POST',
    body: JSON.stringify({ kind: 'custom', value, origin: 'explicit' }),
  })
}

export function deleteInterest(session: Session, interestId: string) {
  return apiRequest<{ status: string }>(session, `/api/v1/interests/${interestId}`, { method: 'DELETE' })
}

export function fetchProfile(session: Session) {
  return apiRequest<Profile>(session, '/api/v1/profile')
}

export function chooseIdentity(session: Session, identityType: IdentityType | null) {
  return apiRequest<Profile>(session, '/api/v1/profile/identity', {
    method: 'POST',
    body: JSON.stringify({ identity_type: identityType }),
  })
}

export function saveProfile(session: Session, body: unknown) {
  return apiRequest<Profile>(session, '/api/v1/profile', {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

export function fetchToday(session: Session) {
  return apiRequest<DashboardToday>(session, '/api/v1/dashboard/today')
}

export function fetchSettings(session: Session) {
  return apiRequest<AppSettings>(session, '/api/v1/settings')
}

export function saveTheme(session: Session, theme: AppSettings['theme']) {
  return saveSettings(session, { theme })
}

export function saveSettings(session: Session, patch: Partial<AppSettings>) {
  return apiRequest<AppSettings>(session, '/api/v1/settings', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })
}

export async function uploadBackground(session: Session, file: File) {
  const body = new FormData()
  body.append('file', file)
  const response = await fetch(`${session.baseUrl}/api/v1/settings/background`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.token}` },
    body,
  })
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new ApiError(payload?.error?.message ?? '背景没有保存', response.status)
  }
  return (await response.json()) as { background: boolean }
}

export function clearBackground(session: Session) {
  return apiRequest<{ background: boolean }>(session, '/api/v1/settings/background', { method: 'DELETE' })
}

export async function fetchBackgroundBlob(session: Session) {
  const response = await fetch(`${session.baseUrl}/api/v1/settings/background`, {
    headers: { Authorization: `Bearer ${session.token}` },
  })
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new ApiError(payload?.error?.message ?? '背景没有读出来', response.status)
  }
  return response.blob()
}

export type EventDraft = {
  title: string
  event_type: EventType
  start_at: string
  end_at: string | null
  all_day: boolean
  location: string | null
  color: string | null
  recurrence_rule: 'FREQ=DAILY' | 'FREQ=WEEKLY' | 'FREQ=MONTHLY' | null
  reminder_minutes: number | null
  notes: string | null
  status?: 'confirmed' | 'pending'
}

export function fetchOccurrences(
  session: Session,
  params: { start?: string; end?: string; q?: string; status?: 'confirmed' | 'pending' },
) {
  const search = new URLSearchParams()
  if (params.start) search.set('start', params.start)
  if (params.end) search.set('end', params.end)
  if (params.q) search.set('q', params.q)
  if (params.status) search.set('status', params.status)
  const query = search.toString()
  return apiRequest<{ items: Occurrence[] }>(session, `/api/v1/events${query ? `?${query}` : ''}`)
}

export function fetchEvent(session: Session, eventId: string) {
  return apiRequest<CalendarEventRecord>(session, `/api/v1/events/${eventId}`)
}

export function saveEvent(session: Session, draft: EventDraft, eventId?: string) {
  return apiRequest<EventMutation>(session, eventId ? `/api/v1/events/${eventId}` : '/api/v1/events', {
    method: eventId ? 'PATCH' : 'POST',
    body: JSON.stringify({ ...draft, status: draft.status ?? 'confirmed', origin: 'user' }),
  })
}

export function deleteEvent(session: Session, eventId: string) {
  return apiRequest<{ status: string; sync_error: string | null }>(session, `/api/v1/events/${eventId}`, { method: 'DELETE' })
}

export function confirmEvent(session: Session, eventId: string) {
  return apiRequest<EventMutation>(session, `/api/v1/events/${eventId}/confirm`, { method: 'POST' })
}

export function fetchTodos(session: Session, q?: string) {
  const search = q ? `?q=${encodeURIComponent(q)}` : ''
  return apiRequest<{ items: TodoDetail[] }>(session, `/api/v1/todos${search}`)
}

export function saveTodo(
  session: Session,
  body: {
    title: string
    priority: TodoDetail['priority']
    category: string | null
    due_at: string | null
    recurrence_rule?: TodoDetail['recurrence_rule']
    parent_id?: string | null
    detail?: string | null
    status?: 'open' | 'done'
  },
  todoId?: string,
) {
  return apiRequest<TodoDetail>(session, todoId ? `/api/v1/todos/${todoId}` : '/api/v1/todos', {
    method: todoId ? 'PATCH' : 'POST',
    body: JSON.stringify(body),
  })
}

export function deleteTodo(session: Session, todoId: string) {
  return apiRequest<{ status: string }>(session, `/api/v1/todos/${todoId}`, { method: 'DELETE' })
}

export function setTodoDone(session: Session, todoId: string, done: boolean) {
  return apiRequest<TodoDetail>(session, `/api/v1/todos/${todoId}/${done ? 'complete' : 'reopen'}`, { method: 'POST' })
}

export function addTodoToCalendar(session: Session, todoId: string) {
  return apiRequest<TodoCalendarResult>(session, `/api/v1/todos/${todoId}/calendar`, { method: 'POST' })
}

export function syncTodoCalendar(session: Session, todoId: string, target: 'reminder' | 'system_calendar') {
  return apiRequest<TodoCalendarSyncResult>(session, `/api/v1/todos/${todoId}/calendar/sync`, {
    method: 'POST',
    body: JSON.stringify({ target }),
  })
}

export function fetchDocuments(session: Session) {
  return apiRequest<{ items: UploadedDocument[] }>(session, '/api/v1/documents')
}

export async function uploadDocument(session: Session, file: File, engine: 'local' | 'multimodal') {
  const body = new FormData()
  body.append('file', file)
  body.append('engine', engine)
  const response = await fetch(`${session.baseUrl}/api/v1/documents`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.token}` },
    body,
  })
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new ApiError(payload?.error?.message ?? '上传失败', response.status)
  }
  return (await response.json()) as UploadedDocument
}

export function updateCandidate(session: Session, candidateId: string, patch: Partial<ExtractedCandidate>) {
  return apiRequest<ExtractedCandidate>(session, `/api/v1/extracted-events/${candidateId}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })
}

export function confirmImport(session: Session, importId: string, replace = false) {
  const query = replace ? '?replace=true' : ''
  return apiRequest<{ id: string; status: string; accepted_count: number }>(
    session,
    `/api/v1/imports/${importId}/confirm${query}`,
    { method: 'POST' },
  )
}

export function deleteDocument(session: Session, documentId: string) {
  return apiRequest<{ status: string }>(session, `/api/v1/documents/${documentId}`, { method: 'DELETE' })
}

export function discardImport(session: Session, importId: string) {
  return apiRequest<{ id: string; status: string; accepted_count: number }>(session, `/api/v1/imports/${importId}/discard`, {
    method: 'POST',
  })
}

export function fetchSources(session: Session) {
  return apiRequest<{ items: SourceRecord[] }>(session, '/api/v1/sources')
}

export function createSource(session: Session, body: Omit<SourceRecord, 'id' | 'last_fetched_at' | 'last_status' | 'last_error'>) {
  return apiRequest<SourceRecord>(session, '/api/v1/sources', { method: 'POST', body: JSON.stringify(body) })
}

export function saveSignedPage(
  session: Session,
  body: { page_url: string; page_title: string; items: { title: string; url: string }[] },
) {
  return apiRequest<{ source: SourceRecord; inserted: number; updated: number }>(session, '/api/v1/information/signed-pages', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function addSiteSource(session: Session, url: string, name: string) {
  return apiRequest<SourceRecord>(session, '/api/v1/sources/site', {
    method: 'POST',
    body: JSON.stringify({ url, name: name || null }),
  })
}

export function deleteSource(session: Session, sourceId: string) {
  return apiRequest<{ status: string }>(session, `/api/v1/sources/${sourceId}`, { method: 'DELETE' })
}

export function deleteInformation(session: Session, itemId: string) {
  return apiRequest<{ status: string }>(session, `/api/v1/information/${itemId}`, { method: 'DELETE' })
}

export function refreshSource(session: Session, sourceId: string) {
  return apiRequest<{ status: 'ok' | 'error'; error: string | null; inserted: number; items: InformationRecord[] }>(
    session,
    `/api/v1/sources/${sourceId}/fetch`,
    { method: 'POST' },
  )
}

export function searchInformation(session: Session, q: string, filters: { major?: string; role?: string } = {}) {
  return apiRequest<{
    category: InfoCategory
    error: string | null
    note: string | null
    inserted: number
    items: InformationRecord[]
  }>(session, '/api/v1/information/search', {
    method: 'POST',
    body: JSON.stringify({ q, major: filters.major ?? '', role: filters.role ?? '' }),
  })
}

export function fetchInformation(session: Session, params: { category?: string; q?: string }) {
  const search = new URLSearchParams()
  if (params.category) search.set('category', params.category)
  if (params.q) search.set('q', params.q)
  const query = search.toString()
  return apiRequest<{ items: InformationRecord[] }>(session, `/api/v1/information${query ? `?${query}` : ''}`)
}

export function sendFeedback(session: Session, itemId: string, action: string) {
  return apiRequest<InformationRecord>(session, `/api/v1/information/${itemId}/feedback`, {
    method: 'POST',
    body: JSON.stringify({ action }),
  })
}

export function fetchRankWeights(session: Session) {
  return apiRequest<RankWeights>(session, '/api/v1/rank-weights')
}

export function resetRankWeights(session: Session) {
  return apiRequest<RankWeights>(session, '/api/v1/rank-weights/reset', { method: 'POST' })
}

export function fetchCompetitions(session: Session) {
  return apiRequest<{ items: CompetitionRecord[] }>(session, '/api/v1/competitions')
}

export function addCompetitionCandidate(session: Session, competitionId: string, field: 'registration_deadline' | 'event_start') {
  return apiRequest<CalendarEventRecord>(session, `/api/v1/competitions/${competitionId}/calendar-candidate`, {
    method: 'POST',
    body: JSON.stringify({ field }),
  })
}

export function fetchPapers(session: Session) {
  return apiRequest<{ items: PaperRecord[] }>(session, '/api/v1/papers')
}

export function savePaperSubscription(session: Session, searchQuery: string) {
  return apiRequest<SourceRecord>(session, '/api/v1/papers/subscriptions', {
    method: 'POST',
    body: JSON.stringify({ search_query: searchQuery }),
  })
}

export function fetchModelStatus(session: Session) {
  return apiRequest<ModelStatus>(session, '/api/v1/model/status')
}

export function testModelConnection(session: Session) {
  return apiRequest<{ ok: boolean; message: string }>(session, '/api/v1/model/test', { method: 'POST' })
}

export function createConversation(session: Session) {
  return apiRequest<{ id: string }>(session, '/api/v1/conversations', { method: 'POST', body: JSON.stringify({}) })
}

export function fetchConversations(session: Session) {
  return apiRequest<{ items: { id: string }[] }>(session, '/api/v1/conversations')
}

export function fetchConversationMessages(session: Session, conversationId: string) {
  return apiRequest<{ items: ConversationMessage[]; confirmations: Confirmation[] }>(
    session,
    `/api/v1/conversations/${conversationId}/messages`,
  )
}

export async function loadSecretaryThread(session: Session): Promise<{
  conversationId: string | null
  messages: ConversationMessage[]
  confirmations: Confirmation[]
}> {
  const list = await fetchConversations(session)
  const latest = list.items[0]
  if (!latest) return { conversationId: null, messages: [], confirmations: [] }
  const body = await fetchConversationMessages(session, latest.id)
  return { conversationId: latest.id, messages: body.items, confirmations: body.confirmations }
}

export function sendAssistantMessage(session: Session, conversationId: string, content: string) {
  return apiRequest<AssistantReply>(session, `/api/v1/conversations/${conversationId}/messages`, {
    method: 'POST',
    body: JSON.stringify({ content }),
  })
}

export async function sendAssistantAttachment(session: Session, conversationId: string, content: string, file: File) {
  const body = new FormData()
  body.append('content', content)
  body.append('file', file)
  const response = await fetch(`${session.baseUrl}/api/v1/conversations/${conversationId}/attachments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.token}` },
    body,
  })
  if (!response.ok) throw await errorFrom(response)
  return (await response.json()) as AssistantReply
}

export function decidePlacement(
  session: Session,
  messageId: string,
  selection: { choice?: PlacementChoice['id']; choices?: Array<'calendar' | 'todo'> },
) {
  return apiRequest<AssistantReply>(session, `/api/v1/assistant/placements/${messageId}`, {
    method: 'POST',
    body: JSON.stringify(selection),
  })
}

export function decideConfirmation(session: Session, actionId: string, decision: 'confirm' | 'reject') {
  return apiRequest<Confirmation>(session, `/api/v1/assistant/confirmations/${actionId}`, {
    method: 'POST',
    body: JSON.stringify({ decision }),
  })
}

async function errorFrom(response: Response): Promise<ApiError> {
  const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
  return new ApiError(body?.error?.message ?? '请求失败', response.status)
}

export async function downloadDataExport(session: Session): Promise<void> {
  const response = await fetch(`${session.baseUrl}/api/v1/data/export`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.token}` },
  })
  if (!response.ok) throw await errorFrom(response)
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'lifeos-export.zip'
  link.click()
  URL.revokeObjectURL(url)
}

export function importDataExport(session: Session, file: File) {
  const body = new FormData()
  body.append('file', file)
  return fetch(`${session.baseUrl}/api/v1/data/import`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.token}` },
    body,
  }).then(async (response) => {
    if (!response.ok) throw await errorFrom(response)
    return (await response.json()) as { status: string }
  })
}

export function purgeLocalData(session: Session) {
  return apiRequest<{ status: string }>(session, '/api/v1/data/purge', { method: 'POST' })
}

export async function fetchDocumentFile(session: Session, documentId: string) {
  const response = await fetch(`${session.baseUrl}/api/v1/documents/${documentId}/file`, {
    headers: { Authorization: `Bearer ${session.token}` },
  })
  if (!response.ok) throw new ApiError('无法打开原始文件', response.status)
  return response.blob()
}
