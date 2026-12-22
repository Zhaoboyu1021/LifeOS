from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator

IdentityType = Literal["student", "professional"]
InterestKind = Literal[
    "domain",
    "technology",
    "research",
    "competition",
    "internship",
    "further_study",
    "custom",
]
ThemeName = Literal["light", "dark", "system"]


class InterestIn(BaseModel):
    kind: InterestKind
    value: str = Field(min_length=1, max_length=80)
    origin: Literal["explicit", "inferred"] = "explicit"


class InterestOut(InterestIn):
    id: str
    active: bool


class InterestList(BaseModel):
    items: list[InterestOut]


class ProfileOut(BaseModel):
    id: str | None
    identity_type: IdentityType | None
    nickname: str | None
    school: str | None
    major: str | None
    grade_level: str | None
    education_stage: str | None
    internship_direction: str | None
    further_study_goal: str | None
    push_preferences: dict
    reminder_preferences: dict
    onboarding_completed: bool
    interests: list[InterestOut]


class IdentityIn(BaseModel):
    identity_type: IdentityType | None


class ProfileUpdate(BaseModel):
    nickname: str | None = Field(default=None, max_length=40)
    school: str | None = Field(default=None, max_length=80)
    major: str | None = Field(default=None, max_length=80)
    grade_level: str | None = Field(default=None, max_length=40)
    education_stage: str | None = Field(default=None, max_length=40)
    internship_direction: str | None = Field(default=None, max_length=80)
    further_study_goal: str | None = Field(default=None, max_length=80)
    push_preferences: dict = Field(default_factory=dict)
    reminder_preferences: dict = Field(default_factory=dict)
    interests: list[InterestIn] = Field(default_factory=list)
    complete: bool = False


class AgendaItem(BaseModel):
    id: str
    title: str
    event_type: str
    start_at: datetime
    end_at: datetime | None
    status: str


class TodoOut(BaseModel):
    id: str
    title: str
    due_at: datetime | None
    status: str


class InfoOut(BaseModel):
    id: str
    title: str
    category: str
    published_at: datetime | None
    fetched_at: datetime
    canonical_url: str | None = None
    route: Literal["remind", "briefing", "display", "filter"] | None = None


class DueOut(BaseModel):
    id: str
    title: str
    kind: Literal["todo", "event"]
    due_at: datetime


class DashboardToday(BaseModel):
    date: date
    nickname: str | None
    courses_and_exams: list[AgendaItem]
    todos: list[TodoOut]
    due_soon: list[DueOut]
    new_information: list[InfoOut]
    briefing: str | None
    upcoming_events: list[AgendaItem]


WindowClose = Literal["tray", "quit"]
EventType = Literal["course", "exam", "assignment", "competition", "research", "internship", "personal"]
EventStatus = Literal["confirmed", "pending"]
RecurrenceRule = Literal["FREQ=DAILY", "FREQ=WEEKLY", "FREQ=MONTHLY"]
ReminderMinutes = Literal[0, 5, 15, 30, 60, 120, 1440]
EventOrigin = Literal["user", "document", "information", "assistant"]
TodoPriority = Literal["high", "medium", "low"]
TodoStatus = Literal["open", "done"]


class RecognitionSettings(BaseModel):
    mode: Literal["local", "multimodal"] = "local"
    base_url: str | None = None
    model: str | None = None


SidebarModule = Literal["today", "information", "competitions", "papers", "calendar", "todos", "timer", "documents"]


class SettingsOut(BaseModel):
    theme: ThemeName
    window_close: WindowClose
    open_at_login: bool = False
    system_calendar: bool = False
    system_calendar_error: str | None = None
    background: bool = False
    text_color: str | None = None
    text_opacity: int = 100
    recognition: RecognitionSettings = RecognitionSettings()
    modules: list[SidebarModule] = []


class BackgroundOut(BaseModel):
    background: bool


class SettingsPatch(BaseModel):
    theme: ThemeName | None = None
    window_close: WindowClose | None = None
    open_at_login: bool | None = None
    system_calendar: bool | None = None
    text_color: str | None = None
    text_opacity: int | None = None
    recognition: RecognitionSettings | None = None
    modules: list[SidebarModule] | None = None


class EventIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    event_type: EventType
    start_at: datetime
    end_at: datetime | None = None
    all_day: bool = False
    location: str | None = Field(default=None, max_length=200)
    color: str | None = Field(default=None, max_length=16)
    recurrence_rule: RecurrenceRule | None = None
    reminder_minutes: ReminderMinutes | None = None
    origin: EventOrigin = "user"
    status: EventStatus = "confirmed"
    source_label: str | None = Field(default=None, max_length=80)
    notes: str | None = Field(default=None, max_length=4000)

    @model_validator(mode="after")
    def end_after_start(self) -> EventIn:
        if self.end_at is not None and self.end_at <= self.start_at:
            raise ValueError("结束时间必须晚于开始时间")
        return self


class EventOut(BaseModel):
    id: str
    title: str
    event_type: EventType
    start_at: datetime
    end_at: datetime | None
    all_day: bool
    location: str | None
    color: str | None
    recurrence_rule: RecurrenceRule | None
    reminder_minutes: ReminderMinutes | None
    origin: EventOrigin
    status: EventStatus
    source_label: str | None
    notes: str | None


class ConflictOut(BaseModel):
    event_id: str
    title: str
    start_at: datetime
    end_at: datetime | None


class EventMutation(BaseModel):
    event: EventOut
    conflicts: list[ConflictOut]
    sync_error: str | None = None


class EventDeleteResult(BaseModel):
    status: Literal["deleted"]
    sync_error: str | None = None


class OccurrenceOut(BaseModel):
    event_id: str
    title: str
    event_type: EventType
    start_at: datetime
    end_at: datetime | None
    all_day: bool
    color: str | None
    status: EventStatus
    recurrence_rule: RecurrenceRule | None


class OccurrenceList(BaseModel):
    items: list[OccurrenceOut]


class TodoIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    detail: str | None = Field(default=None, max_length=4000)
    priority: TodoPriority = "medium"
    category: str | None = Field(default=None, max_length=40)
    due_at: datetime | None = None
    parent_id: str | None = None
    calendar_event_id: str | None = None
    recurrence_rule: RecurrenceRule | None = None
    status: TodoStatus = "open"


class TodoDetail(BaseModel):
    id: str
    title: str
    detail: str | None
    priority: TodoPriority
    category: str | None
    due_at: datetime | None
    status: TodoStatus
    parent_id: str | None
    completed_at: datetime | None
    calendar_event_id: str | None
    recurrence_rule: RecurrenceRule | None
    created_at: datetime
    updated_at: datetime


class TodoList(BaseModel):
    items: list[TodoDetail]


class TodoCalendarOut(BaseModel):
    todo: TodoDetail
    event: EventOut
    conflicts: list[ConflictOut]


class TodoCalendarSyncIn(BaseModel):
    target: Literal["reminder", "system_calendar"]


class TodoCalendarSyncOut(BaseModel):
    status: Literal["reminded", "synced"]
    message: str


class NotificationOut(BaseModel):
    id: str
    kind: str
    title: str
    body: str
    status: str
    created_at: datetime


class NotificationList(BaseModel):
    items: list[NotificationOut]


class JobOut(BaseModel):
    id: str
    name: str
    status: str
    last_run_at: datetime | None
    next_run_at: datetime | None


class JobList(BaseModel):
    items: list[JobOut]


class JobLogOut(BaseModel):
    id: str
    started_at: datetime
    finished_at: datetime | None
    status: str
    message: str | None


class JobLogList(BaseModel):
    items: list[JobLogOut]


class ActionOut(BaseModel):
    status: Literal["ok", "deleted"]


class DataResult(BaseModel):
    status: Literal["purged", "imported"]


class ExtractedEventOut(BaseModel):
    id: str
    title: str
    event_type: EventType
    event_date: str | None
    start_time: str | None
    end_time: str | None
    location: str | None
    exam_kind: str | None
    date_text: str | None
    needs_review: list[str]
    confidence: float
    status: Literal["pending", "accepted", "rejected", "edited"]
    selected: bool
    import_target: Literal["calendar", "todo", "both"]
    recurrence_rule: RecurrenceRule | None
    excerpt: str | None
    duplicate_of: str | None
    calendar_event_id: str | None
    todo_id: str | None


class ExtractedEventPatch(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    event_type: EventType | None = None
    event_date: str | None = None
    start_time: str | None = None
    end_time: str | None = None
    location: str | None = Field(default=None, max_length=200)
    import_target: Literal["calendar", "todo", "both"] | None = None
    recurrence_rule: RecurrenceRule | None = None
    selected: bool | None = None


class DocumentOut(BaseModel):
    id: str
    original_name: str
    media_type: str
    byte_size: int
    status: Literal["extracted", "failed"]
    error_message: str | None
    warning: str | None
    extractor: str | None
    created_at: datetime
    import_id: str | None
    import_status: Literal["pending", "confirmed", "discarded"] | None
    accepted_count: int
    candidates: list[ExtractedEventOut]


class DocumentList(BaseModel):
    items: list[DocumentOut]


class ImportResult(BaseModel):
    id: str
    status: Literal["pending", "confirmed", "discarded"]
    accepted_count: int


class AcademicSystemOut(BaseModel):
    status: Literal["unavailable"]
    message: str


InfoCategory = Literal[
    "competition",
    "research",
    "internship",
    "lecture",
    "summer_school",
    "exchange",
    "campus",
    "scholarship",
    "postgraduate",
    "conference",
    "career",
    "language",
    "club",
    "policy",
    "opensource",
    "custom",
]
SourceType = Literal["official_api", "rss", "web", "arxiv"]
Credibility = Literal["high", "medium", "low", "unknown"]


class SourceIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    source_type: SourceType
    endpoint: str = Field(min_length=8, max_length=2000)
    config: dict = Field(default_factory=dict)
    credibility: Credibility = "unknown"
    enabled: bool = True
    fetch_interval_minutes: int = 360
    category: InfoCategory = "custom"


class SiteSourceIn(BaseModel):
    url: str = Field(min_length=4, max_length=2000)
    name: str | None = Field(default=None, max_length=120)


class SignedLinkIn(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    url: str = Field(min_length=8, max_length=2000)
    published_at: datetime | None = None


class SignedPageIn(BaseModel):
    page_url: str = Field(min_length=8, max_length=2000)
    page_title: str = Field(default="", max_length=120)
    items: list[SignedLinkIn] = Field(min_length=1, max_length=40)


class SourcePatch(BaseModel):
    name: str | None = Field(default=None, max_length=120)
    source_type: SourceType | None = None
    endpoint: str | None = Field(default=None, max_length=2000)
    config: dict | None = None
    credibility: Credibility | None = None
    enabled: bool | None = None
    fetch_interval_minutes: int | None = None
    category: InfoCategory | None = None


class SourceOut(SourceIn):
    id: str
    last_fetched_at: datetime | None
    last_status: Literal["ok", "error"] | None
    last_error: str | None


class SourceList(BaseModel):
    items: list[SourceOut]


class SignedPageOut(BaseModel):
    source: SourceOut
    inserted: int
    updated: int


class NoticeExcerptQuery(BaseModel):
    question: str = Field(min_length=1, max_length=4000)


class NoticeExcerptNeed(BaseModel):
    id: str
    url: str
    list_url: str


class NoticeExcerptList(BaseModel):
    items: list[NoticeExcerptNeed]


class NoticeExcerptIn(BaseModel):
    summary: str = Field(min_length=20, max_length=800)


class NoticeExcerptSaved(BaseModel):
    id: str
    saved: bool


class NoticePdfText(BaseModel):
    text: str


class SignedFailureIn(BaseModel):
    page_url: str = Field(min_length=8, max_length=2000)
    message: str = Field(min_length=1, max_length=300)


class SignedFailureOut(BaseModel):
    noted: bool


class InformationOut(BaseModel):
    id: str
    source_id: str | None
    source_name: str | None
    title: str
    category: InfoCategory
    canonical_url: str | None
    summary: str | None
    recommendation_reason: str | None
    published_at: datetime | None
    fetched_at: datetime
    updated_at: datetime | None
    credibility: Credibility
    time_status: Literal["confirmed", "unconfirmed"]
    read: bool
    feedback: Literal["favorite", "interested", "registered", "not_interested"] | None
    score: int
    route: Literal["remind", "briefing", "display", "filter"]
    deadline_status: Literal["confirmed", "unconfirmed"] | None = None


class InformationList(BaseModel):
    items: list[InformationOut]


class SearchIn(BaseModel):
    q: str = Field(default="", max_length=80)
    major: str = Field(default="", max_length=80)
    role: str = Field(default="", max_length=80)


class SearchOut(BaseModel):
    category: InfoCategory
    error: str | None
    note: str | None = None
    inserted: int
    items: list[InformationOut]


class FeedbackIn(BaseModel):
    action: Literal["read", "unread", "favorite", "interested", "registered", "not_interested", "clear"]


class RefreshOut(BaseModel):
    source_id: str
    status: Literal["ok", "error"]
    error: str | None
    inserted: int
    updated: int
    items: list[InformationOut]


class CompetitionOut(BaseModel):
    id: str
    information_item_id: str
    name: str
    organizer: str | None
    contest_category: str | None
    level: str | None
    majors: str | None
    eligibility: str | None
    registration_start: datetime | None
    registration_deadline: datetime | None
    event_start: datetime | None
    event_end: datetime | None
    location: str | None
    participation_mode: str | None
    official_url: str | None
    source_name: str | None
    source_url: str | None
    summary: str | None
    field_status: list[str]
    feedback: Literal["favorite", "interested", "registered", "not_interested"] | None


class CompetitionList(BaseModel):
    items: list[CompetitionOut]


class CalendarCandidateIn(BaseModel):
    field: Literal["registration_deadline", "event_start"]


class PaperOut(BaseModel):
    id: str
    information_item_id: str
    title: str
    authors: str | None
    abstract: str | None
    chinese_summary: str | None
    published_at: datetime | None
    direction: str | None
    url: str | None
    recommendation_reason: str | None
    arxiv_id: str | None
    feedback: Literal["favorite", "interested", "registered", "not_interested"] | None


class PaperList(BaseModel):
    items: list[PaperOut]


class SubscriptionIn(BaseModel):
    search_query: str = Field(min_length=2, max_length=200)


class ModelKeyIn(BaseModel):
    api_key: str = Field(min_length=1, max_length=500)


class ModelStatusOut(BaseModel):
    configured: bool
    base_url: str | None
    model: str | None
    key_saved: bool


class ModelTestOut(BaseModel):
    ok: bool
    message: str


class ConversationOut(BaseModel):
    id: str
    title: str
    created_at: datetime
    updated_at: datetime


class ConversationList(BaseModel):
    items: list[ConversationOut]


class ConversationCreate(BaseModel):
    title: str | None = Field(default=None, max_length=80)


class MessageIn(BaseModel):
    content: str = Field(min_length=1, max_length=4000)


class PlacementChoice(BaseModel):
    id: Literal["calendar", "todo", "morning", "afternoon", "sync", "skip"]
    label: str


class PlacementOut(BaseModel):
    message_id: str
    summary: str
    choices: list[PlacementChoice]
    multiple: bool = False


class PlacementDecision(BaseModel):
    choice: Literal["calendar", "todo", "morning", "afternoon", "sync", "skip"] | None = None
    choices: list[Literal["calendar", "todo"]] = []

    @model_validator(mode="after")
    def has_selection(self) -> PlacementDecision:
        if self.choice is None and not self.choices:
            raise ValueError("请选择一个选项")
        return self


class MessageOut(BaseModel):
    id: str
    role: str
    content: str
    created_at: datetime
    sources: list[SourceRef] = []
    rejected_tools: list[str] = []
    placement: PlacementOut | None = None


class SourceRef(BaseModel):
    source_type: str
    source_id: str
    title: str
    url: str | None = None


class ConfirmationOut(BaseModel):
    id: str
    action_type: Literal["propose_todo", "propose_event", "set_feedback"]
    payload: dict
    status: Literal["pending", "confirmed", "rejected", "expired"]


class MessageList(BaseModel):
    items: list[MessageOut]
    confirmations: list[ConfirmationOut]


class TimerCommandOut(BaseModel):
    action: Literal["start", "pause", "resume", "reset"]
    minutes: int | None = None


class AssistantReply(BaseModel):
    conversation_id: str
    message_id: str
    answer: str
    sources: list[SourceRef]
    confirmations: list[ConfirmationOut]
    rejected_tools: list[str]
    available: bool
    placement: PlacementOut | None = None
    timer: TimerCommandOut | None = None


class ConfirmationDecision(BaseModel):
    decision: Literal["confirm", "reject"]


class RankWeightsOut(BaseModel):
    alpha: float
    beta: float
    gamma: float
    delta: float
