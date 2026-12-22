from __future__ import annotations

from datetime import datetime
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.adapters.academic import UnavailableAcademicSystemConnector
from app.errors import ApiError
from app.ai.assistant import (
    create_conversation,
    list_conversations,
    list_messages,
    list_pending_actions,
    model_status,
    post_message,
    remember_model_key,
    resolve_action,
    test_model_connection,
)
from app.ai.placement import apply_placement, placement_view, reply_for_file
from app.information import (
    add_calendar_candidate,
    add_site_source,
    create_source,
    delete_information_item,
    delete_source,
    list_competitions,
    list_information,
    list_papers,
    list_sources,
    note_signed_failure,
    refresh_source,
    display_summary,
    save_signed_excerpt,
    usable_notice_excerpt,
    save_signed_page,
    save_subscription,
    search_information,
    set_feedback,
    signed_excerpts_needed,
    to_source_out,
    update_source,
)
from app.models import Conversation, InformationItem, InformationSource
from app.ranking import RankedInformation, load_weights, rank_item, reset_weights, active_interests
from app.files.extract import pdf_plain_text
from app.files.service import (
    confirm_import,
    delete_document,
    discard_import,
    get_document,
    list_documents,
    read_bytes,
    to_candidate_out,
    to_document_out,
    update_candidate,
    upload_document,
)

from app.appearance import (
    BACKGROUND_TOO_LARGE,
    MAX_BACKGROUND_BYTES,
    background_is_set,
    clear_background,
    read_background,
    save_background,
)
from app.data_transfer import build_export, clear_local_data, restore_export
from app.system_calendar import SystemCalendarError, resync_if_enabled
from app.calendar_service import (
    confirm_event,
    create_event,
    delete_event,
    find_conflicts,
    list_occurrences,
    read_event,
    update_event,
)
from app.reminders import list_notifications, mark_notification_shown
from app.scheduler import list_jobs, list_logs, run_job
from app.schemas import (
    ActionOut,
    InterestIn,
    AcademicSystemOut,
    AssistantReply,
    ConfirmationDecision,
    ConfirmationOut,
    ConversationCreate,
    ConversationList,
    ConversationOut,
    MessageIn,
    MessageList,
    MessageOut,
    PlacementDecision,
    PlacementOut,
    ModelKeyIn,
    ModelStatusOut,
    ModelTestOut,
    SourceRef,
    CalendarCandidateIn,
    CompetitionList,
    CompetitionOut,
    FeedbackIn,
    InformationList,
    InformationOut,
    SearchIn,
    SearchOut,
    PaperList,
    PaperOut,
    RankWeightsOut,
    RefreshOut,
    SignedFailureIn,
    SignedFailureOut,
    NoticeExcerptIn,
    NoticeExcerptList,
    NoticeExcerptNeed,
    NoticeExcerptQuery,
    NoticeExcerptSaved,
    NoticePdfText,
    SignedPageIn,
    SignedPageOut,
    SiteSourceIn,
    SourceIn,
    SourceList,
    SourceOut,
    SourcePatch,
    SubscriptionIn,
    ConflictOut,
    BackgroundOut,
    DashboardToday,
    DocumentList,
    DocumentOut,
    ExtractedEventOut,
    ExtractedEventPatch,
    ImportResult,
    EventDeleteResult,
    EventIn,
    EventMutation,
    EventOut,
    IdentityIn,
    JobList,
    JobLogList,
    DataResult,
    NotificationList,
    NotificationOut,
    OccurrenceList,
    InterestList,
    InterestOut,
    ProfileOut,
    ProfileUpdate,
    SettingsOut,
    SettingsPatch,
    TodoCalendarOut,
    TodoCalendarSyncIn,
    TodoCalendarSyncOut,
    TodoDetail,
    TodoIn,
    TodoList,
)
from app.services import (
    add_interest,
    dashboard_today,
    delete_interest,
    get_profile,
    list_interests,
    patch_settings,
    read_settings,
    set_identity,
    to_profile_out,
    update_profile,
)
from app.todo_service import (
    add_todo_to_calendar,
    complete_todo,
    create_todo,
    delete_todo,
    list_todos,
    sync_todo_calendar,
    update_todo,
)

router = APIRouter(prefix="/api/v1")


def get_db(request: Request) -> Session:
    session = request.app.state.session_factory()
    try:
        yield session
    finally:
        session.close()


@router.get("/profile", response_model=ProfileOut)
def read_profile(db: Session = Depends(get_db)) -> ProfileOut:
    return to_profile_out(db, get_profile(db))


@router.post("/profile/identity", response_model=ProfileOut)
def choose_identity(payload: IdentityIn, db: Session = Depends(get_db)) -> ProfileOut:
    return set_identity(db, payload)


@router.put("/profile", response_model=ProfileOut)
def save_profile(payload: ProfileUpdate, db: Session = Depends(get_db)) -> ProfileOut:
    return update_profile(db, payload)


@router.get("/interests", response_model=InterestList)
def read_interests(db: Session = Depends(get_db)) -> InterestList:
    return list_interests(db)


@router.post("/interests", response_model=InterestOut)
def create_interest(payload: InterestIn, db: Session = Depends(get_db)) -> InterestOut:
    return add_interest(db, payload)


@router.delete("/interests/{interest_id}", response_model=ActionOut)
def remove_interest(interest_id: str, db: Session = Depends(get_db)) -> ActionOut:
    delete_interest(db, interest_id)
    return ActionOut(status="deleted")


@router.get("/dashboard/today", response_model=DashboardToday)
def today(db: Session = Depends(get_db)) -> DashboardToday:
    return dashboard_today(db)


@router.get("/settings", response_model=SettingsOut)
def get_settings(request: Request, db: Session = Depends(get_db)) -> SettingsOut:
    return _with_background(request, read_settings(db))


@router.patch("/settings", response_model=SettingsOut)
def save_settings(payload: SettingsPatch, request: Request, db: Session = Depends(get_db)) -> SettingsOut:
    return _with_background(request, patch_settings(db, payload))


@router.get("/settings/background")
def get_background(request: Request) -> Response:
    data, media = read_background(request.app.state.settings)
    return Response(content=data, media_type=media, headers={"Cache-Control": "no-store"})


@router.post("/settings/background", response_model=BackgroundOut)
async def put_background(request: Request, file: UploadFile = File(...)) -> BackgroundOut:
    data = await _read_upload(file, MAX_BACKGROUND_BYTES, BACKGROUND_TOO_LARGE)
    save_background(request.app.state.settings, data)
    return BackgroundOut(background=True)


@router.delete("/settings/background", response_model=BackgroundOut)
def remove_background(request: Request) -> BackgroundOut:
    clear_background(request.app.state.settings)
    return BackgroundOut(background=False)


def _with_background(request: Request, settings_out: SettingsOut) -> SettingsOut:
    return settings_out.model_copy(update={"background": background_is_set(request.app.state.settings)})


async def _read_upload(file: UploadFile, limit: int, too_large: str) -> bytes:
    chunks: list[bytes] = []
    total = 0
    while True:
        block = await file.read(1024 * 1024)
        if not block:
            break
        total += len(block)
        if total > limit:
            raise ApiError(413, "payload_too_large", too_large)
        chunks.append(block)
    return b"".join(chunks)


@router.get("/events", response_model=OccurrenceList)
def read_events(
    start: datetime | None = None,
    end: datetime | None = None,
    q: str | None = None,
    status: str | None = None,
    db: Session = Depends(get_db),
) -> OccurrenceList:
    return OccurrenceList(items=list_occurrences(db, start, end, q, status))


@router.post("/events/conflicts", response_model=list[ConflictOut])
def preview_conflicts(
    payload: EventIn,
    ignore_id: str | None = None,
    db: Session = Depends(get_db),
):
    return find_conflicts(db, payload.start_at, payload.end_at, payload.recurrence_rule, ignore_id)


@router.post("/events", response_model=EventMutation)
def add_event(payload: EventIn, db: Session = Depends(get_db)) -> EventMutation:
    return create_event(db, payload)


@router.get("/events/{event_id}", response_model=EventOut)
def one_event(event_id: str, db: Session = Depends(get_db)) -> EventOut:
    return read_event(db, event_id)


@router.patch("/events/{event_id}", response_model=EventMutation)
def edit_event(event_id: str, payload: EventIn, db: Session = Depends(get_db)) -> EventMutation:
    return update_event(db, event_id, payload)


@router.delete("/events/{event_id}", response_model=EventDeleteResult)
def remove_event(event_id: str, db: Session = Depends(get_db)) -> EventDeleteResult:
    return EventDeleteResult(status="deleted", sync_error=delete_event(db, event_id))


@router.post("/events/{event_id}/confirm", response_model=EventMutation)
def accept_event(event_id: str, db: Session = Depends(get_db)) -> EventMutation:
    return confirm_event(db, event_id)


@router.get("/todos", response_model=TodoList)
def read_todos(
    q: str | None = None,
    status: str | None = None,
    db: Session = Depends(get_db),
) -> TodoList:
    return TodoList(items=list_todos(db, q, status))


@router.post("/todos", response_model=TodoDetail)
def add_todo(payload: TodoIn, db: Session = Depends(get_db)) -> TodoDetail:
    return create_todo(db, payload)


@router.patch("/todos/{todo_id}", response_model=TodoDetail)
def edit_todo(todo_id: str, payload: TodoIn, db: Session = Depends(get_db)) -> TodoDetail:
    return update_todo(db, todo_id, payload)


@router.delete("/todos/{todo_id}", response_model=ActionOut)
def remove_todo(todo_id: str, db: Session = Depends(get_db)) -> ActionOut:
    delete_todo(db, todo_id)
    return ActionOut(status="deleted")


@router.post("/todos/{todo_id}/complete", response_model=TodoDetail)
def finish_todo(todo_id: str, db: Session = Depends(get_db)) -> TodoDetail:
    return complete_todo(db, todo_id, True)


@router.post("/todos/{todo_id}/reopen", response_model=TodoDetail)
def reopen_todo(todo_id: str, db: Session = Depends(get_db)) -> TodoDetail:
    return complete_todo(db, todo_id, False)


@router.post("/todos/{todo_id}/calendar", response_model=TodoCalendarOut)
def place_todo_on_calendar(todo_id: str, db: Session = Depends(get_db)) -> TodoCalendarOut:
    return add_todo_to_calendar(db, todo_id)


@router.post("/todos/{todo_id}/calendar/sync", response_model=TodoCalendarSyncOut)
def sync_todo_on_calendar(todo_id: str, payload: TodoCalendarSyncIn, db: Session = Depends(get_db)) -> TodoCalendarSyncOut:
    return sync_todo_calendar(db, todo_id, payload.target)


@router.get("/notifications", response_model=NotificationList)
def read_notifications(status: str | None = None, db: Session = Depends(get_db)) -> NotificationList:
    return NotificationList(items=list_notifications(db, status))


@router.post("/notifications/{notification_id}/shown", response_model=NotificationOut)
def show_notification(notification_id: str, db: Session = Depends(get_db)) -> NotificationOut:
    return mark_notification_shown(db, notification_id)


@router.get("/jobs", response_model=JobList)
def read_jobs(db: Session = Depends(get_db)) -> JobList:
    return JobList(items=list_jobs(db))


@router.get("/jobs/{job_id}/logs", response_model=JobLogList)
def read_job_logs(job_id: str, db: Session = Depends(get_db)) -> JobLogList:
    return JobLogList(items=list_logs(db, job_id))


@router.post("/jobs/{job_id}/run", response_model=ActionOut)
def trigger_job(job_id: str) -> ActionOut:
    run_job(job_id)
    return ActionOut(status="ok")


@router.get("/documents", response_model=DocumentList)
def read_documents(db: Session = Depends(get_db)) -> DocumentList:
    return DocumentList(items=[to_document_out(db, row) for row in list_documents(db)])


@router.post("/documents", response_model=DocumentOut)
async def add_document(
    request: Request,
    file: UploadFile = File(...),
    engine: str = Form("local"),
    db: Session = Depends(get_db),
) -> DocumentOut:
    data = await file.read()
    document = upload_document(db, request.app.state.settings, file.filename or "", data, engine)
    return to_document_out(db, document)


@router.delete("/documents/{document_id}", response_model=ActionOut)
def remove_document(document_id: str, request: Request, db: Session = Depends(get_db)) -> ActionOut:
    delete_document(db, request.app.state.settings, document_id)
    return ActionOut(status="deleted")


@router.get("/documents/{document_id}", response_model=DocumentOut)
def read_one_document(document_id: str, db: Session = Depends(get_db)) -> DocumentOut:
    return to_document_out(db, get_document(db, document_id))


@router.get("/documents/{document_id}/file")
def read_document_file(document_id: str, request: Request, db: Session = Depends(get_db)) -> Response:
    document = get_document(db, document_id)
    payload = read_bytes(request.app.state.settings, document)
    filename = quote(document.original_name)
    return Response(
        content=payload,
        media_type=document.media_type,
        headers={"Content-Disposition": f"inline; filename*=UTF-8''{filename}"},
    )


@router.patch("/extracted-events/{candidate_id}", response_model=ExtractedEventOut)
def edit_candidate(
    candidate_id: str,
    payload: ExtractedEventPatch,
    db: Session = Depends(get_db),
) -> ExtractedEventOut:
    return to_candidate_out(update_candidate(db, candidate_id, payload))


@router.post("/imports/{import_id}/confirm", response_model=ImportResult)
def accept_import(import_id: str, replace: bool = False, db: Session = Depends(get_db)) -> ImportResult:
    record = confirm_import(db, import_id, replace=replace)
    return ImportResult(id=record.id, status=record.status, accepted_count=record.accepted_count)  # type: ignore[arg-type]


@router.post("/imports/{import_id}/discard", response_model=ImportResult)
def reject_import(import_id: str, db: Session = Depends(get_db)) -> ImportResult:
    record = discard_import(db, import_id)
    return ImportResult(id=record.id, status=record.status, accepted_count=record.accepted_count)  # type: ignore[arg-type]


@router.get("/academic-system", response_model=AcademicSystemOut)
def academic_system() -> AcademicSystemOut:
    connector = UnavailableAcademicSystemConnector()
    return AcademicSystemOut(status="unavailable", message=connector.describe())


def _information_out(db: Session, ranked: RankedInformation) -> InformationOut:
    row = ranked.row
    source = db.get(InformationSource, row.source_id) if row.source_id else None
    return InformationOut(
        id=row.id,
        source_id=row.source_id,
        source_name=source.name if source else None,
        title=row.title,
        category=row.category,  # type: ignore[arg-type]
        canonical_url=row.canonical_url,
        summary=display_summary(row, source),
        recommendation_reason=ranked.reason,
        published_at=row.published_at,
        fetched_at=row.fetched_at,
        updated_at=row.updated_at,
        credibility=row.credibility,  # type: ignore[arg-type]
        time_status=row.time_status,  # type: ignore[arg-type]
        read=row.read_at is not None,
        feedback=row.feedback,  # type: ignore[arg-type]
        score=ranked.score,
        route=ranked.route,
        deadline_status=ranked.deadline_status,
    )


@router.get("/sources", response_model=SourceList)
def read_sources(db: Session = Depends(get_db)) -> SourceList:
    return SourceList(items=[SourceOut(**to_source_out(row)) for row in list_sources(db)])


@router.post("/sources", response_model=SourceOut)
def add_source(payload: SourceIn, db: Session = Depends(get_db)) -> SourceOut:
    return SourceOut(**to_source_out(create_source(db, payload)))


@router.post("/sources/site", response_model=SourceOut)
def add_site(payload: SiteSourceIn, db: Session = Depends(get_db)) -> SourceOut:
    return SourceOut(**to_source_out(add_site_source(db, payload.url, payload.name)))


@router.post("/information/signed-pages", response_model=SignedPageOut)
def add_signed_page(payload: SignedPageIn, db: Session = Depends(get_db)) -> SignedPageOut:
    source, inserted, updated = save_signed_page(
        db,
        payload.page_url,
        payload.page_title,
        [(item.title, item.url, item.published_at) for item in payload.items],
    )
    return SignedPageOut(source=SourceOut(**to_source_out(source)), inserted=inserted, updated=updated)


@router.post("/information/signed-pages/failure", response_model=SignedFailureOut)
def fail_signed_page(payload: SignedFailureIn, db: Session = Depends(get_db)) -> SignedFailureOut:
    return SignedFailureOut(noted=note_signed_failure(db, payload.page_url, payload.message))


@router.post("/assistant/notice-excerpts", response_model=NoticeExcerptList)
def list_notice_excerpts(payload: NoticeExcerptQuery, db: Session = Depends(get_db)) -> NoticeExcerptList:
    return NoticeExcerptList(items=[NoticeExcerptNeed(**item) for item in signed_excerpts_needed(db, payload.question)])


@router.post("/information/pdf-text", response_model=NoticePdfText)
async def notice_pdf_text(request: Request) -> NoticePdfText:
    data = await request.body()
    if len(data) > 20 * 1024 * 1024:
        raise ApiError(413, "payload_too_large", "这份文件太大")
    return NoticePdfText(text=usable_notice_excerpt(pdf_plain_text(data))[:800])


@router.post("/information/{item_id}/excerpt", response_model=NoticeExcerptSaved)
def save_notice_excerpt(item_id: str, payload: NoticeExcerptIn, db: Session = Depends(get_db)) -> NoticeExcerptSaved:
    row = save_signed_excerpt(db, item_id, payload.summary)
    return NoticeExcerptSaved(id=row.id, saved=True)


@router.patch("/sources/{source_id}", response_model=SourceOut)
def patch_source(source_id: str, payload: SourcePatch, db: Session = Depends(get_db)) -> SourceOut:
    return SourceOut(**to_source_out(update_source(db, source_id, payload)))


@router.delete("/sources/{source_id}", response_model=ActionOut)
def remove_source(source_id: str, db: Session = Depends(get_db)) -> ActionOut:
    delete_source(db, source_id)
    return ActionOut(status="deleted")


@router.post("/sources/{source_id}/fetch", response_model=RefreshOut)
def fetch_one_source(source_id: str, db: Session = Depends(get_db)) -> RefreshOut:
    source, inserted, updated = refresh_source(db, source_id)
    rows = list_information(db, category=None, query=None, include_hidden=True)
    items = [_information_out(db, item) for item in rows if item.row.source_id == source.id]
    return RefreshOut(
        source_id=source.id,
        status=source.last_status or "error",  # type: ignore[arg-type]
        error=source.last_error,
        inserted=inserted,
        updated=updated,
        items=items,
    )


@router.post("/information/search", response_model=SearchOut)
def search_public_information(payload: SearchIn, db: Session = Depends(get_db)) -> SearchOut:
    category, error, note, inserted, rows = search_information(db, payload.q, major=payload.major, role=payload.role)
    return SearchOut(
        category=category,  # type: ignore[arg-type]
        error=error,
        note=note,
        inserted=inserted,
        items=[_information_out(db, item) for item in rows],
    )


@router.get("/information", response_model=InformationList)
def read_information(
    category: str | None = None,
    q: str | None = None,
    include_hidden: bool = False,
    db: Session = Depends(get_db),
) -> InformationList:
    rows = list_information(db, category=category, query=q, include_hidden=include_hidden)
    return InformationList(items=[_information_out(db, item) for item in rows])


@router.delete("/information/{item_id}", response_model=ActionOut)
def remove_information(item_id: str, db: Session = Depends(get_db)) -> ActionOut:
    delete_information_item(db, item_id)
    return ActionOut(status="deleted")


@router.post("/information/{item_id}/feedback", response_model=InformationOut)
def give_feedback(item_id: str, payload: FeedbackIn, db: Session = Depends(get_db)) -> InformationOut:
    row = set_feedback(db, item_id, payload.action)
    source = db.get(InformationSource, row.source_id) if row.source_id else None
    score, components, route = rank_item(db, row, active_interests(db), source)
    return _information_out(
        db,
        RankedInformation(row, score, row.recommendation_reason or "", route, components.deadline_status),
    )


@router.get("/rank-weights", response_model=RankWeightsOut)
def read_rank_weights(db: Session = Depends(get_db)) -> RankWeightsOut:
    weights = load_weights(db)
    return RankWeightsOut(alpha=weights.alpha, beta=weights.beta, gamma=weights.gamma, delta=weights.delta)


@router.post("/rank-weights/reset", response_model=RankWeightsOut)
def restore_rank_weights(db: Session = Depends(get_db)) -> RankWeightsOut:
    weights = reset_weights(db)
    return RankWeightsOut(alpha=weights.alpha, beta=weights.beta, gamma=weights.gamma, delta=weights.delta)


@router.get("/competitions", response_model=CompetitionList)
def read_competitions(db: Session = Depends(get_db)) -> CompetitionList:
    items: list[CompetitionOut] = []
    for row in list_competitions(db):
        parent = db.get(InformationItem, row.information_item_id)
        items.append(
            CompetitionOut(
                id=row.id,
                information_item_id=row.information_item_id,
                name=row.name,
                organizer=row.organizer,
                contest_category=row.contest_category,
                level=row.level,
                majors=row.majors,
                eligibility=row.eligibility,
                registration_start=row.registration_start,
                registration_deadline=row.registration_deadline,
                event_start=row.event_start,
                event_end=row.event_end,
                location=row.location,
                participation_mode=row.participation_mode,
                official_url=row.official_url,
                source_name=row.source_name,
                source_url=row.source_url,
                summary=row.summary,
                field_status=list(row.field_status),
                feedback=parent.feedback if parent else None,  # type: ignore[arg-type]
            )
        )
    return CompetitionList(items=items)


@router.post("/competitions/{competition_id}/calendar-candidate", response_model=EventOut)
def competition_candidate(
    competition_id: str,
    payload: CalendarCandidateIn,
    db: Session = Depends(get_db),
) -> EventOut:
    return add_calendar_candidate(db, competition_id, payload.field)


@router.get("/papers", response_model=PaperList)
def read_papers(db: Session = Depends(get_db)) -> PaperList:
    items = []
    for row in list_papers(db):
        parent = db.get(InformationItem, row.information_item_id)
        items.append(
            PaperOut(
                id=row.id,
                information_item_id=row.information_item_id,
                title=row.title,
                authors=row.authors,
                abstract=row.abstract,
                chinese_summary=row.chinese_summary,
                published_at=row.published_at,
                direction=row.direction,
                url=row.url,
                recommendation_reason=row.recommendation_reason,
                arxiv_id=row.arxiv_id,
                feedback=parent.feedback if parent else None,  # type: ignore[arg-type]
            )
        )
    return PaperList(items=items)


@router.post("/papers/subscriptions", response_model=SourceOut)
def subscribe_papers(payload: SubscriptionIn, db: Session = Depends(get_db)) -> SourceOut:
    return SourceOut(**to_source_out(save_subscription(db, payload.search_query)))


def _message_out(row) -> MessageOut:
    raw = row.sources if isinstance(row.sources, dict) else {}
    items = raw.get("items") if isinstance(raw.get("items"), list) else []
    sources: list[SourceRef] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        source_type = item.get("source_type")
        source_id = item.get("source_id")
        title = item.get("title")
        url = item.get("url")
        if not isinstance(url, str) or not url.startswith(("http://", "https://")):
            continue
        if isinstance(source_type, str) and isinstance(source_id, str) and isinstance(title, str):
            sources.append(SourceRef(source_type=source_type, source_id=source_id, title=title, url=url))
    rejected_raw = raw.get("rejected_tools")
    rejected = [item for item in rejected_raw if isinstance(item, str)] if isinstance(rejected_raw, list) else []
    view = placement_view(row)
    return MessageOut(
        id=row.id,
        role=row.role,
        content=row.content,
        created_at=row.created_at,
        sources=sources,
        rejected_tools=rejected,
        placement=PlacementOut.model_validate(view) if view else None,
    )


def _assistant_reply(result: dict) -> AssistantReply:
    raw = result.get("placement")
    return AssistantReply(
        conversation_id=result["conversation_id"],
        message_id=result["message_id"],
        answer=result["answer"],
        sources=[SourceRef(**item) for item in result["sources"]],
        confirmations=[_confirmation(row) for row in result["confirmations"]],
        rejected_tools=result["rejected_tools"],
        available=result["available"],
        placement=PlacementOut.model_validate(raw) if isinstance(raw, dict) else None,
        timer=result.get("timer") if isinstance(result.get("timer"), dict) else None,
    )


def _confirmation(row) -> ConfirmationOut:
    return ConfirmationOut(
        id=row.id,
        action_type=row.action_type,
        payload=row.payload if isinstance(row.payload, dict) else {},
        status=row.status,
    )


@router.put("/model-key", response_model=ModelStatusOut)
def save_model_key(payload: ModelKeyIn, db: Session = Depends(get_db)) -> ModelStatusOut:
    remember_model_key(payload.api_key)
    return ModelStatusOut(**model_status(db))


@router.delete("/model-key", response_model=ModelStatusOut)
def delete_model_key(db: Session = Depends(get_db)) -> ModelStatusOut:
    remember_model_key(None)
    return ModelStatusOut(**model_status(db))


@router.get("/model/status", response_model=ModelStatusOut)
def read_model_status(db: Session = Depends(get_db)) -> ModelStatusOut:
    return ModelStatusOut(**model_status(db))


@router.post("/model/test", response_model=ModelTestOut)
def check_model(db: Session = Depends(get_db)) -> ModelTestOut:
    ok, message = test_model_connection(db)
    return ModelTestOut(ok=ok, message=message)


@router.post("/data/export")
def export_data(request: Request) -> Response:
    payload = build_export(request.app.state.settings)
    return Response(
        content=payload,
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="lifeos-export.zip"'},
    )


@router.post("/data/import", response_model=DataResult)
def import_data(request: Request, file: UploadFile = File(), db: Session = Depends(get_db)) -> DataResult:
    restore_export(request.app.state.settings, file.file)
    db.expire_all()
    try:
        resync_if_enabled(db)
    except SystemCalendarError as exc:
        raise ApiError(500, "internal_error", "数据库已经换成这份备份，系统日历没有同步过去。") from exc
    return DataResult(status="imported")


@router.post("/data/purge", response_model=DataResult)
def purge_data(request: Request, db: Session = Depends(get_db)) -> DataResult:
    clear_local_data(request.app.state.settings)
    db.expire_all()
    return DataResult(status="purged")


@router.get("/conversations", response_model=ConversationList)
def read_conversations(db: Session = Depends(get_db)) -> ConversationList:
    return ConversationList(
        items=[
            ConversationOut(id=row.id, title=row.title, created_at=row.created_at, updated_at=row.updated_at)
            for row in list_conversations(db)
        ]
    )


@router.post("/conversations", response_model=ConversationOut)
def open_conversation(payload: ConversationCreate, db: Session = Depends(get_db)) -> ConversationOut:
    row = create_conversation(db, payload.title)
    return ConversationOut(id=row.id, title=row.title, created_at=row.created_at, updated_at=row.updated_at)


@router.get("/conversations/{conversation_id}/messages", response_model=MessageList)
def read_conversation_messages(conversation_id: str, db: Session = Depends(get_db)) -> MessageList:
    return MessageList(
        items=[_message_out(row) for row in list_messages(db, conversation_id)],
        confirmations=[_confirmation(row) for row in list_pending_actions(db, conversation_id)],
    )


@router.post("/conversations/{conversation_id}/messages", response_model=AssistantReply)
def send_conversation_message(conversation_id: str, payload: MessageIn, db: Session = Depends(get_db)) -> AssistantReply:
    return _assistant_reply(post_message(db, conversation_id, payload.content))


@router.post("/conversations/{conversation_id}/attachments", response_model=AssistantReply)
async def send_conversation_attachment(
    conversation_id: str,
    request: Request,
    file: UploadFile = File(...),
    content: str = Form(""),
    db: Session = Depends(get_db),
) -> AssistantReply:
    conversation = db.get(Conversation, conversation_id)
    if conversation is None:
        raise ApiError(404, "not_found", "没有这个对话")
    data = await file.read()
    return _assistant_reply(reply_for_file(db, request.app.state.settings, conversation, content, file.filename or "", data))


@router.post("/assistant/placements/{message_id}", response_model=AssistantReply)
def decide_placement(message_id: str, payload: PlacementDecision, db: Session = Depends(get_db)) -> AssistantReply:
    return _assistant_reply(apply_placement(db, message_id, payload.choice, payload.choices))


@router.post("/assistant/confirmations/{action_id}", response_model=ConfirmationOut)
def decide_confirmation(action_id: str, payload: ConfirmationDecision, db: Session = Depends(get_db)) -> ConfirmationOut:
    return _confirmation(resolve_action(db, action_id, payload.decision))
