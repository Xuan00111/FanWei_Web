"""Assemble the local pilot from a Vite build, without shipping credentials or business data."""
import argparse
import hashlib
import os
from pathlib import Path, PurePosixPath
from subprocess import check_output
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
UI = ROOT / "frontend/connected-1217/dist"
MAC_HASH = "1c59b182c4ba06d004b5f03d5e6c91349002d5dea6a11df15fef00db25b0fa69"
PREFIX = "Sendex360-1217/"
WIN_START = r"""@echo off
chcp 65001 >nul
pushd "%~dp0"
"runtime\python.exe" -X utf8 -B -u "tools\run_connected.py" --open
if errorlevel 1 pause
popd
"""
MAC_START = r"""#!/bin/bash
set -eu
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
cd -P -- "$(dirname "$0")"
fail() { printf '\n%s\n' "$1" >&2; if [ -t 0 ]; then read -r -p '按回车关闭。' reply; fi; exit 1; }
[ "$(uname -s)" = Darwin ] || fail '请在 Apple 芯片 Mac 上启动。'
if [ "$(uname -m)" != arm64 ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" != 1 ]; then
  fail '此离线运行包适用于 Apple 芯片 Mac。Intel Mac 请使用源码包。'
fi
find_python() {
  local version
  for version in 3.14 3.13; do
    python="/Library/Frameworks/Python.framework/Versions/$version/bin/python$version"
    if [ -x "$python" ] && /usr/bin/arch -arm64 "$python" -I -S -B -c 'import os,sys,select,sqlite3,ssl,sysconfig;sys.exit(0 if os.uname().machine=="arm64" and not sysconfig.get_config_var("Py_GIL_DISABLED") else 1)' &&
       /usr/bin/arch -arm64 "$python" -I -B -m pip --version >/dev/null 2>&1; then return 0; fi
  done
  return 1
}
if ! find_python; then
  package="Support/Installer/python-3.14.11-macos11.pkg"
  result="$(/usr/bin/shasum -a 256 "$package")" || fail '安装包缺失。'
  [ "${result%% *}" = ce89b7aaf6567e80fb08ff2e99626c5779ebf40cba81bcae477060a4b7eefbf9 ] || fail '安装器与本版校验记录不一致。'
  printf '没有找到带 pip 的 Python 3.13 或 3.14 标准版本。需要时可使用随包安装器。\n'
  read -r -p '输入 y 打开 Python 安装器，其他键退出。' answer
  [ "$answer" = y ] || exit 0
  /usr/bin/open "$package"
  read -r -p '安装完成后按回车继续。' reply
  find_python || fail '尚未找到可用的 Python，请安装后重试。'
fi
if [ "${1:-}" = --check ]; then opt=--check; else opt=--open; fi
printf '请保留终端窗口。按 Control+C 可停止本地服务。\n'
/usr/bin/arch -arm64 "$python" -I -S -B -u -X utf8 "$PWD/Support/launch.py" "$opt" || fail '启动失败，请保留上方错误信息。'
"""


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def tracked():
    if (ROOT / ".git").exists():
        raw = check_output(["git", "ls-files", "-z"], cwd=ROOT).decode("utf-8").split("\0")
        return [name for name in raw if name]
    return (ROOT / "SOURCE_FILES.txt").read_text(encoding="utf-8").splitlines()


def add(archive, name, data, executable=False):
    path = PurePosixPath(name)
    if path.is_absolute() or ".." in path.parts or "\\" in name or ":" in name:
        raise ValueError(name)
    if isinstance(data, Path):
        if not data.resolve().is_relative_to(ROOT) or data.is_symlink():
            raise ValueError(data)
        data = data.read_bytes()
    if isinstance(data, str):
        data = data.encode()
    info = ZipInfo(PREFIX + name)
    info.create_system = 3
    info.external_attr = (0o100755 if executable else 0o100644) << 16
    archive.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=4)


def payload(archive, folder):
    for name in sorted(set(tracked()) | {"backend/app/prototype.py", "backend/app/prototype.json"}):
        if name.startswith("backend/app/") and name.endswith((".py", ".json")):
            add(archive, folder + name, ROOT / name)
    add(archive, folder + "tools/run_connected.py", ROOT / "tools/run_connected.py")
    for path in sorted(UI.rglob("*")):
        if path.is_file() and path.suffix.lower() in {".js", ".html", ".css", ".xlsx", ".svg", ".png"}:
            add(archive, folder + path.relative_to(ROOT).as_posix(), path)
    add(archive, "使用说明.txt", ROOT / "tools/connected-guide.txt")


def windows(archive):
    from package_trial import build
    payload(archive, "")
    with TemporaryDirectory() as temp:
        path = Path(temp) / "runtime.zip"
        build(path, runtime_only=True)
        with ZipFile(path) as runtime:
            for name in runtime.namelist():
                if name.startswith("Sendex360/runtime/"):
                    add(archive, name.split("/", 1)[1], runtime.read(name))
    add(archive, "start.cmd", WIN_START.replace("\n", "\r\n"))
    add(archive, "compare.cmd", WIN_START.replace("--open", "--temporary --open").replace("\n", "\r\n"))
    add(archive, "check.cmd", '@echo off\r\n"%~dp0runtime\\python.exe" -X utf8 -B "%~dp0tools\\run_connected.py" --check\r\npause\r\n')


def mac(archive, kit):
    if kit is None:
        kit = next((p for p in ROOT.parent.glob("*360-Mac-修复版/*360-Mac.zip")
                    if p.is_file() and sha(p) == MAC_HASH), None)
    if not kit or not kit.is_file() or sha(kit) != MAC_HASH:
        raise ValueError("Provide the verified macOS v2 runtime ZIP with --mac-kit")
    payload(archive, "Support/")
    with ZipFile(kit) as dep:
        loader_path, = (n for n in dep.namelist() if n.endswith("/Support/launch.py"))
        prefix = loader_path.removesuffix("launch.py")
        for name in dep.namelist():
            if not name.startswith(prefix) or name.endswith("/"):
                continue
            rel = name[len(prefix):]
            if rel.startswith(("packages/", "wheels/", "Installer/")):
                add(archive, "Support/" + rel, dep.read(name))
        runtime_name = prefix.split("360-Mac-v2/")[0]
        loader = dep.read(loader_path).decode().replace("local_trial.py", "run_connected.py")
        loader = loader.replace(runtime_name, "Sendex").replace(runtime_name.lower(), "sendex")
        compile(loader, "launch.py", "exec")
        add(archive, "Support/launch.py", loader)
    add(archive, "start.command", MAC_START, True)
    add(archive, "check.command", '#!/bin/bash\ncd -P -- "$(dirname "$0")" || exit 1\nexec ./start.command --check\n', True)


def source(archive):
    names = []
    for name in tracked():
        if not name.startswith(("frontend/", "backend/", "tools/", "docs/接口文档/C组计分/",
                                "docs/开发与交付/1217", "docs/项目资料/04-产品原型/")):
            continue
        path = ROOT / name
        if any(x in path.parts for x in ("node_modules", "dist", ".venv", "__pycache__")):
            continue
        if name != "docs/项目资料/04-产品原型/360系统原型-源码包.zip" and path.suffix.lower() not in {".html", ".ts", ".js", ".mjs", ".py", ".css", ".xlsx", ".json",
                                        ".txt", ".md", ".svg", ".cmd", ".command", ".png", ".conf"}:
            continue
        add(archive, name, path, name.endswith(".command"))
        names.append(name)
    add(archive, "SOURCE_FILES.txt", "\n".join(names) + "\n")
    add(archive, "README.md", ROOT / "docs/开发与交付/1217双端后端接入.md")
    for path in sorted(UI.rglob("*")):
        if path.is_file() and path.suffix in {".js", ".html", ".css", ".xlsx"}:
            add(archive, path.relative_to(ROOT).as_posix(), path)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("output", type=Path)
    cli.add_argument("--target", choices=("all", "windows", "mac", "source"), default="all")
    cli.add_argument("--mac-kit", type=Path, help="Original macOS v2 runtime ZIP, verified by SHA-256")
    args = cli.parse_args()
    for name in ("index.html", "mobile.html", "templates/model.xlsx", "templates/roster.xlsx", "templates/questions.xlsx"):
        if not (UI / name).is_file():
            raise SystemExit("Run npm run build:connected in frontend first")
    args.output.mkdir(parents=True, exist_ok=True)
    records = []
    for target, suffix, fn in (("windows", "Windows-x64", windows), ("mac", "macOS-arm64", lambda out: mac(out, args.mac_kit)),
                               ("source", "Source", source)):
        if args.target not in ("all", target):
            continue
        path = args.output / f"Sendex360-1217-{suffix}.zip"
        with TemporaryDirectory(dir=args.output) as tmp:
            building = Path(tmp) / path.name
            with ZipFile(building, "x") as archive:
                fn(archive)
            with ZipFile(building) as archive:
                if len(set(archive.namelist())) != len(archive.namelist()) or archive.testzip():
                    raise RuntimeError("Archive validation failed")
            os.replace(building, path)
        records.append(sha(path) + "  " + path.name)
        print(records[-1], flush=True)
    filename = "SHA256.txt" if args.target == "all" else "SHA256-" + args.target + ".txt"
    (args.output / filename).write_text("\n".join(records)+"\n", encoding="utf-8")


if __name__ == "__main__":
    main()
