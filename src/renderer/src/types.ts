export type IdentityType = 'student' | 'professional'

export type Interest = {
  id?: string
  kind: 'domain' | 'technology' | 'research' | 'competition' | 'internship' | 'further_study' | 'custom'
  value: string
  origin: 'explicit' | 'inferred'
  active?: boolean
}

export type Profile = {
  id: string | null
  identity_type: IdentityType | null
  nickname: string | null
  school: string | null
  major: string | null
  grade_level: string | null
  education_stage: string | null
  internship_direction: string | null
  further_study_goal: string | null
  push_preferences: { categories?: string[] }
  reminder_preferences: { time?: string }
  onboarding_completed: boolean
  interests: Interest[]
}

export type AgendaItem = {
  id: string
  title: string
  event_type: string
  start_at: string
  end_at: string | null
  status: string
}

export type TodoItem = {
  id: string
  title: string
  due_at: string | null
  status: string
}

export type InfoItem = {
  id: string
  title: string
  category: string
  published_at: string | null
  fetched_at: string
  canonical_url?: string | null
  route?: 'remind' | 'briefing' | 'display' | 'filter' | null
}

export type DueItem = {
  id: string
  title: string
  kind: 'todo' | 'event'
  due_at: string
}

export type DashboardToday = {
  date: string
  nickname: string | null
  courses_and_exams: AgendaItem[]
  todos: TodoItem[]
  due_soon: DueItem[]
  new_information: InfoItem[]
  briefing: string | null
  upcoming_events: AgendaItem[]
}

export type RecognitionSettings = {
  mode: 'local' | 'multimodal'
  base_url: string | null
  model: string | null
}

export type SidebarModule = 'today' | 'information' | 'competitions' | 'papers' | 'calendar' | 'todos' | 'timer' | 'documents'

export type AppSettings = {
  theme: 'light' | 'dark' | 'system'
  window_close: 'tray' | 'quit'
  open_at_login: boolean
  system_calendar: boolean
  system_calendar_error: string | null
  background: boolean
  text_color: string | null
  text_opacity: number
  recognition: RecognitionSettings
  modules: SidebarModule[]
}

export type LoginItemState = {
  applied: boolean
  openAtLogin: boolean
  status: string
}

export type InfoCategory =
  | 'competition'
  | 'research'
  | 'internship'
  | 'lecture'
  | 'summer_school'
  | 'exchange'
  | 'campus'
  | 'scholarship'
  | 'postgraduate'
  | 'conference'
  | 'career'
  | 'language'
  | 'club'
  | 'policy'
  | 'opensource'
  | 'custom'

export type SignedPageRead = {
  pageUrl: string
  pageTitle: string
  items: { title: string; url: string }[]
  error: string | null
}

export type SourceRecord = {
  id: string
  name: string
  source_type: 'official_api' | 'rss' | 'web' | 'arxiv'
  endpoint: string
  config: Record<string, unknown>
  credibility: 'high' | 'medium' | 'low' | 'unknown'
  enabled: boolean
  fetch_interval_minutes: number
  category: InfoCategory
  last_fetched_at: string | null
  last_status: 'ok' | 'error' | null
  last_error: string | null
}

export type InformationRecord = {
  id: string
  source_id: string | null
  source_name: string | null
  title: string
  category: InfoCategory
  canonical_url: string | null
  summary: string | null
  recommendation_reason: string | null
  published_at: string | null
  fetched_at: string
  updated_at: string | null
  credibility: SourceRecord['credibility']
  time_status: 'confirmed' | 'unconfirmed'
  read: boolean
  feedback: 'favorite' | 'interested' | 'registered' | 'not_interested' | null
  score: number
  route: 'remind' | 'briefing' | 'display' | 'filter'
  deadline_status: 'confirmed' | 'unconfirmed' | null
}

export type RankWeights = {
  alpha: number
  beta: number
  gamma: number
  delta: number
}

export type CompetitionRecord = {
  id: string
  information_item_id: string
  name: string
  organizer: string | null
  contest_category: string | null
  level: string | null
  majors: string | null
  eligibility: string | null
  registration_start: string | null
  registration_deadline: string | null
  event_start: string | null
  event_end: string | null
  location: string | null
  participation_mode: string | null
  official_url: string | null
  source_name: string | null
  source_url: string | null
  summary: string | null
  field_status: string[]
  feedback: InformationRecord['feedback']
}

export type PaperRecord = {
  id: string
  information_item_id: string
  title: string
  authors: string | null
  abstract: string | null
  chinese_summary: string | null
  published_at: string | null
  direction: string | null
  url: string | null
  recommendation_reason: string | null
  arxiv_id: string | null
  feedback: InformationRecord['feedback']
}

export type ExtractedCandidate = {
  id: string
  title: string
  event_type: EventType
  event_date: string | null
  start_time: string | null
  end_time: string | null
  location: string | null
  exam_kind: string | null
  date_text: string | null
  needs_review: string[]
  confidence: number
  status: 'pending' | 'accepted' | 'rejected' | 'edited'
  selected: boolean
  import_target: 'calendar' | 'todo' | 'both'
  recurrence_rule: 'FREQ=DAILY' | 'FREQ=WEEKLY' | 'FREQ=MONTHLY' | null
  excerpt: string | null
  duplicate_of: string | null
  calendar_event_id: string | null
  todo_id: string | null
}

export type UploadedDocument = {
  id: string
  original_name: string
  media_type: string
  byte_size: number
  status: 'extracted' | 'failed'
  error_message: string | null
  warning: string | null
  extractor: string | null
  created_at: string
  import_id: string | null
  import_status: 'pending' | 'confirmed' | 'discarded' | null
  accepted_count: number
  candidates: ExtractedCandidate[]
}

export type EventType = 'course' | 'exam' | 'assignment' | 'competition' | 'research' | 'internship' | 'personal'

export type CalendarEventRecord = {
  id: string
  title: string
  event_type: EventType
  start_at: string
  end_at: string | null
  all_day: boolean
  location: string | null
  color: string | null
  recurrence_rule: 'FREQ=DAILY' | 'FREQ=WEEKLY' | 'FREQ=MONTHLY' | null
  reminder_minutes: number | null
  origin: string
  status: 'confirmed' | 'pending'
  source_label: string | null
  notes: string | null
}

export type Occurrence = {
  event_id: string
  title: string
  event_type: EventType
  start_at: string
  end_at: string | null
  all_day: boolean
  color: string | null
  status: 'confirmed' | 'pending'
  recurrence_rule: string | null
}

export type ScheduleConflict = {
  event_id: string
  title: string
  start_at: string
  end_at: string | null
}

export type EventMutation = {
  event: CalendarEventRecord
  conflicts: ScheduleConflict[]
  sync_error: string | null
}

export type TodoDetail = {
  id: string
  title: string
  detail: string | null
  priority: 'high' | 'medium' | 'low'
  category: string | null
  due_at: string | null
  status: 'open' | 'done'
  parent_id: string | null
  completed_at: string | null
  calendar_event_id: string | null
  recurrence_rule: 'FREQ=DAILY' | 'FREQ=WEEKLY' | 'FREQ=MONTHLY' | null
  created_at: string
  updated_at: string
}

export type TodoCalendarResult = {
  todo: TodoDetail
  event: CalendarEventRecord
  conflicts: ScheduleConflict[]
}

export type TodoCalendarSyncResult = {
  status: 'reminded' | 'synced'
  message: string
}

export type LifeOsSession = {
  baseUrl: string
  token: string
}

export type ModelStatus = {
  configured: boolean
  base_url: string | null
  model: string | null
  key_saved: boolean
}

export type SourceRef = {
  source_type: string
  source_id: string
  title: string
  url?: string | null
}

export type Confirmation = {
  id: string
  action_type: 'propose_todo' | 'propose_event' | 'set_feedback'
  payload: Record<string, unknown>
  status: 'pending' | 'confirmed' | 'rejected' | 'expired'
}

export type PlacementChoice = {
  id: 'calendar' | 'todo' | 'morning' | 'afternoon' | 'sync' | 'skip'
  label: string
}

export type Placement = {
  message_id: string
  summary: string
  choices: PlacementChoice[]
  multiple?: boolean
}

export type ConversationMessage = {
  id: string
  role: 'user' | 'assistant'
  content: string
  sources: SourceRef[]
  rejected_tools: string[]
  placement?: Placement | null
}

export type AssistantTimer = {
  action: 'start' | 'pause' | 'resume' | 'reset'
  minutes?: number | null
}

export type AssistantReply = {
  conversation_id: string
  message_id: string
  answer: string
  sources: SourceRef[]
  confirmations: Confirmation[]
  rejected_tools: string[]
  available: boolean
  placement?: Placement | null
  timer?: AssistantTimer | null
}

declare global {
  interface Window {
    lifeos?: {
      getSession: () => Promise<LifeOsSession>
      saveModelKey: (apiKey: string) => Promise<{ saved: boolean }>
      clearModelKey: () => Promise<{ saved: boolean }>
      hasModelKey: () => Promise<boolean>
      setOpenAtLogin: (enabled: boolean) => Promise<LoginItemState>
      getDataDir: () => Promise<string>
      pickBackground: () => Promise<{ name: string; type: string; bytes: Uint8Array } | { error: string } | null>
      setNativeTheme?: (theme: 'system' | 'light' | 'dark') => Promise<{ dark: boolean }>
      openSignedInWindow?: (url?: string, listUrl?: string) => Promise<void>
      onSignedPage?: (callback: (payload: SignedPageRead) => void) => () => void
      takeSignedPage?: () => Promise<SignedPageRead | null>
      forgetSignedPage?: () => Promise<void>
      clearSignedInSession?: () => Promise<void>
      signedInNavigate?: (url: string) => Promise<void>
      signedInBack?: () => Promise<void>
      signedInForward?: () => Promise<void>
      signedInRead?: () => Promise<void>
      signedInLogout?: () => Promise<void>
      saveSchoolLogin?: (username: string, password: string) => Promise<{ saved: boolean }>
      schoolLoginSaved?: () => Promise<boolean>
      clearSchoolLogin?: () => Promise<void>
      saveSchoolPage?: (url: string, username: string, password: string) => Promise<{ saved: boolean }>
      forgetSchoolPage?: (url: string) => Promise<void>
      refreshSignedPages?: (url?: string) => Promise<string>
      prepareSecretaryAnswer?: (question: string) => Promise<void>
      onInformationChanged?: (callback: () => void) => () => void
      onSignedInLocation?: (callback: (url: string) => void) => () => void
      onSignedInStatus?: (callback: (text: string) => void) => () => void
    }
  }
}
