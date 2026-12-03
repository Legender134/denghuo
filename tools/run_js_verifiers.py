"""Run every registered frontend verifier and reject drift from the repository."""
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools.manifest import JS_VERIFIERS


def discover(root=ROOT):
    return {path.relative_to(root).as_posix() for folder in ("tools", "tests")
            for path in (root / folder).glob("verify_*.js") if path.is_file()}


def run(root=ROOT):
    found = discover(root)
    listed = set(JS_VERIFIERS)
    if found != listed or len(listed) != len(JS_VERIFIERS):
        print(f"JS verifier manifest mismatch: unlisted={sorted(found - listed)}, "
              f"missing={sorted(listed - found)}, duplicates={len(JS_VERIFIERS) - len(listed)}",
              file=sys.stderr)
        return 1
    failed = []
    for number, name in enumerate(JS_VERIFIERS, 1):
        print(f"[{number}/{len(listed)}] {name}", flush=True)
        try:
            result = subprocess.run(["node", name], cwd=root)
        except OSError as exc:
            print(f"Cannot run {name}: {exc}", file=sys.stderr)
            return 1
        if result.returncode:
            failed.append(f"{name} (exit {result.returncode})")
    print(f"JS verifiers: {len(listed) - len(failed)}/{len(listed)} passed", flush=True)
    for failure in failed:
        print(f"FAILED {failure}", file=sys.stderr)
    return int(bool(failed))


if __name__ == "__main__":
    sys.exit(run())
