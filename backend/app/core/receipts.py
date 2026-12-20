"""Deduplicate short mutation receipts in the business transaction."""
import hashlib
import json
from typing import Annotated

from fastapi import Header, HTTPException
from sqlalchemy import JSON
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, timestamp

RetryKey = Annotated[str | None, Header(alias="Idempotency-Key", min_length=1, max_length=128)]


class Receipt(Base):
    __tablename__ = "operation_receipts"
    id: Mapped[str] = mapped_column(primary_key=True)
    fingerprint: Mapped[str]
    result: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[str] = mapped_column(default=timestamp)


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


class Operation:
    def __init__(self, db, actor, key, *arguments):
        self.db = db
        self.previous = None
        self.id = digest([actor.id, key]) if key else None
        if not self.id:
            return
        self.fingerprint = digest(arguments)
        saved = db.get(Receipt, self.id)
        if saved:
            if saved.fingerprint != self.fingerprint:
                raise HTTPException(409, "同一幂等键不能对应不同操作或参数")
            self.previous = saved.result["value"]

    def commit(self, result):
        if self.id:
            self.db.add(Receipt(id=self.id, fingerprint=self.fingerprint, result={"value": result}))
        self.db.commit()
        return result
