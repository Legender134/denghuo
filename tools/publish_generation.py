"""Commit staged offline build outputs while retaining unrelated sibling files."""
from contextlib import ExitStack
import ctypes
import os
from pathlib import Path
import shutil
import sys


def _windows_replace(moves):
    # Ordinary replace() only commits one file. A closed, uncommitted kernel
    # transaction rolls back every move, including when the builder is killed.
    from ctypes import wintypes as win
    ktm = ctypes.WinDLL("KtmW32", use_last_error=True)
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    create = ktm.CreateTransaction
    create.argtypes = [win.LPVOID, win.LPVOID, win.DWORD, win.DWORD, win.DWORD, win.DWORD, win.LPWSTR]
    create.restype = win.HANDLE
    move = kernel.MoveFileTransactedW
    move.argtypes = [win.LPCWSTR, win.LPCWSTR, win.LPVOID, win.LPVOID, win.DWORD, win.HANDLE]
    ktm.CommitTransaction.argtypes = ktm.RollbackTransaction.argtypes = kernel.CloseHandle.argtypes = [win.HANDLE]
    handle = create(None, None, 0, 0, 0, 0, None)
    if handle == win.HANDLE(-1).value:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        for source, target in moves:
            if not move(str(source), str(target), None, None, 1, handle):  # MOVEFILE_REPLACE_EXISTING
                raise ctypes.WinError(ctypes.get_last_error())
        if not ktm.CommitTransaction(handle):
            raise ctypes.WinError(ctypes.get_last_error())
    except BaseException:
        ktm.RollbackTransaction(handle)
        raise
    finally:
        kernel.CloseHandle(handle)


def _exchange(left, right):
    libc = ctypes.CDLL(None, use_errno=True)
    left, right = os.fsencode(left), os.fsencode(right)
    if sys.platform.startswith("linux") and hasattr(libc, "renameat2"):
        result = libc.renameat2(-100, left, -100, right, 2)  # AT_FDCWD, RENAME_EXCHANGE
    elif sys.platform == "darwin":
        result = libc.renamex_np(left, right, 2)  # RENAME_SWAP
    else:
        raise OSError("This filesystem needs atomic directory exchange to publish a generation")
    if result:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error))


def publish_generation(staged, target, manifest=None):
    """staged contains complete, validated flat outputs on the target volume.

    Artwork URLs are immutable. During a POSIX directory exchange both the old
    and new manifest therefore resolve, including before the manifest rename.
    """
    files = sorted(staged.iterdir(), key=lambda path: path.name)
    if not files or any(not path.is_file() for path in files):
        raise ValueError("Incomplete staged generation")
    if os.name == "nt":
        target.mkdir(exist_ok=True)
        moves = [(path, target / path.name) for path in files]
        if manifest:
            moves.append(manifest)
        _windows_replace(moves)
        return

    import fcntl
    parents = {target.parent}
    if manifest:
        parents.add(manifest[1].parent.parent)
    with ExitStack() as locks:
        # Lock stable parent directories, shared by the catalog and artwork
        # publishers, so exchanging data/ cannot discard a newer image manifest.
        for parent in sorted(parents):
            fd = os.open(parent, os.O_RDONLY)
            locks.callback(os.close, fd)
            fcntl.flock(fd, fcntl.LOCK_EX)
        existed = target.exists()
        if existed:
            names = {path.name for path in files}
            shutil.copytree(target, staged, dirs_exist_ok=True, symlinks=True, copy_function=os.link,
                            ignore=lambda folder, entries: names if Path(folder) == target else ())
            _exchange(staged, target)
        else:
            os.replace(staged, target)
        if manifest:
            try:
                os.replace(*manifest)
            except OSError:
                # If the manifest rename completed, the new images must stay live.
                if not manifest[0].exists():
                    raise
                if existed:
                    _exchange(staged, target)
                else:
                    os.replace(target, staged)
                raise
