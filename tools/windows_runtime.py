"""Copy only the Windows interpreter and the dependencies used by the offline server."""
import importlib.metadata as metadata
from io import BytesIO
from pathlib import Path
import sys
import sysconfig
from zipfile import ZipFile, ZIP_DEFLATED

PACKAGES = """annotated-doc annotated-types anyio certifi click fastapi h11 httpcore httpx idna
opentelemetry-api pydantic pydantic_core PyJWT SQLAlchemy starlette typing_extensions typing-inspection tzdata uvicorn""".split()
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


def package_files(dist):
    site = Path(sysconfig.get_path("purelib")).resolve()
    for entry in sorted(dist.files or []):
        rel = Path(entry)
        if (rel.is_absolute() or ".." in rel.parts or "__pycache__" in rel.parts or
                rel.name in {"direct_url.json", "RECORD"} or rel.suffix in {".pyc", ".pth", ".exe"}):
            continue
        source = Path(dist.locate_file(entry))
        if source.is_symlink() or not source.is_file() or not source.resolve().is_relative_to(site):
            raise ValueError(source)
        yield rel.as_posix(), source


def write_runtime(add):
    if sys.platform != "win32" or sys.version_info[:2] != (3, 13) or sys.maxsize <= 2**32:
        raise SystemExit("Build with the tested 64-bit CPython 3.13 Windows environment.")
    lib = Path(sysconfig.get_path("stdlib")).resolve()
    binary = Path(sys._base_executable).parent
    versions = [f"Python {sys.version.split()[0]} / Windows 64-bit", ""]

    def put(name, source):
        if source.is_symlink() or not source.is_file():
            raise ValueError(source)
        add(name, source.read_bytes())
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
    add("runtime/python313.zip", stdlib(lib))
    add("runtime/python313._pth", "python313.zip\nDLLs\npackages\n../backend\n")
    for name in PACKAGES:
        d = metadata.distribution(name)
        versions.append(f"{d.name} {d.version}")
        for rel, source in package_files(d):
            put("runtime/packages/" + rel, source)
    add("runtime/VERSION.txt", "\r\n".join(versions) + "\r\n")
