import os
from collections.abc import Generator
from datetime import datetime, timezone
from uuid import uuid4

from anyio import CapacityLimiter
from anyio.lowlevel import RunVar
from fastapi import Depends
from sqlalchemy import create_engine, event
from sqlalchemy.engine import URL
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from app.core.config import settings

def identifier() -> str:
    return uuid4().hex

def timestamp() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")

database_url = settings.database_url
if os.getenv("DATABASE_HOST"):
    database_url = URL.create("postgresql+psycopg", username=os.environ["DATABASE_USER"],
        password=os.environ["POSTGRES_PASSWORD"], host=os.environ["DATABASE_HOST"],
        database=os.environ["DATABASE_NAME"])
engine = create_engine(database_url, pool_pre_ping=True)
if engine.dialect.name == "sqlite":
    @event.listens_for(engine, "connect")
    def sqlite_settings(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("PRAGMA busy_timeout=5000")
        connection.execute("PRAGMA journal_mode=WAL")

SessionLocal = sessionmaker(engine, expire_on_commit=False)

class Base(DeclarativeBase):
    pass

# Queue before entering the sync thread pool. Leave three of the default
# 15 connections available to delivery and roster workers.
_request_slots = RunVar("database_request_slots")


async def request_slot():
    slots = _request_slots.get(None)
    if slots is None:
        slots = CapacityLimiter(12)
        _request_slots.set(slots)
    async with slots:
        yield


def database(_slot=Depends(request_slot)) -> Generator[Session, None, None]:
    with SessionLocal() as db:
        yield db
