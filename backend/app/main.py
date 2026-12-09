from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api import router
from app.config import Settings, load_settings
from app.db.base import make_engine, make_session_factory
from app.errors import register_error_handlers
from app.migrate import upgrade_database
from app.scheduler import start_scheduler
from app.security import LoopbackCorsMiddleware, SessionTokenMiddleware


def create_app(settings: Settings | None = None) -> FastAPI:
    resolved = settings or load_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        upgrade_database(resolved)
        engine = make_engine(resolved)
        app.state.engine = engine
        app.state.session_factory = make_session_factory(engine)
        scheduler = None
        try:
            scheduler = start_scheduler(engine, app.state.session_factory)
            app.state.scheduler = scheduler
            yield
        finally:
            if scheduler is not None and scheduler.running:
                scheduler.shutdown(wait=True)
            engine.dispose()

    app = FastAPI(title="LifeOS", lifespan=lifespan)
    app.state.settings = resolved
    app.add_middleware(SessionTokenMiddleware)
    app.add_middleware(LoopbackCorsMiddleware)
    register_error_handlers(app)
    app.include_router(router)

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    return app
