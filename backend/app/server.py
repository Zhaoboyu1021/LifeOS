from __future__ import annotations

import asyncio

import uvicorn

from app.config import load_settings
from app.main import create_app


async def _serve() -> None:
    settings = load_settings()
    app = create_app(settings)
    config = uvicorn.Config(
        app,
        host=settings.host,
        port=0,
        access_log=False,
        log_level="info",
    )
    server = uvicorn.Server(config)
    task = asyncio.create_task(server.serve())
    for _ in range(200):
        sockets = getattr(server, "servers", None)
        if server.started and sockets:
            sock = sockets[0].sockets[0]
            host, port = sock.getsockname()[:2]
            print(f"LIFEOS_READY port={port}", flush=True)
            if host not in {"127.0.0.1", "::1"}:
                server.should_exit = True
                raise RuntimeError("refusing to listen outside loopback")
            break
        await asyncio.sleep(0.05)
    else:
        server.should_exit = True
        raise RuntimeError("backend did not bind a port")
    await task


def serve() -> None:
    asyncio.run(_serve())
