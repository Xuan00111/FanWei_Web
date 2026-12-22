"""Offline update for a verified Sendex360-Ubuntu-1bbdc2f installation only."""
import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

SRC = Path(__file__).resolve().parent
SITE = Path("/www/wwwroot/assess")
OPS = Path("/opt/sendex360")
SERVICE = "sendex360.service"
PARTS = ("api/app", "api/VERSION", "web")


def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def manifest(path):
    return {name: digest for digest, name in (
        line.split("  ", 1) for line in path.read_text(encoding="utf-8").splitlines() if line)}


def fingerprint(root):
    result = {}
    for key in PARTS:
        base = root / key
        require(base.exists() and not base.is_symlink(), f"缺少目录或路径为软链接 {key}")
        for item in ([base] if base.is_file() else base.rglob("*")):
            require(not item.is_symlink(), "升级范围中存在软链接")
            if item.is_dir():
                continue
            require(item.is_file(), "升级范围中存在非常规文件")
            result[item.relative_to(root).as_posix()] = hashlib.sha256(item.read_bytes()).hexdigest()
    return result


def verify(source, site, rollback):
    expected = manifest(source / "SHA256SUMS")
    for name, digest in expected.items():
        require(hashlib.sha256((source / name).read_bytes()).hexdigest() == digest, "升级包校验失败")
    new = {name: digest for name, digest in expected.items()
           if name == "api/VERSION" or name.startswith(("api/app/", "web/"))}
    old = manifest(source / "BASE.sha256")
    require(fingerprint(source) == new, "升级文件集合不匹配")
    require(fingerprint(site) == (new if rollback else old),
            "线上版本与基线不一致或存在本地修改，请核对，未覆盖任何文件")
    return new if rollback else old, old if rollback else new


def stage(source, folder):
    (folder / "api").mkdir(parents=True)
    for name in PARTS:
        src, dst = source / name, folder / name
        if src.is_dir():
            shutil.copytree(src, dst)
        else:
            shutil.copy2(src, dst)


def systemctl(verb):
    subprocess.run(["systemctl", verb, SERVICE], check=True, timeout=90)


def healthy():
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    for _ in range(40):
        try:
            with opener.open("http://127.0.0.1:8000/api/health", timeout=2) as response:
                if response.status == 200 and b'"ok"' in response.read(1024):
                    return
        except OSError:
            pass
        time.sleep(1)
    raise RuntimeError("健康检查失败")


def swap(site, staged, backup, control, check):
    (backup / "api").mkdir(parents=True)
    moves = []
    control("stop")
    try:
        for name in PARTS:
            for src, dst in ((site / name, backup / name), (staged / name, site / name)):
                src.rename(dst)
                moves.append((src, dst))
        control("start")
        check()
    except BaseException:
        control("stop")
        for src, dst in reversed(moves):
            dst.rename(src)
        control("start")
        check()
        raise


def main():
    parser = argparse.ArgumentParser()
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument("--apply", action="store_true")
    actions.add_argument("--rollback", metavar="BACKUP_NAME")
    args = parser.parse_args()
    require(sys.platform == "linux" and os.geteuid() == 0, "仅供 Ubuntu 服务器维护人员以 root 运行")
    import fcntl
    require(SITE.resolve() == SITE and OPS.resolve() == OPS and (SITE/"api").resolve() == SITE/"api",
            "站点路径不符合标准安装目录")
    lock = (OPS / "update.lock").open("a")
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    python = OPS / "venv/bin/python"
    require(python.exists() and Path("/etc/sendex360/service.env").is_file(), "请核对运行环境和服务配置")
    require(all((SITE / key).stat().st_dev == OPS.stat().st_dev for key in PARTS), "请使用同一文件系统")
    current, desired = verify(SRC, SITE, bool(args.rollback))
    source = SRC
    if args.rollback:
        require(Path(args.rollback).name == args.rollback and args.rollback.startswith("backup-"),
                "回退目录名称不正确")
        source = OPS / args.rollback
        require(source.resolve() == source and fingerprint(source) == desired, "备份不匹配")
    systemctl("is-active")
    healthy()
    subprocess.run([str(python), "-B", "-m", "pip", "check"], check=True)
    print("基线、运行依赖和健康检查通过。")
    if not args.apply and not args.rollback:
        print("仅预检，未切换版本。")
        return
    work = Path(tempfile.mkdtemp(prefix="backup-", dir=OPS))
    print("本次切换前的版本备份目录", work.name, flush=True)
    staged = work / "stage"
    stage(source, staged)
    require(fingerprint(staged) == desired and fingerprint(SITE) == current, "切换前文件校验失败")
    for path in staged.rglob("*"):
        path.chmod(0o755 if path.is_dir() else 0o644)
    swap(SITE, staged, work, systemctl, healthy)
    print("代码切换完成，请核对浏览器和 OA 联调结果。")


if __name__ == "__main__":
    main()
