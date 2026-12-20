"""Local synthetic API burst + SQLite backup/restore. Run as a separate process."""
import argparse
import asyncio
from contextlib import closing
from math import ceil
import os
from pathlib import Path
import sqlite3
import tempfile
from time import perf_counter

import httpx


def verify_backup(source, folder):
    with closing(sqlite3.connect(source)) as live, \
            closing(sqlite3.connect(folder / "backup.db")) as backup, \
            closing(sqlite3.connect(folder / "restore.db")) as restored:
        live.backup(backup)
        backup.backup(restored)
        if (restored.execute("PRAGMA integrity_check").fetchone() != ("ok",)
                or restored.execute("PRAGMA foreign_key_check").fetchall()
                or list(live.iterdump()) != list(restored.iterdump())):
            raise RuntimeError("恢复校验失败")
        print("SQLite 恢复通过，完整性、外键和全库逻辑内容一致")


async def exercise(count, parallel):
    from app.main import app
    from app.core.db import Base, engine, SessionLocal
    from app.core.models import User, Participant, Project, QuestionBank, Task, Report, Delivery
    from app.core.schemas import Question, Rules
    from sqlalchemy import select

    Base.metadata.create_all(engine)
    users = [f"mock-{i}" for i in range(count)]
    items = [Question(id=f"q{i}", prompt=f"模拟题 {i}", dimension=f"能力{i % 10}").model_dump(mode="json")
             for i in range(85)]
    with SessionLocal.begin() as db:
        db.add_all(User(id=u, name=u, department="模拟部门") for u in users)
        db.add(User(id="reviewer", name="模拟审核人", department="模拟部门", role="hr"))
        db.add(QuestionBank(id="bank", version=1, name="演练题本", items=items))
        db.flush()
        db.add(Project(id="drill", name="演练", status="active", bank_id="bank", rules=Rules(min_seconds=0).model_dump()))
        db.flush()
        for u in users:
            db.add(Participant(project_id="drill", subject_id=u, review="approved"))
            db.add(Task(id=u, project_id="drill", subject_id=u, rater_id=u, relation="self"))
        db.add(Report(project_id="drill", subject_id=users[0], version=1, source="sample",
                      content={"summary": "模拟草稿"}, score={}, status="draft"))

    gate = asyncio.Semaphore(parallel)
    times = {"加载": [], "暂存": [], "交卷": []}

    async def submit(uid):
        async with gate, httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://local") as client:
            async def call(stage, method, path, **params):
                t = perf_counter()
                res = await client.request(method, "/api" + path, **params)
                if not res.is_success:
                    raise RuntimeError(f"{stage} HTTP {res.status_code}")
                if stage in times:
                    times[stage].append((perf_counter() - t) * 1000)
                return res.json()

            await call("登录", "POST", "/auth/demo/" + uid)
            path = "/tasks/" + uid
            task = await call("加载", "GET", path)
            body = dict(attempt=task["attempt"], revision=task["revision"], answers={"q0": 1}, submit=False)
            draft = await call("暂存", "PUT", path + "/answers", json=body)
            body.update(revision=draft["revision"], answers={f"q{i}": 1 + i % 5 for i in range(85)}, submit=True)
            headers = {"Idempotency-Key": "submit-" + uid}
            receipt = await call("交卷", "PUT", path + "/answers", json=body, headers=headers)
            repeat = await call("重试", "PUT", path + "/answers", json=body, headers=headers)
            if receipt != repeat or receipt["answered_count"] != 85 or receipt["status"] != "submitted":
                raise RuntimeError("答卷或重试结果异常")
            return receipt["receipt_id"]

    start = perf_counter()
    results = await asyncio.gather(*(submit(uid) for uid in users), return_exceptions=True)
    for result in results:
        if isinstance(result, Exception):
            raise result
    with SessionLocal() as db:
        if (len(set(results)) != count or set(results) != set(db.scalars(
                select(Delivery.id).where(Delivery.kind == "task_complete")))):
            raise RuntimeError("办结事件与答卷不一致")
    print(f"{count} 人，每份 85 题，最多 {parallel} 人并发，交卷重试一致，用时 {perf_counter()-start:.2f}s")
    for stage, values in times.items():
        print(f"{stage} p95 {sorted(values)[ceil(.95*len(values))-1]:.0f} ms")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--users", type=int, default=100)
    parser.add_argument("--parallel", type=int, default=10)
    args = parser.parse_args()
    if not 1 <= args.parallel <= args.users <= 500:
        parser.error("要求 1 ≤ 并发数 ≤ 人数 ≤ 500")
    with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as name:
        folder = Path(name)
        source = folder / "live.db"
        os.environ.pop("DATABASE_HOST", None)
        os.environ.update(DATABASE_URL="sqlite:///" + source.as_posix(), DEMO_MODE="true", COOKIE_SECURE="false",
                          OA_ROSTER_URL="", OA_DAILY_SYNC="false", OA_DELIVERY_URL="", AI_ENABLED="false")
        from app.core.db import engine
        try:
            asyncio.run(exercise(args.users, args.parallel))
            verify_backup(source, folder)
        finally:
            engine.dispose()
