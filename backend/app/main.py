import asyncio
from contextlib import asynccontextmanager
import logging
import os

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm.exc import StaleDataError

from . import assessment, auth, organization, results, talent, ninebox
from .box_defaults import initialize_boxes
from .config import settings
from .db import Base, SessionLocal, engine, identifier
from .delivery import cycle_once
from .models import User
from .seed import seed

logger = logging.getLogger(__name__)

async def scheduler(stop: asyncio.Event):
    while not stop.is_set():
        try:
            await asyncio.to_thread(cycle_once)
        except Exception:
            logger.exception("Delivery worker iteration failed")
        try:
            await asyncio.wait_for(stop.wait(), timeout=3)
        except TimeoutError:
            pass

@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(engine)
    bootstrap = os.getenv("BOOTSTRAP_ADMIN_ID", "").strip()
    with SessionLocal.begin() as db:
        initialize_boxes(db, settings.demo)
        if settings.demo:
            seed(db)
        elif bootstrap and not db.scalar(select(User.id).where(User.role == "admin")):
            db.add(User(id=bootstrap, name="平台管理员", department="系统管理", role="admin"))
    stop = asyncio.Event()
    worker = asyncio.create_task(scheduler(stop))
    try:
        yield
    finally:
        stop.set()
        await worker

app = FastAPI(title="360° 测评系统 API", version="0.2.0", lifespan=lifespan,
    docs_url="/api/docs" if settings.demo else None, openapi_url="/api/openapi.json" if settings.demo else None)
for module in (auth, organization, assessment, results, talent, ninebox):
    app.include_router(module.router, prefix="/api")

@app.get("/api/health")
def health():
    return {"status": "ok"}

@app.middleware("http")
async def request_id(request: Request, call_next):
    request.state.request_id = identifier()
    response = await call_next(request)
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

@app.exception_handler(OperationalError)
async def temporary_unavailable(request, _):
    return failure(request, 503, "数据库暂时无法写入，请稍后重试")
