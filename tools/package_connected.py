"""Assemble the local pilot from a Vite build, without shipping credentials or business data."""
import argparse
import csv
import hashlib
import json
import re
from pathlib import Path, PurePosixPath
from functools import partial
from importlib.metadata import distribution
from subprocess import check_output, run
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
MAC_HASH = "1c59b182c4ba06d004b5f03d5e6c91349002d5dea6a11df15fef00db25b0fa69"
VERSION = (ROOT / "VERSION").read_text(encoding="utf-8").strip()
if not re.fullmatch(r"\d{4}\.\d{2}\.\d{2}\.\d+", VERSION):
    raise ValueError("Expected YYYY.MM.DD.N in VERSION")
RELEASE = f"Sendex360-v{VERSION}"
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
case "${1:-}" in
  --check) opts=(--check) ;;
  --temporary) opts=(--temporary --open) ;;
  *) opts=(--open) ;;
esac
printf '请保留终端窗口。按 Control+C 可停止本地服务。\n'
/usr/bin/arch -arm64 "$python" -I -S -B -u -X utf8 "$PWD/Support/launch.py" "${opts[@]}" || fail '启动失败，请保留上方错误信息。'
"""


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def git(*args):
    return check_output(["git", *args], cwd=ROOT).decode("utf-8").strip()


def tracked():
    return git("ls-files", "-z").rstrip("\0").split("\0")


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
    info = ZipInfo(Path(archive.filename).stem + "/" + name)
    info.create_system = 3
    info.external_attr = (0o100755 if executable else 0o100644) << 16
    archive.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=4)


def payload(archive, folder, ui):
    for name in tracked():
        if name.startswith("backend/app/") and name.endswith((".py", ".json")):
            add(archive, folder + name, ROOT / name)
    add(archive, folder + "VERSION", ROOT / "VERSION")
    add(archive, folder + "mail.example.json", ROOT / "mail.example.json")
    add(archive, "邮件通知说明.md", ROOT / "docs/开发与交付/邮件通知说明.md")
    add(archive, folder + "tools/run_connected.py", ROOT / "tools/run_connected.py")
    for path in sorted(ui.rglob("*")):
        if path.is_symlink() or not path.resolve().is_relative_to(ui):
            raise ValueError(path)
        if path.is_file():
            add(archive, folder + "frontend/dist/" + path.relative_to(ui).as_posix(), path.read_bytes())
    guide = (ROOT / "tools/connected-guide.txt").read_text(encoding="utf-8").replace("{version}", VERSION)
    add(archive, "使用说明.txt", guide)


def windows(archive, ui):
    from windows_runtime import write_runtime
    payload(archive, "", ui)
    write_runtime(lambda name, data: add(archive, name, data))
    add(archive, "start.cmd", WIN_START.replace("\n", "\r\n"))
    add(archive, "compare.cmd", WIN_START.replace("--open", "--temporary --open").replace("\n", "\r\n"))
    add(archive, "check.cmd", '@echo off\r\n"%~dp0runtime\\python.exe" -X utf8 -B "%~dp0tools\\run_connected.py" --check\r\npause\r\n')


def mac(archive, ui, kit):
    from windows_runtime import package_files
    if not kit or not kit.is_file() or sha(kit) != MAC_HASH:
        raise ValueError("Provide the verified macOS v2 runtime ZIP with --mac-kit")
    payload(archive, "Support/", ui)
    # The pinned kit predates the auth module's PyJWT import. Only copy a universal wheel.
    pyjwt = distribution("PyJWT")
    if "Tag: py3-none-any" not in (pyjwt.read_text("WHEEL") or ""):
        raise ValueError("A platform-independent PyJWT distribution is required")
    for rel, source in package_files(pyjwt):
        add(archive, "Support/packages/" + rel, source.read_bytes())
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
    for name, option in (("check", "--check"), ("compare", "--temporary")):
        add(archive, name + ".command", '#!/bin/bash\ncd -P -- "$(dirname "$0")" || exit 1\n'
            f'exec ./start.command {option}\n', True)


def source(archive):
    for name in tracked():
        if name.startswith(("frontend/", "backend/", "tools/", "docs/开发与交付/",
                            "docs/项目资料/04-产品原型/", "docs/功能与验收/", "docs/接口文档/")) or name in {
                                "mail.example.json", "README.md", "VERSION", "AGENTS.md", ".env.example", "compose.yaml", ".gitignore"}:
            if Path(name).name != ".env" and not name.endswith((".sqlite3", ".pyc", ".zip")):
                add(archive, name, ROOT / name)


def file_index(output, records):
    with (output / "files.csv").open("x", newline="", encoding="utf-8-sig") as stream:
        writer = csv.writer(stream)
        writer.writerow(["版本", "压缩包", "包内文件", "字节", "SHA-256"])
        for item in records:
            with ZipFile(output / item["file"]) as archive:
                for info in archive.infolist():
                    with archive.open(info) as entry:
                        digest = hashlib.file_digest(entry, "sha256").hexdigest()
                    writer.writerow([VERSION, item["file"], info.filename.split("/", 1)[1], info.file_size, digest])


def build(output, targets, commit):
    records = []
    for tag, writer in targets:
        name = f"{RELEASE}-{tag}"
        path = output / (name + ".zip")
        with ZipFile(path, "x") as archive:
            add(archive, "COMMIT.txt", commit + "\n")
            writer(archive)
        with ZipFile(path) as archive:
            if len(set(archive.namelist())) != len(archive.namelist()) or archive.testzip():
                raise RuntimeError(f"Archive validation failed: {path.name}")
        records.append({"file": path.name, "sha256": sha(path), "bytes": path.stat().st_size})
        print(path.name, records[-1]["sha256"], flush=True)
    file_index(output, records)
    manifest = {"version": VERSION, "commit": commit, "artifacts": records, "files_sha256": sha(output / "files.csv")}
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    checks = [r["file"] for r in records] + ["files.csv", "manifest.json"]
    (output / "SHA256.txt").write_text("".join(f"{sha(output / name)}  {name}\n" for name in checks), encoding="utf-8")


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("output", type=Path, help="Parent of the new version directory")
    cli.add_argument("--target", choices=("all", "windows", "mac", "source"), default="all")
    cli.add_argument("--mac-kit", type=Path, help="Original macOS v2 runtime ZIP, verified by SHA-256")
    args = cli.parse_args()
    destination = args.output / ("v" + VERSION)
    if destination.exists():
        raise SystemExit(f"{destination} already exists. Use a new version or a separate output folder.")
    if git("status", "--porcelain"):
        raise SystemExit("Commit the release inputs first so COMMIT.txt matches the files in the archive.")
    commit = git("rev-parse", "HEAD")
    args.output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=args.output) as tmp:
        # Never clear frontend/dist while a local review or browser suite is serving it.
        ui = Path(tmp).resolve() / "ui"
        if args.target != "source":
            run(["node", "node_modules/vite/bin/vite.js", "build", "--configLoader", "native",
                 "--outDir", str(ui)], cwd=ROOT / "frontend", check=True)
            for name in ("index.html", "mobile.html", "templates/model.xlsx", "templates/roster.xlsx", "templates/questions.xlsx"):
                if not (ui / name).is_file():
                    raise SystemExit(f"Missing frontend asset: {name}")
        writers = {
            "windows": ("Windows-x64", partial(windows, ui=ui)),
            "mac": ("macOS-arm64", partial(mac, ui=ui, kit=args.mac_kit)),
            "source": ("Source", source),
        }
        staging = Path(tmp) / destination.name
        staging.mkdir()
        build(staging, writers.values() if args.target == "all" else [writers[args.target]], commit)
        if git("rev-parse", "HEAD") != commit or git("status", "--porcelain"):
            raise SystemExit("Source changed while packaging.")
        staging.rename(destination)


if __name__ == "__main__":
    main()
