"""Build a Win64 demo from this checkout and its CPython environment. No network use."""
import argparse
import importlib.metadata as metadata
from io import BytesIO
from pathlib import Path
import subprocess
import sys
import sysconfig
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
PACKAGES = """annotated-doc annotated-types anyio certifi click fastapi h11 httpcore httpx idna
opentelemetry-api pydantic pydantic_core SQLAlchemy starlette typing_extensions typing-inspection tzdata uvicorn""".split()
EXCLUDED = {"tkinter", "ensurepip", "turtledemo", "idlelib", "venv", "test", "turtle", "antigravity",
            "this", "sitecustomize", "usercustomize", "__pycache__"}
DLLS = ("libcrypto-3.dll", "libffi-8.dll", "libssl-3.dll", "sqlite3.dll", "zlib1.dll")
BOOT = ("python.exe", "python3.dll", "python313.dll", "vcruntime140.dll", "vcruntime140_1.dll")


def stdlib(lib):
    stream = BytesIO()
    with ZipFile(stream, "w", ZIP_DEFLATED) as zipped:
        for top in sorted(lib.iterdir()):
            name = top.stem if top.is_file() else top.name
            if name not in sys.stdlib_module_names or name in EXCLUDED or top.is_symlink():
                continue
            files = sorted(top.rglob("*.py")) if top.is_dir() else [top]
            for source in files:
                if source.suffix == ".py" and not source.is_symlink() and source.resolve().is_relative_to(lib):
                    zipped.write(source, source.relative_to(lib).as_posix())
    return stream.getvalue()


def build(target, *, runtime_only=False):
    if sys.platform != "win32" or sys.version_info[:2] != (3, 13) or sys.maxsize <= 2**32:
        raise SystemExit("Build with the tested 64-bit CPython 3.13 Windows environment.")
    site = Path(sysconfig.get_path("purelib")).resolve()
    lib = Path(sysconfig.get_path("stdlib")).resolve()
    binary = Path(sys._base_executable).parent
    prefix = "Sendex360/"
    def git(*args):
        if runtime_only and not (ROOT / ".git").exists():
            return "source"
        return subprocess.check_output(["git", *args], cwd=ROOT).decode("utf-8").strip()
    version = git("rev-parse", "HEAD")
    versions = [f"Sendex 360  {version}", f"Python {sys.version.split()[0]} / Windows 64-bit", ""]
    target.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(target, "x", compression=ZIP_DEFLATED, compresslevel=4) as zipped:
        def put(name, source):
            if source.is_symlink() or not source.is_file():
                raise ValueError(source)
            zipped.write(source, prefix + name)
        for name in BOOT:
            source = binary / name
            if source.is_symlink() and source.resolve() == lib.parent / name:
                source = lib.parent / name
            put("runtime/" + name, source)
        put("runtime/LICENSE.txt", lib.parent / "LICENSE.txt")
        for name in DLLS:
            put("runtime/DLLs/" + name, lib.parent / "DLLs" / name)
        for source in sorted((lib.parent / "DLLs").glob("*.pyd")):
            if source.stem in sys.stdlib_module_names and "test" not in source.stem and source.stem != "_tkinter":
                put("runtime/DLLs/" + source.name, source)
        zipped.writestr(prefix + "runtime/python313.zip", stdlib(lib))
        zipped.writestr(prefix + "runtime/python313._pth", "python313.zip\nDLLs\npackages\n../backend\n")
        for name in PACKAGES:
            d = metadata.distribution(name)
            versions.append(f"{d.name} {d.version}")
            for entry in sorted(d.files or []):
                rel = Path(entry)
                if (rel.is_absolute() or ".." in rel.parts or "__pycache__" in rel.parts or
                        rel.name in {"direct_url.json", "RECORD"} or rel.suffix in {".pyc", ".pth", ".exe"}):
                    continue
                source = Path(d.locate_file(entry))
                if not source.resolve().is_relative_to(site):
                    raise ValueError(source)
                put("runtime/packages/" + rel.as_posix(), source)
        if runtime_only:
            zipped.writestr(prefix + "runtime/VERSION.txt", "\r\n".join(versions[1:]) + "\r\n")
            return
        files = set(git("ls-files", "--", "backend/app").splitlines())
        for item in sorted(files | {"backend/app/prototype.py", "backend/app/prototype.json"}):
            if item.endswith((".py", ".json")):
                put(item, ROOT / item)
        for item in ("backend/dev_oa.py", "tools/local_trial.py"):
            put(item, ROOT / item)
        for source in sorted((ROOT / "frontend/dist").rglob("*")):
            if source.suffix.lower() in {".html", ".js", ".css", ".xlsx", ".svg", ".png", ".woff2", ".ico"}:
                put(source.relative_to(ROOT).as_posix(), source)
        put("试跑说明.txt", ROOT / "tools/trial-guide.txt")
        zipped.writestr(prefix + "VERSION.txt", "\r\n".join(versions) + "\r\n")
        zipped.writestr(prefix + "start.cmd", '@echo off\r\nchcp 65001 >nul\r\n"%~dp0runtime\\python.exe" -X utf8 -B -u "%~dp0tools\\local_trial.py"\r\nif errorlevel 1 pause\r\n')
    print(target.name, target.stat().st_size, version)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("target", type=Path)
    build(parser.parse_args().target.resolve())
