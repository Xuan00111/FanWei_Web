import asyncio
from contextlib import asynccontextmanager
import logging
import os

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm.exc import StaleDataError

from . import assessment, auth, organization, scoring, results, talent, ninebox
from .box_defaults import initialize_boxes
from .config import settings
from .db import Base, SessionLocal, engine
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

app = FastAPI(title="360° 测评系统 API", version="0.1.0", lifespan=lifespan,
    docs_url="/api/docs" if settings.demo else None, openapi_url="/api/openapi.json" if settings.demo else None)
for module in (auth, organization, assessment, scoring, results, talent, ninebox):
    app.include_router(module.router, prefix="/api")

@app.get("/api/health")
def health():
    return {"status": "ok"}

@app.exception_handler(IntegrityError)
@app.exception_handler(StaleDataError)
async def conflict(_, __):
    return JSONResponse({"detail": "记录已更新或重复，请刷新后重试"}, status_code=409)

@app.exception_handler(OperationalError)
async def temporary_unavailable(_, __):
    return JSONResponse({"detail": "数据库暂时无法写入，请稍后重试"}, status_code=503)
