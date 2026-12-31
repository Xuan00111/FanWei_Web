"""Explicit operator-only E9 V3 registration. Never called by startup or delivery."""
import argparse
import base64
from dataclasses import dataclass, field
import os
from pathlib import Path
import re
import stat
from urllib.parse import urlsplit

import httpx
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

from app.platform.e9 import FORM_CONTENT_TYPE, PushError, accepted_auth, parse_public_key, unique_fields
from app.platform.oa_login import origin


@dataclass(frozen=True)
class Registration:
    spk: str
    secrit: str = field(repr=False)


def register_application(client, oa_root: str, appid: str) -> Registration:
    """Register once only after operator approval; response values must stay private."""
    try:
        origin(oa_root)
        parts = urlsplit(oa_root)
        if parts.query or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", appid):
            raise ValueError("invalid parameters")
    except ValueError:
        raise PushError("请核对 OA HTTPS 根地址和 appid") from None

    # V3: submit a client RSA public key; the returned service SPK is used to
    # encrypt secrit when applying for a token. Do not reuse SSO credentials.
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    cpk = base64.b64encode(key.public_key().public_bytes(
        serialization.Encoding.DER,
        serialization.PublicFormat.SubjectPublicKeyInfo,
    )).decode("ascii")
    try:
        response = client.post(oa_root.rstrip("/") + "/api/ec/dev/auth/regist",
                               headers={"appid": appid, "cpk": cpk, "Content-Type": FORM_CONTENT_TYPE})
        response.raise_for_status()
        body = response.json(object_pairs_hook=unique_fields)
    except (httpx.HTTPError, ValueError, TypeError):
        raise PushError("OA 注册结果未知，请先查 OA 端记录，不要自动重试") from None
    if not accepted_auth(body):
        raise PushError("OA 未确认注册成功，请核对应用授权")
    secret, spk = body.get("secrit"), body.get("spk")
    # The published V3 protocol names secrit. Optional corrected spelling must
    # agree. Reject unsafe environment-file characters rather than guessing.
    if (not isinstance(secret, str) or not re.fullmatch(r"[A-Za-z0-9._~+/=-]{1,256}", secret)
            or ("secret" in body and body["secret"] != secret)
            or not isinstance(spk, str)):
        raise PushError("OA 注册响应格式不符，请核对 secrit 和 spk")
    parse_public_key(spk)
    return Registration(spk, secret)


def private_output(path: Path) -> Path:
    """Require an operator-owned private directory outside all Git checkouts."""
    if os.name != "posix":
        raise PushError("请在受控 Linux 环境执行注册工具")
    parent = path.expanduser().parent.resolve(strict=True)
    info = parent.stat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o077:
        raise PushError("凭据输出目录必须归当前操作人员所有且权限为 0700")
    if any((p / ".git").exists() for p in (parent, *parent.parents)):
        raise PushError("注册凭据不可保存到 Git 仓库中")
    return parent / path.name


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", required=True, help="已核验的 OA HTTPS 根地址")
    parser.add_argument("--appid", required=True)
    parser.add_argument("--output", required=True, type=Path, help="仓库外私有目录中的新 env 文件")
    parser.add_argument("--confirm-registration", action="store_true",
                        help="确认 OA 管理员允许注册，且同名应用不会被意外覆盖")
    args = parser.parse_args(argv)
    if not args.confirm_registration:
        parser.error("需要明确确认注册操作；不得覆盖已有应用")
    try:
        out = private_output(args.output)
        fd = os.open(out, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="ascii") as handle:
            with httpx.Client(timeout=6, follow_redirects=False, trust_env=False) as client:
                result = register_application(client, args.url, args.appid)
            handle.write(f"OA_E9_SPK={result.spk}\nOA_E9_SECRET={result.secrit}\n")
            handle.flush()
            os.fsync(handle.fileno())
    except (OSError, PushError):
        # Registration may have succeeded even if the response/write failed.
        # Never retry or print raw exceptions/responses/credentials.
        parser.exit(1, "注册未完成确认；请先核对本地输出与 OA 端记录，再决定后续操作。\n")
    print("注册响应已保存到新私有文件；未修改服务配置，也未发送消息。")


if __name__ == "__main__":
    main()
