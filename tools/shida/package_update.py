"""Build a code-only bundle from committed backend files and a fresh Vite build."""
import argparse
import hashlib
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile

from update import fingerprint, manifest, require, stage, swap, verify

ROOT = Path(__file__).resolve().parents[2]


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def hashes(files):
    return "".join(f"{v}  {k}\n" for k, v in sorted(files.items()))


def rehearsal(bundle, base, directory):
    site = directory / "live"
    stage(base, site)
    for fail in (True, False):
        work = directory / ("failure" if fail else "success")
        before, after = verify(bundle, site, False)
        stage(bundle, work / "stage")
        def check():
            if fail and fingerprint(site) == after:
                raise RuntimeError("simulated outage")
        try:
            swap(site, work / "stage", work, lambda _: None, check)
        except RuntimeError as exc:
            require(fail and str(exc) == "simulated outage", "意外错误")
        require(fingerprint(site) == (before if fail else after), "切换验证失败")
    verify(bundle, site, True)
    stage(directory / "success", directory / "restore")
    swap(site, directory / "restore", directory / "replaced", lambda _: None, lambda: None)
    require(fingerprint(site) == fingerprint(base), "回退验证失败")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("baseline", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    require(not git("status", "--porcelain", "--", "backend", "frontend", "tools/shida"), "请先提交本地改动")
    rev = git("rev-parse", "--short=10", "HEAD").decode().strip()
    name = "Sendex360-Ubuntu-OA-" + rev
    args.output.mkdir(exist_ok=True, parents=True)
    archive = args.output / (name + ".tar.gz")
    require(not archive.exists(), "请使用新的输出目录，已有文件不覆盖")
    base = args.baseline
    old = fingerprint(base)
    require((base/"api/VERSION").read_text().strip()=="2026.12.21.1", "基线版本不匹配")
    sums = manifest(base/"SHA256SUMS")
    require(all(sums.get(k)==v for k,v in old.items()), "基线校验失败")
    require(not git("diff","1bbdc2f","HEAD","--","backend/requirements.txt"), "依赖变化，需要另行准备升级环境")
    with tempfile.TemporaryDirectory(dir=args.output) as tmp:
        folder = Path(tmp)
        bundle = folder / name
        for path in git("ls-files","backend/app").decode().splitlines():
            file = bundle / "api" / Path(path).relative_to("backend")
            require(file.suffix==".py" or file.name=="prototype.json","请检查后端文件")
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(git("show","HEAD:"+path))
        (bundle/"api/VERSION").write_text("OA-"+rev+"\n", encoding="ascii")
        dist = ROOT / "frontend/dist"
        require(all((dist / file).is_file() for file in ("index.html","mobile.html")), "请构建双端网页")
        shutil.copytree(dist, bundle/"web")
        (bundle/"BASE.sha256").write_text(hashes(old),encoding="utf-8",newline="\n")
        for file in ("update.py","README.md","oa.env.example"):
            (bundle/file).write_bytes(git("show","HEAD:tools/shida/"+file))
        listing = {f.relative_to(bundle).as_posix(): hashlib.sha256(f.read_bytes()).hexdigest()
                   for f in bundle.rglob("*") if f.is_file()}
        (bundle/"SHA256SUMS").write_text(hashes(listing),encoding="utf-8",newline="\n")
        with tarfile.open(archive,"x:gz") as out:
            out.add(bundle,arcname=name)
        with tarfile.open(archive,"r:gz") as inp:
            inp.extractall(folder / "check",filter="data")
        rehearsal(folder / "check" / name, base, folder)
        print("Archive, upgrade, failure recovery and rollback checked:",len(listing),"files")
    checksum = hashlib.sha256(archive.read_bytes()).hexdigest()
    (args.output/(archive.name+".sha256")).write_text(hashes({archive.name:checksum}),encoding="ascii",newline="\n")
    shutil.copy2(ROOT/"tools/shida/README.md",args.output/"服务器维护人员说明.md")
    print(archive.name)


if __name__ == "__main__":
    main()
