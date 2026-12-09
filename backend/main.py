import asyncio
import json
import logging
import math
from contextlib import asynccontextmanager
from datetime import UTC, datetime

import httpx
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel

from .chat import router as chat_router
from .config import Settings, settings
from .limits import ProviderLimit, RequestBodyLimit
from .sourcing import BomInput, BomResult, PartInput, bom_events, save_bom
from .workspace import WORKSPACE_COOKIE, WorkspaceDB, get_workspace, workspace_database


def create_app(config: Settings | None = None, transport: httpx.AsyncBaseTransport | None = None):
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.settings = config or Settings.from_env()
        app.state.supplier_slots = asyncio.Semaphore(8)
        app.state.claude_slots = asyncio.Semaphore(4)
        app.state.supplier_limit = ProviderLimit(app.state.settings.oem_requests_per_minute, "supplier lookup")
        app.state.claude_limit = ProviderLimit(app.state.settings.anthropic_requests_per_minute, "Claude")
        # The supplier authenticates in the query string, which HTTPX logs at INFO.
        for logger_name in ("httpx", "httpcore"):
            logging.getLogger(logger_name).setLevel(logging.WARNING)
        async with (workspace_database(app.state.settings) as pool,
                    httpx.AsyncClient(timeout=12, transport=transport) as http):
            app.state.workspace_pool = pool
            app.state.http = http
            yield

    app = FastAPI(title="OmniProcure API", lifespan=lifespan)
    app.add_middleware(RequestBodyLimit)
    app.include_router(chat_router)

    @app.middleware("http")
    async def protect_requests(request: Request, call_next):
        origin = request.headers.get("origin")
        if request.method not in ("GET", "HEAD", "OPTIONS") and origin and origin != settings(request).origin:
            return JSONResponse({"detail": "The request must come from the app origin."}, status_code=403)
        response = await call_next(request)
        token = getattr(request.state, "new_workspace_token", None)
        if token:
            response.set_cookie(WORKSPACE_COOKIE, token, httponly=True, samesite="lax",
                                secure=settings(request).origin.startswith("https://"), max_age=365 * 86400)
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/api/health")
    async def health():
        return {"status": "ok"}

    @app.get("/api/workspace", status_code=204)
    async def workspace(db: WorkspaceDB):
        pass

    @app.get("/api/dashboard")
    async def dashboard(db: WorkspaceDB):
        today = datetime.now(UTC).date().isoformat()
        alerts, parts, part_count, unread_count, api_calls = await asyncio.gather(
            db.rows("alerts", limit=5),
            db.rows("tracked_parts", limit=5),
            db.count("tracked_parts"),
            db.count("alerts", is_read=False),
            db.count("api_call_log", since=f"{today}T00:00:00.000000Z"),
        )
        return {"alerts": alerts, "parts": parts, "stats": {
            "tracked": part_count, "activeAlerts": unread_count, "apiCalls": api_calls,
        }}

    @app.get("/api/parts")
    async def get_parts(db: WorkspaceDB, offset: int = Query(default=0, ge=0)):
        return await db.rows("tracked_parts", limit=1000, offset=offset)

    @app.post("/api/parts", status_code=204)
    async def add_part(part: PartInput, db: WorkspaceDB):
        await db.insert("tracked_parts", {"mpn": part.mpn, "part_name": part.description or part.mpn,
                                         "quantity": part.qty}, skip_duplicate_part=True)

    @app.delete("/api/parts/{part_id}", status_code=204)
    async def delete_part(part_id: int, db: WorkspaceDB):
        await db.delete("tracked_parts", id=part_id)

    @app.delete("/api/parts", status_code=204)
    async def clear_parts(db: WorkspaceDB):
        await db.delete("tracked_parts")

    @app.get("/api/alerts")
    async def get_alerts(db: WorkspaceDB, limit: int = Query(default=1000, ge=1, le=1000),
                         offset: int = Query(default=0, ge=0), unread: bool = False):
        filters = {"is_read": False} if unread else {}
        return await db.rows("alerts", limit=limit, offset=offset, **filters)

    @app.patch("/api/alerts", status_code=204)
    async def mark_all_read(db: WorkspaceDB):
        await db.update_alert(True, is_read=False)

    @app.patch("/api/alerts/{alert_id}", status_code=204)
    async def set_alert_read(alert_id: int, state: ReadState, db: WorkspaceDB):
        await db.update_alert(state.is_read, id=alert_id)

    @app.delete("/api/alerts/{alert_id}", status_code=204)
    async def delete_alert(alert_id: int, db: WorkspaceDB):
        await db.delete("alerts", id=alert_id)

    @app.delete("/api/alerts", status_code=204)
    async def clear_alerts(db: WorkspaceDB):
        await db.delete("alerts")

    @app.get("/api/audit")
    async def audit(db: WorkspaceDB, action: str | None = Query(default=None, max_length=100),
                    mpn: str | None = Query(default=None, max_length=128),
                    limit: int = Query(default=100, ge=1, le=500), page: int = Query(default=1, ge=1)):
        filters = {"action": action} if action else {}
        rows, total = await asyncio.gather(
            db.rows("audit_trail",
                    limit=limit, offset=(page - 1) * limit, mpn_contains=mpn, **filters),
            db.count("audit_trail", mpn_contains=mpn, **filters),
        )
        return {"success": True, "events": rows, "total": total, "page": page,
                "limit": limit, "pages": math.ceil(total / limit)}

    @app.post("/api/bom")
    async def bom(request: Request, upload: BomInput):
        db = await get_workspace(request) if upload.save else None

        async def stream():
            try:
                async for event in bom_events(request, upload.raw):
                    if isinstance(event, BomResult):
                        if db:
                            await save_bom(db, upload, event)
                        event = {"type": "complete", **event.summary, "saved": db is not None}
                    yield f"data: {json.dumps(event)}\n\n"
            except HTTPException as exc:
                yield f"data: {json.dumps({'type': 'error', 'message': exc.detail})}\n\n"

        return StreamingResponse(stream(), media_type="text/event-stream",
                                 headers={"X-Accel-Buffering": "no"})

    return app


class ReadState(BaseModel):
    is_read: bool


app = create_app()
