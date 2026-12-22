import asyncio
from contextlib import asynccontextmanager
import logging
import os

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy import inspect, select
from sqlalchemy.exc import IntegrityError, OperationalError, TimeoutError as PoolTimeout
from sqlalchemy.orm.exc import StaleDataError

from app.assessment import api as assessment, catalog
from app.scoring import api as scoring
from app.platform import auth, organization, officers, inbox, workspace
from app.reports import api as reports, analysis, development, grants, reader_plans, templates
from app.talent import performance, ninebox
from app.talent.box_defaults import initialize_boxes
from app.core.config import settings
from app.core.db import Base, SessionLocal, engine, identifier
from app.platform.delivery import cycle_once
from app.platform.roster_sync import daily_sync
from app.core.models import User
if not settings.internal:
    from app.demo.seed import seed

logger = logging.getLogger(__name__)

async def scheduler(stop: asyncio.Event, run=cycle_once, interval=3):
    while not stop.is_set():
        try:
            await asyncio.to_thread(run)
        except Exception:
            logger.error("Background iteration failed: %s", run.__name__)
        try:
            await asyncio.wait_for(stop.wait(), timeout=interval)
        except TimeoutError:
            pass

@asynccontextmanager
async def lifespan(application: FastAPI):
    if settings.internal:
        accounts.check_installation(engine)
    elif inspect(engine).has_table("internal_installation"):
        raise RuntimeError("内部版专用数据库，不能用于其他版本")
    Base.metadata.create_all(engine)
    bootstrap = os.getenv("BOOTSTRAP_ADMIN_ID", "").strip()
    with SessionLocal.begin() as db:
        initialize_boxes(db, settings.demo)
        if settings.demo:
            seed(db)
        elif not settings.internal and bootstrap and not db.scalar(select(User.id).where(User.role == "admin")):
            db.add(User(id=bootstrap, name="平台管理员", department="系统管理", role="admin"))
    stop = asyncio.Event()
    worker = asyncio.create_task(scheduler(stop))
    sync = asyncio.create_task(scheduler(stop, daily_sync, 60))
    try:
        yield
    finally:
        stop.set()
        await asyncio.gather(worker, sync)

app = FastAPI(title="360° 测评系统 API", version="0.2.0", lifespan=lifespan,
    docs_url="/api/docs" if settings.demo else None, openapi_url="/api/openapi.json" if settings.demo else None)
for module in (auth, organization, assessment, scoring, grants, workspace, development, templates,
               reports, performance, ninebox, officers, catalog, inbox, reader_plans, analysis):
    app.include_router(module.router, prefix="/api")

if settings.internal:
    from app.platform import accounts, account_api
    app.include_router(account_api.router, prefix="/api")

@app.get("/api/health")
def health():
    return {"status": "ok"}

@app.middleware("http")
async def request_id(request: Request, call_next):
    request.state.request_id = identifier()
    if settings.internal and request.method not in ("GET", "HEAD", "OPTIONS"):
        if request.headers.get("origin", settings.public_url) != settings.public_url:
            return failure(request, 403, "请求来源不匹配")
    response = await call_next(request)
    if settings.internal:
        response.headers["Cache-Control"] = "no-store"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Request-ID"] = request.state.request_id
    return response


def failure(request, status, message, details=None, headers=None):
    codes = {400: "INVALID_INPUT", 401: "LOGIN_REQUIRED", 403: "FORBIDDEN", 404: "NOT_FOUND",
             409: "CONFLICT", 422: "VALIDATION_ERROR", 428: "REVISION_REQUIRED",
             502: "UPSTREAM_ERROR", 503: "UNAVAILABLE"}
    return JSONResponse({"code": codes.get(status, "REQUEST_FAILED"), "message": message,
                         "request_id": request.state.request_id, "details": details or [],
                         "detail": details or message}, status_code=status, headers=headers)


@app.exception_handler(HTTPException)
async def http_error(request: Request, error: HTTPException):
    return failure(request, error.status_code, error.detail, headers=error.headers)


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, error: RequestValidationError):
    # Don't echo potentially private input values in validation responses.
    issues = [{"loc": list(item["loc"]), "msg": item["msg"], "type": item["type"]} for item in error.errors()]
    return failure(request, 422, "请检查请求参数", issues)


@app.exception_handler(IntegrityError)
@app.exception_handler(StaleDataError)
async def conflict(request, _):
    return failure(request, 409, "记录已更新或重复，请刷新后重试")

@app.exception_handler(PoolTimeout)
@app.exception_handler(OperationalError)
async def temporary_unavailable(request, _):
    return failure(request, 503, "数据库暂时无法写入，请稍后重试")
