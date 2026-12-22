"""One-time internal provisioning. Invoked only by an operator with database access."""
import argparse
from pathlib import Path
import sys

from fastapi import HTTPException
from pydantic import TypeAdapter, ValidationError
from sqlalchemy import inspect, select

from app.core.db import Base, SessionLocal, engine
from app.core.schemas import RosterItem, Role
from app.core.models import EmployeeProfile, User
from app.core.common import audit
from app.main import app  # register the complete application schema
from app.platform import accounts as ac
from app.platform.roster_sync import apply_rows


class InitialUser(RosterItem):
    role: Role = "employee"


def initialize(raw):
    ac.check_config()
    try:
        rows = TypeAdapter(list[InitialUser]).validate_json(raw)
    except ValidationError as exc:
        line = exc.errors()[0]["loc"]
        raise RuntimeError(f"初始化名册格式错误，请核对 {line}") from None
    admins = [row for row in rows if row.role == "admin" and row.active]
    if len(admins) != 1:
        raise RuntimeError("初始化名册需指定且仅指定一名在职超级管理员")
    with engine.begin() as connection:
        if connection.dialect.name == "sqlite":
            connection.exec_driver_sql("BEGIN IMMEDIATE")
        if inspect(connection).get_table_names():
            raise RuntimeError("初始化要求独立空库，已有数据不会被覆盖")
        Base.metadata.create_all(connection)
        with SessionLocal(bind=connection) as db, db.begin():
            apply_rows(db, rows, "system:setup", {})
            for row in rows:
                if row.active:
                    db.get(User, row.id).role = row.role
                audit(db, "system:setup", "初始权限", row.id, row.role if row.active else "employee")
            db.add(ac.Installation(id=1, first_admin=admins[0].id))
            audit(db, "system:setup", "初始化内部版", "internal", f"核准 {len(rows)} 份人员档案，尚未开放登录")
    return len(rows)


def bootstrap(recover=None):
    ac.check_installation(engine)
    with SessionLocal.begin() as db:
        ac.lock_directory(db)
        uid = ac.lookup(db, recover) if recover and "@" not in recover else db.get(ac.Installation, 1).first_admin
        if recover and (not uid or "@" in recover):
            raise RuntimeError("请核对管理员工号")
        account = ac.locked_account(db, uid)
        user = db.get(User, uid)
        active_admin = db.scalar(select(User.id).join(ac.Account).where(
            User.role == "admin", User.active.is_(True), ac.Account.disabled.is_(False),
            ac.Account.password_hash.is_not(None)))
        if not recover and active_admin:
            return None
        if not user or not user.active or user.role != "admin" or not account or account.disabled:
            raise RuntimeError("仅限核准的在职超级管理员")
        purpose = "reset" if account.password_hash else "activate"
        code, _, _ = ac.issue(db, user, account, purpose, False, "system:console")
        return db.get(EmployeeProfile, uid).employee_no, purpose, code


def show_code(recover=None):
    if not sys.stdout.isatty():
        raise RuntimeError("只允许在交互终端显示一次性凭证，请勿重定向输出")
    ticket = bootstrap(recover)
    if ticket:
        number, purpose, code = ticket
        print(f"\n请由首位管理员本人完成{ac.PURPOSES[purpose]}。工号 {number}\n"
              f"一次性{'激活' if purpose == 'activate' else '重置'}码  {code}  （15 分钟有效）\n"
              "请勿转发、截图或保存此码。重新签发会使旧码失效。\n", flush=True)
    elif not recover:
        print("已有在职超级管理员，请使用本人账号登录。", flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--init", type=Path, help="仅首次使用，私有名册 JSON 路径")
    parser.add_argument("--init-only", action="store_true", help="仅建立档案，不签发任何凭证")
    parser.add_argument("--recover-admin", metavar="NO", help="核实管理员身份后在控制台签发重置码")
    opts = parser.parse_args()
    if opts.init:
        raw = sys.stdin.buffer.read() if opts.init == Path("-") else opts.init.read_bytes()
        print(f"已建立 {initialize(raw)} 份人员档案，未发送邮件。")
    if opts.init_only:
        return
    show_code(opts.recover_admin)


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, HTTPException) as exc:
        sys.exit(str(exc))
