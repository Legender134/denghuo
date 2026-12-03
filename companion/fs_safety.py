"""Filesystem primitives shared by local stores."""
from contextlib import contextmanager
import errno
import json
import os
from pathlib import Path
import stat
import time
import uuid

if os.name == 'nt':
    import msvcrt
else:
    import fcntl


def assert_unlinked(path, stop_at=None):
    """Check the path and its ancestors up to (but excluding) a trusted boundary."""
    path = Path(path)
    boundary = Path(stop_at) if stop_at is not None else None
    for part in (path, *path.parents):
        if part == boundary:
            break
        try:
            attrs = part.lstat()
        except FileNotFoundError:
            continue
        if stat.S_ISLNK(attrs.st_mode) or getattr(attrs, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError('存档或备份路径包含链接，已停止操作')
    return path


@contextmanager
def FileLock(lock_path, *, timeout=0.35, poll_interval=0.02, busy_message='文件正在由另一窗口处理，请稍后重试',
             busy_error=ValueError, unsafe_message='协调文件不安全，尚未写入'):
    """Lock byte zero across processes. Closing the descriptor releases the lock."""
    path = assert_unlinked(lock_path)
    if path.exists():
        attrs = path.stat()
        if not stat.S_ISREG(attrs.st_mode) or attrs.st_nlink != 1 or attrs.st_size > 1:
            raise ValueError(unsafe_message)
    with path.open('a+b') as stream:
        attrs = os.fstat(stream.fileno())
        if not stat.S_ISREG(attrs.st_mode) or attrs.st_nlink != 1 or attrs.st_size > 1:
            raise ValueError(unsafe_message)
        deadline = time.monotonic() + timeout
        while True:
            try:
                stream.seek(0)
                if os.name == 'nt':
                    msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except OSError as exc:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise busy_error(busy_message) from exc
                time.sleep(min(remaining, poll_interval))
        if stream.seek(0, os.SEEK_END) == 0:
            stream.write(b'\0')
            stream.flush()
            os.fsync(stream.fileno())
        yield


def sync_directory(directory):
    if os.name == 'posix':
        fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def json_bytes(value, *, ensure_ascii=True, indent=2):
    # Match the original UTF-8 text writer, including native newlines in CAS digests.
    return json.dumps(value, ensure_ascii=ensure_ascii, indent=indent).replace('\n', os.linesep).encode('utf-8')


def _write(stream, data):
    if stream.write(data) != len(data):
        raise OSError('文件未完整写入')
    stream.flush()
    os.fsync(stream.fileno())


@contextmanager
def staged_bytes(path, data):
    """Prepare a durable sibling. Callers can recheck their CAS before publication."""
    path = assert_unlinked(path)
    pending = path.with_name(f'.{path.name}.{uuid.uuid4().hex}.pending')
    stream = assert_unlinked(pending).open('xb')
    owned = None
    try:
        with stream:
            owned = os.fstat(stream.fileno())
            _write(stream, data)
        yield pending
    finally:
        if owned is not None and pending.exists() and os.path.samestat(owned, pending.lstat()):
            pending.unlink()


def durable_write_bytes(path, data):
    with staged_bytes(path, data) as pending:
        pending.replace(assert_unlinked(path))
        sync_directory(pending.parent)


def durable_write_json(path, value, *, ensure_ascii=True, indent=2):
    durable_write_bytes(path, json_bytes(value, ensure_ascii=ensure_ascii, indent=indent))


def _same_inode(left, right):
    return left.st_ino != 0 and right.st_ino != 0 and os.path.samestat(left, right)


def _publish_posix(pending, path, data):
    try:
        os.link(pending, path)
        return
    except OSError as exc:
        if exc.errno not in (errno.EOPNOTSUPP, errno.EPERM, errno.EINVAL, errno.ENOSYS, errno.EXDEV):
            raise
    # Only this creator owns the new inode. Never unlink a racing replacement,
    # and never unlink when a filesystem reports zero inodes and cannot prove identity.
    owned = None
    try:
        with path.open('xb') as stream:
            owned = os.fstat(stream.fileno())
            _write(stream, data)
        with assert_unlinked(path).open('rb') as published:
            published_stat = os.fstat(published.fileno())
            if (owned.st_ino != 0 and not _same_inode(owned, published_stat)) or published.read(len(data) + 1) != data:
                raise ValueError('发布副本校验失败，原件仍保留')
    except BaseException:
        if owned is not None and owned.st_ino != 0:
            try:
                if _same_inode(owned, path.lstat()):
                    path.unlink()
            except FileNotFoundError:
                pass
        raise


def exclusive_create_bytes(path, data):
    """Publish verified bytes without replacing an existing destination."""
    path = assert_unlinked(path)
    with staged_bytes(path, data) as pending:
        with pending.open('rb') as stream:
            if stream.read(len(data) + 1) != data:
                raise ValueError('暂存副本校验失败，原件仍保留')
        assert_unlinked(path)
        if os.name == 'nt':
            # Windows rename is an atomic no-replace operation on the same volume.
            pending.rename(path)
        else:
            _publish_posix(pending, path, data)
        sync_directory(path.parent)
