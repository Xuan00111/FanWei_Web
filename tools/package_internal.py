"""Package only internal runtime files. Never walk private data, development outputs or environment folders."""
import argparse
import hashlib
from pathlib import Path
import tarfile

ROOT = Path(__file__).resolve().parents[1]


def files():
    dist = ROOT / "frontend/dist-internal"
    if not (dist / "mobile.html").is_file() or not (dist / "index.html").is_file():
        raise SystemExit("Build frontend with npm run build:internal first")
    for name in ("compose.internal.yaml", "deploy/internal.nginx.conf", "deploy/internal.env.example",
                 "deploy/internal.md", "backend/requirements.txt", "backend/Dockerfile", "backend/.dockerignore"):
        yield ROOT / name
    for path in (ROOT / "backend/app").rglob("*.py"):
        if path.parent.name == "demo" and path.name not in ("__init__.py", "prototype.py"):
            continue
        yield path
    for path in dist.rglob("*"):
        if path.is_file():
            if path.suffix not in {".js", ".html", ".css", ".svg", ".xlsx", ".png", ".woff2"}:
                raise SystemExit(f"Unexpected frontend file {path.name}")
            if path.name.startswith(("prototypePreview-", "views-admin-", "data-history-")):
                raise SystemExit("Internal distribution cannot include the prototype")
            yield path


def package(output):
    output.parent.mkdir(exist_ok=True, parents=True)
    with tarfile.open(output, mode="w:gz") as tar:
        for path in sorted(files()):
            if path.is_symlink() or not path.resolve().is_relative_to(ROOT):
                raise SystemExit(f"Unexpected symbolic link {path.name}")
            info = tar.gettarinfo(str(path), arcname=path.relative_to(ROOT).as_posix())
            info.mode, info.uid, info.gid, info.uname, info.gname = 0o644, 0, 0, "", ""
            with path.open("rb") as stream:
                tar.addfile(info, stream)
    digest = hashlib.sha256(output.read_bytes()).hexdigest()
    output.with_name(output.name + ".sha256").write_text(f"{digest}  {output.name}\n", encoding="ascii")
    print(f"{output.name} {output.stat().st_size} bytes SHA256 {digest}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    package(parser.parse_args().output)
