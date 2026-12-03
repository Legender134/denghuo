import errno
import os
from pathlib import Path
import stat
import tempfile
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from companion import fs_safety as fs


class FileSafetyTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.directory = Path(folder.name)
        self.path = self.directory / 'owned.json'

    def test_failed_flush_or_publication_keeps_original_and_cleans_only_own_pending(self):
        self.path.write_bytes(b'original')
        other = self.directory / '.owned.json.unrelated.pending'
        other.write_bytes(b'other writer')
        for owner, method in ((os, 'fsync'), (Path, 'replace')):
            with self.subTest(method=method), patch.object(owner, method, side_effect=OSError('interrupted')):
                with self.assertRaisesRegex(OSError, 'interrupted'):
                    fs.durable_write_bytes(self.path, b'new')
            self.assertEqual(self.path.read_bytes(), b'original')
            self.assertEqual(other.read_bytes(), b'other writer')
            self.assertEqual(set(self.directory.iterdir()), {other, self.path})

    def test_durable_json_has_unique_siblings_and_exact_encoded_bytes(self):
        published = []
        replace = Path.replace
        def observe(pending, destination):
            self.assertEqual(destination, self.path)
            self.assertEqual(pending.parent, destination.parent)
            self.assertRegex(pending.name, r'^\.owned\.json\.[a-f0-9]{32}\.pending$')
            published.append(pending)
            return replace(pending, destination)
        with patch.object(Path, 'replace', observe):
            for ascii_only in (False, True):
                fs.durable_write_json(self.path, {'原': 1}, ensure_ascii=ascii_only, indent=1)
                key = r'\u539f' if ascii_only else '原'
                self.assertEqual(self.path.read_bytes(), os.linesep.join(('{', f' "{key}": 1', '}')).encode())
        self.assertNotEqual(*published)

    def test_exclusive_create_keeps_an_existing_conflict_and_does_not_need_hardlinks(self):
        with patch.object(os, 'link', side_effect=OSError(errno.EOPNOTSUPP, 'unsupported filesystem')):
            fs.exclusive_create_bytes(self.path, b'first')
            with self.assertRaises(FileExistsError):
                fs.exclusive_create_bytes(self.path, b'second')
        self.assertEqual(self.path.read_bytes(), b'first')
        self.assertEqual(list(self.directory.iterdir()), [self.path])

    def test_posix_publishes_the_verified_inode_without_replacing_a_conflict(self):
        platform = SimpleNamespace(**{**vars(os), 'name': 'posix'})
        link = os.link
        def observe(pending, target):
            self.assertEqual(pending.read_bytes(), b'first')
            link(pending, target)
            self.assertTrue(target.samefile(pending))
        with patch.object(fs, 'os', platform), patch.object(fs, 'sync_directory'), patch.object(platform, 'link', side_effect=observe) as publish:
            fs.exclusive_create_bytes(self.path, b'first')
            with self.assertRaises(FileExistsError):
                fs.exclusive_create_bytes(self.path, b'first')
            self.assertEqual(publish.call_count, 2)
        self.assertEqual(list(self.directory.iterdir()), [self.path])

    def test_posix_fallback_is_limited_to_unsupported_links_and_cleans_failed_creates(self):
        platform = SimpleNamespace(**{**vars(os), 'name': 'posix'})
        with patch.object(fs, 'os', platform), patch.object(fs, 'sync_directory'):
            for code in (errno.EOPNOTSUPP, errno.EPERM, errno.EINVAL, errno.ENOSYS, errno.EXDEV):
                with self.subTest(code=code), patch.object(platform, 'link', side_effect=OSError(code, 'unsupported')):
                    fs.exclusive_create_bytes(self.path, b'ok')
                    with self.assertRaises(FileExistsError):
                        fs.exclusive_create_bytes(self.path, b'conflict')
                    self.assertEqual(self.path.read_bytes(), b'ok')
                    self.path.unlink()
            for code in (errno.ENOSPC, errno.EACCES):
                with patch.object(platform, 'link', side_effect=OSError(code, 'link failed')), self.assertRaises(OSError) as error:
                    fs.exclusive_create_bytes(self.path, b'no fallback')
                self.assertEqual(error.exception.errno, code)
                self.assertFalse(self.path.exists())
            write = fs._write
            for fault in ('write', 'verify'):
                def interrupt(stream, data):
                    if Path(stream.name) != self.path:
                        return write(stream, data)
                    write(stream, data[:1])
                    if fault == 'write':
                        raise OSError('interrupted')
                with patch.object(platform, 'link', side_effect=OSError(errno.EXDEV, 'unsupported')), patch.object(fs, '_write', interrupt):
                    with self.assertRaises(OSError if fault == 'write' else ValueError):
                        fs.exclusive_create_bytes(self.path, b'complete')
                self.assertEqual(list(self.directory.iterdir()), [])
            fs.exclusive_create_bytes(self.path, b'retried')
            self.assertEqual(self.path.read_bytes(), b'retried')

    def test_failed_fallback_verification_keeps_another_writers_replacement(self):
        pending, replacement = self.directory/'pending', self.directory/'other'
        pending.write_bytes(b'expected')
        replacement.write_bytes(b'concurrent writer')
        opened = Path.open
        def replace_before_verification(path, mode, *args, **kwargs):
            if path == self.path and mode == 'rb':
                replacement.replace(path)
            return opened(path, mode, *args, **kwargs)
        with patch.object(os, 'link', side_effect=OSError(errno.EPERM, 'unsupported')), patch.object(Path, 'open', replace_before_verification):
            with self.assertRaisesRegex(ValueError, '校验失败'):
                fs._publish_posix(pending, self.path, b'expected')
        self.assertEqual(self.path.read_bytes(), b'concurrent writer')

    def test_zero_inode_filesystem_never_unlinks_replacement_on_fallback_error(self):
        from types import SimpleNamespace
        pending, replacement = self.directory/'pending', self.directory/'other'
        pending.write_bytes(b'expected')
        replacement.write_bytes(b'concurrent writer 99 bytes')
        opened = Path.open
        def replace_before_verification(path, mode, *args, **kwargs):
            if path == self.path and mode == 'rb':
                replacement.replace(path)
            return opened(path, mode, *args, **kwargs)
        zero_stat = SimpleNamespace(st_dev=1, st_ino=0, st_mode=stat.S_IFREG, st_size=1)
        real_lstat = Path.lstat
        def fake_lstat(path):
            if path == self.path:
                return SimpleNamespace(st_dev=1, st_ino=0, st_mode=stat.S_IFREG, st_size=99)
            return real_lstat(path)
        with (patch.object(os, 'link', side_effect=OSError(errno.EPERM, 'unsupported')),
              patch.object(os, 'fstat', return_value=zero_stat),
              patch.object(Path, 'lstat', fake_lstat),
              patch.object(Path, 'open', replace_before_verification)):
            with self.assertRaisesRegex(ValueError, '校验失败'):
                fs._publish_posix(pending, self.path, b'expected')
        self.assertTrue(self.path.exists())
        self.assertEqual(self.path.read_bytes(), b'concurrent writer 99 bytes')

    def test_link_check_stops_at_trusted_boundary_and_rejects_dangling_reparse_points(self):
        original = Path.lstat
        def attributes(path):
            if path == self.directory:
                from types import SimpleNamespace
                return SimpleNamespace(st_mode=stat.S_IFDIR, st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT)
            return original(path)
        with patch.object(Path, 'lstat', attributes):
            with self.assertRaisesRegex(ValueError, '链接'):
                fs.assert_unlinked(self.path)
            self.assertEqual(fs.assert_unlinked(self.path, self.directory), self.path)

    def test_short_overlap_succeeds_and_timeout_preserves_caller_message(self):
        started = threading.Event()
        acquired = threading.Event()
        def second_writer():
            started.set()
            with fs.FileLock(self.path):
                acquired.set()
        with fs.FileLock(self.path):
            with self.assertRaisesRegex(ValueError, '^测试占用$'):
                with fs.FileLock(self.path, timeout=.03, busy_message='测试占用'):
                    self.fail('contended lock acquired')
            thread = threading.Thread(target=second_writer)
            thread.start()
            self.assertTrue(started.wait(2))
            self.assertFalse(acquired.wait(.04))
        thread.join(2)
        self.assertTrue(acquired.is_set())
