"""Build the same local source ZIP from the same explicit set of file bytes."""

import argparse
import hashlib
import json
from pathlib import Path
import stat
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools.manifest import FILES, __version__

STAMP = (2026, 10, 2, 0, 0, 0)


def file_bytes(root, relative):
    path = root / relative
    for part in (path, *path.parents):
        if part == root:
            break
        attrs = part.lstat()
        if part.is_symlink() or getattr(attrs, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError(f"Refusing linked release input: {relative}")
    if not path.resolve().is_relative_to(root):
        raise ValueError(f"Release input escaped the project: {relative}")
    return path.read_bytes()


def build_release(root=ROOT, output=None):
    """Build from the shared release allowlist, including in a Git-free export."""
    root = Path(root).resolve()
    output = Path(output) if output is not None else root / "dist"
    payloads = {name: file_bytes(root, name) for name in sorted(FILES)}
    manifest = {
        "format": 1, "version": __version__,
        "files": {name: hashlib.sha256(data).hexdigest() for name, data in payloads.items()},
    }
    payloads["MANIFEST.json"] = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    output.mkdir(parents=True, exist_ok=True)
    stem = f"denghuo-{__version__}"
    target = output / f"{stem}.zip"
    pending = target.with_suffix(".zip.tmp")
    with ZipFile(pending, "w", compression=ZIP_DEFLATED, compresslevel=9) as archive:
        for name, data in sorted(payloads.items()):
            entry = ZipInfo(f"{stem}/{name}", STAMP)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            entry.compress_type = ZIP_DEFLATED
            archive.writestr(entry, data, compresslevel=9)
    digest = hashlib.sha256(pending.read_bytes()).hexdigest()
    pending.replace(target)
    target.with_suffix(".zip.sha256").write_text(f"{digest}  {target.name}\n", encoding="utf-8")
    return target, digest


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="Directory for the ZIP and checksum")
    archive, digest = build_release(output=parser.parse_args().output)
    print(f"{archive}\nSHA-256 {digest}")
