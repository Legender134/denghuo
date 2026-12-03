"""Verify a local release's hashes, extracted tests and real HTTP lifecycle."""

import argparse
from datetime import datetime, timedelta, timezone
import hashlib
from html.parser import HTMLParser
import json
import os
from pathlib import Path, PurePosixPath
import posixpath
import re
import subprocess
import sys
import tempfile
import time
from urllib.request import Request, urlopen
from urllib.parse import unquote, urlsplit
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools.manifest import FILES, LOCAL_PROMO_IMAGES, __version__


class ImageTags(HTMLParser):
    def __init__(self):
        super().__init__()
        self.targets = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "img" and attrs.get("src"):
            self.targets.append((attrs["src"], True))
        if tag == "video" and attrs.get("poster"):
            self.targets.append((attrs["poster"], True))
        if tag == "a" and attrs.get("href"):
            self.targets.append((attrs["href"], False))
        if tag in ("img", "source") and attrs.get("srcset"):
            candidates = re.findall(r"(?:data:[^\s]+|[^\s,]+)(?:\s+[\d.]+[wx])?", attrs["srcset"])
            self.targets.extend((item.split()[0], True) for item in candidates)


def verify_document_images(package, prefix, files):
    # Markdown inline links, reference definitions, and embedded HTML all resolve
    # relative to the document in the archive, including docs in subdirectories.
    destination = r"<([^>\n]+)>|((?:[^\s()<>]|\([^\n()]*\))+)"
    inline = re.compile(r"(!?)\[[^\]\n]*\]\(\s*(?:" + destination + r")")
    definition = re.compile(r"^\s{0,3}\[([^\]\n]+)\]:[ \t]*(?:" + destination + r")", re.M)
    # Local edits to these two documents can describe separately distributed
    # promotional material. All other relative images remain required.
    draft_links = set()
    for name in sorted(n for n in files if n.lower().endswith(".md")):
        text = package.read(prefix + name).decode("utf-8")
        html = ImageTags()
        html.feed(text)
        targets = html.targets
        targets.extend((angle or plain, bool(marker)) for marker, angle, plain in inline.findall(text))
        definitions = {key.casefold(): angle or plain for key, angle, plain in definition.findall(text)}
        targets.extend((url, False) for url in definitions.values())
        for alt, key in re.findall(r"!\[([^\]\n]*)\](?!\()(?:\[([^\]\n]*)\])?", text):
            ref = (key or alt).casefold()
            if ref in definitions:
                targets.append((definitions[ref], True))
        for url, is_image in targets:
            parts = urlsplit(url)
            path = unquote(parts.path)
            if parts.scheme or parts.netloc or not path:
                continue
            if not is_image and PurePosixPath(path).suffix.lower() not in (
                ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".avif", ".ico", ".bmp"):
                continue
            target = posixpath.normpath(posixpath.join(posixpath.dirname(name), path)).lstrip("/")
            if target not in files:
                if name in {"README.md", "docs/media.md"} and target in LOCAL_PROMO_IMAGES:
                    draft_links.add((name, target))
                    continue
                raise ValueError(f"Missing relative image in {name}: {url}")
    return sorted(draft_links)


def verify_rule_count(response, index):
    total = len(index["classes"])
    if not (response["total"] == response["coverage"]["class_count"] == index["coverage"]["class_count"] == total
            and response["coverage"]["uncovered_literals"] == index["coverage"]["uncovered_literals"] == 0):
        raise ValueError("Packaged numeric rule coverage mismatch")


def verify(archive):
    archive = Path(archive).resolve()
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    expected = archive.with_suffix(".zip.sha256").read_text(encoding="utf-8").split()[0]
    if digest != expected:
        raise ValueError("ZIP checksum mismatch")
    prefix = archive.stem + "/"
    env = dict(os.environ)
    env.pop("PYTHONPATH", None)
    env["PYTHONIOENCODING"] = "utf-8"
    # Windows users commonly extract to folders containing Chinese and spaces.
    with tempfile.TemporaryDirectory(prefix="release-verification-中文 空格-") as folder:
        folder = Path(folder).resolve()
        scratch = folder / "temp"
        scratch.mkdir()
        env.update(TMP=str(scratch), TEMP=str(scratch), TMPDIR=str(scratch),
                   APPDATA=str(folder / "roaming"), LOCALAPPDATA=str(folder / "local"))
        with ZipFile(archive) as package:
            names = package.namelist()
            required = {prefix + name for name in (*FILES, "MANIFEST.json")}
            if len(names) != len(required) or set(names) != required:
                raise ValueError("Unexpected or missing release files")
            manifest = json.loads(package.read(prefix + "MANIFEST.json"))
            if set(manifest["files"]) != set(FILES) or manifest["version"] != __version__:
                raise ValueError("Manifest version or file list mismatch")
            for name, expected in manifest["files"].items():
                if hashlib.sha256(package.read(prefix + name)).hexdigest() != expected:
                    raise ValueError(f"File checksum mismatch: {name}")
            for document, target in verify_document_images(package, prefix, manifest["files"]):
                print(f"Local promotional link in {document} (asset excluded from release): {target}")
            package.extractall(folder)
        root = folder / archive.stem
        log = folder / "unittest.log"
        with log.open("wb") as stream:
            # The Windows CI job owns the full-suite deadline, including both
            # the checkout and archive runs. Keep per-operation smoke timeouts below.
            result = subprocess.run([sys.executable, "-m", "unittest", "discover", "-s", "tests", "-v"],
                                    cwd=root, env=env, stdout=stream, stderr=subprocess.STDOUT)
        tests = log.read_text(encoding="utf-8", errors="replace")
        if result.returncode:
            raise RuntimeError(tests)
        test_summary = tests.strip().splitlines()[-3:]
        print("PASS: extracted package tests; " + " ".join(test_summary))
        # Confirm the delivered build tool needs no excluded development files.
        rebuilt = subprocess.run([sys.executable, "tools/build_release.py"], cwd=root, env=env,
                                 capture_output=True, timeout=15, encoding="utf-8", errors="replace")
        if rebuilt.returncode:
            raise RuntimeError(rebuilt.stderr)
        if hashlib.sha256((root / "dist" / archive.name).read_bytes()).hexdigest() != digest:
            raise ValueError("Extracted package did not reproduce the original ZIP")
        print("PASS: extracted sources reproduce the identical ZIP")
        config = folder / "profile" / "verification.json"
        config.parent.mkdir(exist_ok=True)
        (root / "empty-test-saves").mkdir()
        config.write_text(json.dumps({"save_root": str(root / "empty-test-saves")}), encoding="utf-8")
        stop_at = (datetime.now(timezone.utc) + timedelta(seconds=15)).isoformat()
        process = subprocess.Popen([sys.executable, str(root / "launch.pyw"), "--no-overlay", "--no-browser",
                                    "--config", str(config), "--stop-at", stop_at], cwd=folder, env=env,
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            record = config.with_suffix(".runtime.json")
            deadline = time.monotonic() + 6
            while not record.exists() and time.monotonic() < deadline and process.poll() is None:
                time.sleep(.05)
            if not record.exists():
                raise RuntimeError("Extracted launcher failed to start")
            info = json.loads(record.read_text(encoding="utf-8"))
            with urlopen(info["url"] + "api/status", timeout=3) as response:
                state = json.load(response)
            expected_count = len(json.loads((root / "data/catalog.json").read_text(encoding="utf-8"))["entries"])
            assert state["catalog_count"] == expected_count and state["settings"]["save_root"] == str(root / "empty-test-saves")
            with urlopen(info["url"], timeout=3) as response:
                assert "灯火" in response.read().decode("utf-8")
            with urlopen(info["url"] + "api/library?q=Snake", timeout=3) as response:
                assert json.load(response)["total"] > 0
            with urlopen(info["url"] + "api/rules?offset=40", timeout=5) as response:
                rules = json.load(response)
                verify_rule_count(rules, json.loads((root / "data/numeric_rules.json").read_bytes()))
            with urlopen(info["url"] + "api/values?id=items.weapon.melee.sword&level=20", timeout=5) as response:
                detail = json.load(response)
                table = next(t for t in detail["blocks"] if t["title"] == "装备等级数值表")
                assert table["rows"][-1] == ["20", "23", "100"] and 'sections' not in detail
            with urlopen(info["url"] + "api/values?id=items.potions.potionofhealing&max_hp=100&hp=10", timeout=5) as response:
                detail=json.load(response)
                values={v['label']:v['value'] for b in detail['blocks'] for v in b.get('values',[])}
                assert values['最终实际恢复']=='90' and values['首次恢复']=='24'
            request = Request(info["url"] + "api/shutdown", data=b"{}", method="POST",
                              headers={"Content-Type": "application/json", "X-Companion-Token": state["token"],
                                       "Origin": info["url"].rstrip("/")})
            with urlopen(request, timeout=3) as response:
                assert response.status == 200
            _, errors = process.communicate(timeout=8)
            if process.returncode:
                raise RuntimeError(errors.decode(errors="replace"))
        finally:
            if process.poll() is None:
                process.terminate()
                process.communicate(timeout=8)
        print("PASS: desktop entrypoint from a Chinese/spaced path and different working directory; dashboard, catalog, shutdown")
    report = {"archive": archive.name, "sha256": digest, "version": manifest["version"],
              "verified_at": datetime.now(timezone.utc).isoformat(), "file_count": len(FILES),
              "tests": test_summary, "reproducible": True, "startup_shutdown": True,
              "unicode_space_path": True, "different_working_directory": True, "player_numeric_values": True}
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, nargs="?", default=ROOT / "dist" / f"denghuo-{__version__}.zip")
    args = parser.parse_args()
    print(json.dumps(verify(args.archive), ensure_ascii=False, indent=2))
