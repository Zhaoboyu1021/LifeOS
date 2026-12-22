from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from apscheduler.jobstores.sqlalchemy import SQLAlchemyJobStore
from apscheduler.schedulers.background import BackgroundScheduler
from sqlalchemy import select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.errors import ApiError
from app.ai.briefing import store_briefing
from app.information import refresh_due
from app.models import JobLog, ScheduledJob, utcnow
from app.ranking import notify_confirmed_deadlines
from app.reminders import deliver_due
from app.schemas import JobLogOut, JobOut

JOB_ID = "scan_due"
JOB_NAME = "扫描到期提醒"
FETCH_ID = "fetch_sources"
FETCH_NAME = "采集已启用的信息源"
BRIEFING_ID = "daily_briefing"
BRIEFING_NAME = "生成本地每日简报"
_factory: sessionmaker | None = None


def configure(factory: sessionmaker) -> None:
    global _factory
    _factory = factory


def _record(db: Session, job_id: str, name: str, status: str, started: datetime, message: str | None) -> None:
    finished = utcnow()
    if job_id == JOB_ID:
        gap = timedelta(seconds=30)
    elif job_id == BRIEFING_ID:
        gap = timedelta(hours=24)
    else:
        gap = timedelta(minutes=15)
    row = db.get(ScheduledJob, job_id)
    if row is None:
        row = ScheduledJob(id=job_id, name=name, status=status, last_run_at=finished, next_run_at=None)
        db.add(row)
    else:
        row.status = status
        row.last_run_at = finished
        row.next_run_at = finished + gap
    db.add(
        JobLog(
            id=str(uuid4()),
            job_id=job_id,
            started_at=started,
            finished_at=finished,
            status=status,
            message=message,
        )
    )
    db.commit()


def list_jobs(db: Session) -> list[JobOut]:
    rows = db.scalars(select(ScheduledJob).order_by(ScheduledJob.id)).all()
    return [
        JobOut(
            id=row.id,
            name=row.name,
            status=row.status,
            last_run_at=row.last_run_at,
            next_run_at=row.next_run_at,
        )
        for row in rows
    ]


def list_logs(db: Session, job_id: str) -> list[JobLogOut]:
    if db.get(ScheduledJob, job_id) is None:
        raise ApiError(404, "not_found", "没有这个任务")
    rows = db.scalars(
        select(JobLog).where(JobLog.job_id == job_id).order_by(JobLog.started_at.desc()).limit(20)
    ).all()
    return [
        JobLogOut(
            id=row.id,
            started_at=row.started_at,
            finished_at=row.finished_at,
            status=row.status,
            message=row.message,
        )
        for row in rows
    ]


def run_job(job_id: str) -> None:
    if job_id == JOB_ID:
        scan_due()
        return
    if job_id == FETCH_ID:
        fetch_sources()
        return
    if job_id == BRIEFING_ID:
        write_briefing()
        return
    raise ApiError(404, "not_found", "没有这个任务")


def scan_due() -> None:
    factory = _factory
    if factory is None:
        return
    db = factory()
    started = datetime.now(timezone.utc)
    try:
        deliver_due(db)
        notify_confirmed_deadlines(db)
        _record(db, JOB_ID, JOB_NAME, "ok", started, None)
    except Exception as exc:
        db.rollback()
        _record(db, JOB_ID, JOB_NAME, "error", started, str(exc)[:500])
    finally:
        db.close()


def ensure_job_row(factory: sessionmaker) -> None:
    db = factory()
    try:
        for job_id, name in ((JOB_ID, JOB_NAME), (FETCH_ID, FETCH_NAME), (BRIEFING_ID, BRIEFING_NAME)):
            if db.get(ScheduledJob, job_id) is None:
                db.add(
                    ScheduledJob(
                        id=job_id,
                        name=name,
                        status="scheduled",
                        next_run_at=datetime.now(timezone.utc),
                        last_run_at=None,
                    )
                )
        db.commit()
    finally:
        db.close()


def fetch_sources() -> None:
    factory = _factory
    if factory is None:
        return
    db = factory()
    started = datetime.now(timezone.utc)
    try:
        message = refresh_due(db)
        _record(db, FETCH_ID, FETCH_NAME, "ok", started, message)
    except Exception as exc:
        db.rollback()
        _record(db, FETCH_ID, FETCH_NAME, "error", started, str(exc)[:500])
    finally:
        db.close()


def write_briefing() -> None:
    factory = _factory
    if factory is None:
        return
    db = factory()
    started = datetime.now(timezone.utc)
    try:
        message = store_briefing(db)
        _record(db, BRIEFING_ID, BRIEFING_NAME, "ok", started, message)
    except Exception as exc:
        db.rollback()
        _record(db, BRIEFING_ID, BRIEFING_NAME, "error", started, str(exc)[:500])
    finally:
        db.close()


def start_scheduler(engine: Engine, factory: sessionmaker) -> BackgroundScheduler:
    configure(factory)
    ensure_job_row(factory)
    logging.getLogger("apscheduler").setLevel(logging.WARNING)
    scheduler = BackgroundScheduler(
        jobstores={"default": SQLAlchemyJobStore(engine=engine)},
        job_defaults={"coalesce": True, "max_instances": 1, "misfire_grace_time": 3600},
        timezone=timezone.utc,
    )
    scheduler.add_job(
        "app.scheduler:scan_due",
        trigger="interval",
        seconds=30,
        id=JOB_ID,
        replace_existing=True,
        next_run_time=datetime.now(timezone.utc),
    )
    scheduler.add_job(
        "app.scheduler:fetch_sources",
        trigger="interval",
        minutes=15,
        id=FETCH_ID,
        replace_existing=True,
        next_run_time=datetime.now(timezone.utc) + timedelta(minutes=15),
    )
    scheduler.add_job(
        "app.scheduler:write_briefing",
        trigger="interval",
        hours=24,
        id=BRIEFING_ID,
        replace_existing=True,
        next_run_time=datetime.now(timezone.utc) + timedelta(hours=24),
    )
    scheduler.start()
    return scheduler
