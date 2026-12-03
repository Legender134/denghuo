"""One explicit exit decision shared by every live editing surface."""
from __future__ import annotations

import copy
import hashlib
import json
import math
import os
from pathlib import Path
import re
import stat
import threading
import time
import uuid

from .backups import unlinked
from .fs_safety import FileLock, durable_write_json, exclusive_create_bytes, json_bytes, sync_directory

SURFACE = re.compile(r'(?:native(?:[-_][a-z0-9]{1,48})?|web-[a-f0-9]{8,64})\Z')
DRAFT_ID = re.compile(r'[a-f0-9]{32}\Z')
MAX_DRAFT = 1024 * 1024
# ASCII escaping and indentation of a bounded raw form can expand on disk.
MAX_DRAFT_FILE = 8 * MAX_DRAFT
# Portable batch bound; explicitly saved local drafts are retained across batches.
MAX_SAVED_DRAFTS = 200
MAX_DRAFT_SET = 16 * 1024 * 1024
MAX_RECOVERY_RECORDS = 200
MAX_RECOVERY_BYTES = 64 * 1024 * 1024
ONLINE_SECONDS = 12
CLEAN_LEASE_SECONDS = 120


def atomic_json(path, value):
    if value.get('kind') != 'denghuo-recovery-checkpoint':
        durable_write_json(unlinked(path), value)
        return
    # This named sibling is itself a recoverable record, even after a partial write.
    # Its selector and the write_text fault boundary are part of the journal format.
    pending = unlinked(path.with_name(path.name + '.pending'))
    pending.touch(exist_ok=False)
    pending.write_text(json.dumps(value, ensure_ascii=True, indent=2), encoding='utf-8')
    with pending.open('r+b') as stream:
        os.fsync(stream.fileno())
    pending.replace(unlinked(path))
    sync_directory(path.parent)


def bounded_text(value, maximum, label):
    if (not isinstance(value, str) or len(value) > maximum
            or any(ord(char) < 32 and char not in '\n\t' for char in value)):
        raise ValueError(f'{label}格式不正确')
    return value


def checked_draft(value):
    if not isinstance(value, dict):
        raise ValueError('草稿需要是一个对象')
    try:
        raw = json.dumps(value, ensure_ascii=False, allow_nan=False).encode('utf-8')
    except (ValueError, TypeError, RecursionError, UnicodeError) as exc:
        raise ValueError('草稿内容无法保存') from exc
    if len(raw) > MAX_DRAFT:
        raise ValueError('草稿超过1 MiB，请先分别保存方案')
    # Own forms have no authentication fields. Never store an entire status response.
    pending = [(value, 0)]
    nodes = 0
    while pending:
        current, depth = pending.pop()
        nodes += 1
        if depth > 20 or nodes > 60000:
            raise ValueError('草稿结构过深或条目过多，原件仍保留')
        if isinstance(current, dict):
            if any(not isinstance(key, str) or len(key) > 120 for key in current):
                raise ValueError('草稿字段名称不正确')
            if any(re.sub(r'[-_\s]', '', key).casefold() in
                   ('token', 'password', 'authorization', 'secret', 'apikey', 'accesstoken',
                    'refreshtoken', 'cookie', 'credentials') for key in current):
                raise ValueError('草稿不能包含运行口令或密码；请只保存表单内容')
            pending.extend((item, depth + 1) for item in current.values())
        elif isinstance(current, list):
            pending.extend((item, depth + 1) for item in current)
    return json.loads(raw)


def checked_saved_draft(value, identity=None):
    """Validate a portable record without interpreting or applying its raw form."""
    fields = {'format', 'kind', 'id', 'surface_id', 'draft_kind', 'label', 'saved', 'draft'}
    if (not isinstance(value, dict) or set(value) not in (fields, fields | {'lifecycle'}) or type(value['format']) is not int
            or value['format'] not in (1, 2) or value['kind'] != 'denghuo-unfinished-draft'
            or not isinstance(value['id'], str) or not DRAFT_ID.fullmatch(value['id'])
            or identity is not None and value['id'] != identity
            or not isinstance(value['surface_id'], str) or not SURFACE.fullmatch(value['surface_id'])
            or type(value['saved']) not in (int, float) or not math.isfinite(value['saved'])
            or not 0 <= value['saved'] <= 32503680000):
        raise ValueError('草稿格式或版本不兼容，原件仍保留；尚未载入或应用')
    result = copy.deepcopy(value)
    if 'lifecycle' in result and (result['format'] != 2 or result['lifecycle'] not in ('active', 'archived')):
        raise ValueError('草稿归档状态不兼容，原件仍保留')
    bounded_text(result['draft_kind'], 60, '草稿类型')
    bounded_text(result['label'], 120, '草稿名称')
    result['draft'] = checked_draft(result['draft'])
    return result


def checked_draft_set(value):
    if (not isinstance(value, dict) or set(value) != {'format', 'kind', 'records'}
            or type(value['format']) is not int or value['format'] != 1
            or value['kind'] != 'denghuo-exit-draft-set' or not isinstance(value['records'], list)
            or not 1 <= len(value['records']) <= MAX_SAVED_DRAFTS):
        raise ValueError('已保存草稿迁移成员格式、版本或数量不正确')
    records = [checked_saved_draft(row) for row in value['records']]
    if len({row['id'] for row in records}) != len(records):
        raise ValueError('草稿迁移成员包含重复身份，尚未导入')
    if len(json.dumps(value, ensure_ascii=False, allow_nan=False).encode('utf-8')) > MAX_DRAFT_SET:
        raise ValueError('草稿迁移成员超过16 MiB，尚未导入')
    return records


class ExitDraftStore:
    """Explicitly saved unfinished forms; loading never applies them to the game."""
    def __init__(self, directory):
        self.directory = Path(directory)
        self.lock = threading.RLock()

    def save(self, surface_id, kind, label, draft):
        if not isinstance(surface_id, str) or not SURFACE.fullmatch(surface_id):
            raise ValueError('草稿窗口身份不正确')
        kind = bounded_text(kind, 60, '草稿类型')
        label = bounded_text(label, 120, '草稿名称')
        draft = checked_draft(draft)
        identity = uuid.uuid4().hex
        # Older clients reject v2 before interpreting newer recovery contracts.
        value = {'format': 2, 'kind': 'denghuo-unfinished-draft', 'id': identity,
                 'surface_id': surface_id, 'draft_kind': kind, 'label': label,
                 'saved': time.time(), 'draft': draft, 'lifecycle': 'active'}
        with self.lock:
            unlinked(self.directory).mkdir(parents=True, exist_ok=True)
            path = unlinked(self.directory / (identity + '.json'))
            atomic_json(path, value)
        return {'id': identity, 'kind': kind, 'label': label, 'saved': value['saved'],
                'path': str(path), 'notice': '未完成草稿副本已保存；重新载入后仍需手动确认。'}

    def _read(self, identity):
        if not isinstance(identity, str) or not DRAFT_ID.fullmatch(identity):
            raise ValueError('草稿身份不正确')
        with self.lock:
            path = unlinked(self.directory / (identity + '.json'))
            try:
                with path.open('rb') as stream:
                    raw = stream.read(MAX_DRAFT_FILE + 1)
                if len(raw) > MAX_DRAFT_FILE:
                    raise ValueError('草稿文件过大，原件仍保留')
                value = json.loads(raw)
                return checked_saved_draft(value, identity), raw
            except (OSError, UnicodeError, RecursionError) as exc:
                raise ValueError('草稿暂时无法读取，原件仍保留') from exc

    def load(self, identity, expected_revision=None):
        # Internal inspection may omit a revision; interactive loads use the listed bytes.
        with self.lock:
            record, raw = self._read(identity)
            if expected_revision is not None:
                current = self._lifecycle(identity, record, raw)
                if expected_revision != current['state_revision']:
                    raise ValueError('草稿或归档状态已变化；请重新读取列表，原副本仍保留')
                _, latest = self._read(identity)
                if latest != raw or self._lifecycle(identity, record, raw) != current:
                    raise ValueError('读取期间草稿或归档状态已变化；请重新读取列表，原副本仍保留')
            return record

    def stamp(self):
        """CAS includes invalid originals, so import cannot overwrite unseen edits."""
        with self.lock:
            if not self.directory.exists():
                return {}
            rows = {}
            for path in unlinked(self.directory).glob('*.json'):
                path = unlinked(path)
                if path.stat().st_size > MAX_DRAFT_FILE:
                    raise ValueError('已有草稿文件大小超过迁移限制，原件仍保留')
                rows[path.name] = hashlib.sha256(path.read_bytes()).hexdigest()
            return rows

    def lifecycle(self, identity):
        """Keep completion state beside the immutable original, bound to its bytes."""
        with self.lock:
            record, original = self._read(identity)
            return self._lifecycle(identity, record, original)

    def _lifecycle(self, identity, record, original):
        digest = hashlib.sha256(original).hexdigest()
        path = unlinked(self.directory / (identity + '.state.json'))
        raw = b''
        state = record.get('lifecycle', 'active')
        if path.exists():
            with path.open('rb') as stream:
                raw = stream.read(4097)
            try:
                value = json.loads(raw)
                if (len(raw) > 4096 or not isinstance(value, dict)
                        or set(value) != {'format', 'id', 'original_sha256', 'state', 'generation'}
                        or type(value['format']) is not int or value['format'] != 1
                        or value['id'] != identity or value['original_sha256'] != digest
                        or value['state'] not in ('active', 'archived')
                        or not isinstance(value['generation'], str) or not DRAFT_ID.fullmatch(value['generation'])):
                    raise ValueError('invalid state')
                state = value['state']
            except (ValueError, UnicodeError, RecursionError) as exc:
                raise ValueError('草稿归档状态无法核对；原件仍保留，请先核对副本') from exc
        return {'state': state, 'state_revision': hashlib.sha256(digest.encode() + b'\0' + raw).hexdigest()}

    def set_lifecycle(self, identity, state, expected_revision):
        if state not in ('active', 'archived'):
            raise ValueError('请选择归档或恢复到未完成列表')
        with self.lock:
            current = self.lifecycle(identity)
            if expected_revision != current['state_revision']:
                raise ValueError('草稿或归档状态已变化；请重新读取列表，原副本仍保留')
            path = unlinked(self.directory / (identity + '.json'))
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            atomic_json(unlinked(self.directory / (identity + '.state.json')),
                {'format': 1, 'id': identity, 'original_sha256': digest, 'state': state,
                 'generation': uuid.uuid4().hex})
            return {'id': identity, **self.lifecycle(identity), 'applied': False}

    @staticmethod
    def same_content(first, second):
        # Portable v2 can add lifecycle to a v1 original without changing its form.
        return {**{k: v for k, v in first.items() if k != 'lifecycle'}, 'format': 2} == {
            **{k: v for k, v in second.items() if k != 'lifecycle'}, 'format': 2}

    def export_records(self, identities, text_filter=lambda text: text):
        """Only migration copies are redacted; persisted local drafts are unchanged."""
        if (not isinstance(identities, list) or not 1 <= len(identities) <= MAX_SAVED_DRAFTS
                or any(not isinstance(identity, str) or not DRAFT_ID.fullmatch(identity) for identity in identities)
                or len(set(identities)) != len(identities)):
            raise ValueError('请选择1–200份已保存草稿')
        def portable(value):
            if isinstance(value, str):
                return text_filter(value)
            if isinstance(value, list):
                return [portable(item) for item in value]
            if isinstance(value, dict):
                return {key: portable(item) for key, item in value.items()}
            return value
        with self.lock:
            records = []
            for identity in identities:
                record = portable(self.load(identity))
                record.update(format=2, lifecycle=self.lifecycle(identity)['state'])
                records.append(checked_saved_draft(record))
            checked_draft_set({'format': 1, 'kind': 'denghuo-exit-draft-set', 'records': records})
            return records

    def preview_import(self, record):
        addition, message, _ = self._resolve_import(checked_saved_draft(record))
        return addition, message

    def _resolve_import(self, record):
        with self.lock:
            path = unlinked(self.directory / (record['id'] + '.json'))
            if not path.exists():
                return record, '新增已保存原始草稿；需明确载入，不计算或应用', record['id']
            try:
                if self.same_content(self.load(record['id']), record):
                    return None, '相同草稿已存在，保留本机原件和归档状态', record['id']
            except ValueError:
                pass  # A damaged local original is also preserved, never replaced.
            canonical = {**{k: v for k, v in record.items() if k != 'lifecycle'}, 'format': 2}
            # Recognize copies made by older versions without rewriting either
            # original or its local lifecycle sidecar. Lifecycle is not content.
            variants = (canonical, {**canonical, 'format': 1},
                        {**canonical, 'lifecycle': 'active'}, {**canonical, 'lifecycle': 'archived'})
            identities = list(dict.fromkeys(hashlib.sha256(json.dumps(value,
                ensure_ascii=True, sort_keys=True).encode()).hexdigest()[:32] for value in variants))
            for identity in identities:
                copied = {**record, 'id': identity}
                copied_path = unlinked(self.directory / (identity + '.json'))
                if not copied_path.exists():
                    continue
                try:
                    if self.same_content(self.load(identity), copied):
                        return None, '同ID冲突副本已存在，双方均保留', identity
                except ValueError:
                    pass
            copied = {**record, 'id': identities[0]}
            if unlinked(self.directory / (copied['id'] + '.json')).exists():
                raise ValueError('草稿冲突副本身份已占用，原件仍保留；请先核对本机草稿')
            return copied, '同ID内容不同，保留双方并新增原始草稿副本', copied['id']

    def import_record(self, record):
        with self.lock:
            record = checked_saved_draft(record)
            addition, message, stored_id = self._resolve_import(record)
            if addition is not None:
                # The 200-record limit applies to one portable batch, not to the
                # user's lifetime of explicitly preserved unfinished work.
                unlinked(self.directory).mkdir(parents=True, exist_ok=True)
                # Exclusive creation closes the cross-process check/write race.
                path = unlinked(self.directory / (addition['id'] + '.json'))
                exclusive_create_bytes(path, json.dumps(addition, ensure_ascii=True, indent=2).encode())
                sync_directory(self.directory.parent)
            return {'id': stored_id, 'message': message,
                    'loaded': False, 'calculated': False, 'applied': False}

    def list(self, include_archived=False):
        if type(include_archived) is not bool:
            raise ValueError('草稿归档筛选不正确')
        with self.lock:
            if not self.directory.exists():
                return []
            unlinked(self.directory)
            rows = []
            for path in self.directory.glob('*.json'):
                if not DRAFT_ID.fullmatch(path.stem):
                    continue
                try:
                    value, original = self._read(path.stem)
                    lifecycle = self._lifecycle(path.stem, value, original)
                    if include_archived or lifecycle['state'] == 'active':
                        rows.append({**{key: value[key] for key in ('id', 'draft_kind', 'label', 'saved', 'surface_id')}, **lifecycle})
                except (ValueError, OSError) as exc:
                    rows.append({'id': path.stem, 'error': str(exc), 'saved': 0})
            return sorted(rows, key=lambda row: row['saved'], reverse=True)


class ExitRecoveryJournal:
    """Bounded recent raw reports, separate from explicitly saved user drafts."""
    def __init__(self, directory, saved_drafts, surface_active=None):
        self.directory, self.saved_drafts = Path(directory), saved_drafts
        self.preserved_directory = self.directory.with_name('exit-recovery-preserved')
        self.session_id = uuid.uuid4().hex
        self.surface_active = surface_active
        self.lock = threading.RLock()
        self.fingerprints = {}

    def identity(self, surface_id, session_id=None):
        return hashlib.sha256(((session_id or self.session_id) + '\0' + surface_id).encode()).hexdigest()[:32]

    def _storage_lock(self):
        directory = unlinked(self.directory)
        directory.mkdir(parents=True, exist_ok=True)
        return FileLock(unlinked(directory / '.lock'), timeout=1.0,
                        busy_message='自动草稿正在由另一个窗口处理，请稍后重试')

    def _path(self, identity):
        # A selector distinguishes interrupted bytes from the committed sibling.
        original = identity[:-8] if isinstance(identity, str) and identity.endswith('.pending') else identity
        if not isinstance(original, str) or not DRAFT_ID.fullmatch(original):
            raise ValueError('自动草稿身份不正确')
        return unlinked(self.directory / (original + '.json' + ('.pending' if original != identity else ''))), original

    def _files(self):
        directory = unlinked(self.directory)
        return [*directory.glob('*.json'), *directory.glob('*.json.pending')]

    @staticmethod
    def _bounded_bytes(path, maximum):
        path = unlinked(path)
        before = path.stat()
        if not stat.S_ISREG(before.st_mode) or before.st_size > maximum:
            raise ValueError('自动草稿文件不是普通文件或超过大小限制，原件保留')
        with path.open('rb') as stream:
            opened = os.fstat(stream.fileno())
            raw = stream.read(maximum + 1)
            after = os.fstat(stream.fileno())
        current = unlinked(path).stat()
        stamps = {(row.st_dev, row.st_ino, row.st_size, row.st_mtime_ns)
                  for row in (before, opened, after, current)}
        # Windows 3.12 stat/fstat can expose different ctime semantics for the
        # same stable file. Compare each API over time, retaining cross-API
        # identity, size and mtime checks; POSIX ctime remains cross-checked too.
        ctime_changed = (before.st_ctime_ns != current.st_ctime_ns
                         or opened.st_ctime_ns != after.st_ctime_ns)
        if os.name != 'nt':
            ctime_changed |= before.st_ctime_ns != opened.st_ctime_ns
        if len(raw) > maximum or len(raw) != before.st_size or len(stamps) != 1 or ctime_changed:
            raise ValueError('自动草稿文件正在变化或超过大小限制，原件保留；请重新核对')
        return raw

    def _raw(self, identity):
        path, _ = self._path(identity)
        return self._bounded_bytes(path, MAX_DRAFT_FILE)

    def _read(self, identity):
        _, original = self._path(identity)
        raw = self._raw(identity)
        return self._parse(original, raw), raw

    def read_checkpoint(self, identity):
        with self.lock:
            return self._read(identity)

    def _parse(self, original, raw):
        try:
            value = json.loads(raw)
            if (not isinstance(value, dict) or set(value) != {'format', 'kind', 'session_id', 'revision', 'record'}
                    or type(value['format']) is not int or value['format'] != 1
                    or value['kind'] != 'denghuo-recovery-checkpoint'
                    or not isinstance(value['session_id'], str) or not DRAFT_ID.fullmatch(value['session_id'])
                    or type(value['revision']) is not int or not 0 <= value['revision'] <= 2 ** 53):
                raise ValueError('自动草稿版本不兼容')
            record = checked_saved_draft(value['record'], original)
            if original != self.identity(record['surface_id'], value['session_id']):
                raise ValueError('自动草稿会话与窗口不匹配')
            return value
        except (UnicodeError, RecursionError, ValueError, OverflowError) as exc:
            raise ValueError('自动草稿无法核对，原件仍保留；尚未载入') from exc

    def checkpoint(self, surface_id, revision, dirty, draft, kind, label):
        if not isinstance(surface_id, str) or not SURFACE.fullmatch(surface_id):
            raise ValueError('自动草稿窗口身份不正确')
        identity = self.identity(surface_id)
        signature = None
        with self.lock:
            path = unlinked(self.directory / (identity + '.json'))
            interrupted = unlinked(self.directory / (identity + '.json.pending')).exists()
            if not dirty and not path.exists() and not interrupted:
                self.fingerprints.pop(identity, None)
                return False
            if dirty and draft is not None:
                draft = checked_draft(draft)
                signature = json.dumps([revision, draft, kind, label], ensure_ascii=True, sort_keys=True)
                known = self.fingerprints.get(identity)
                if known and known[0] == signature and path.exists() and not interrupted:
                    _, raw = self._read(identity)
                    if hashlib.sha256(raw).hexdigest() != known[1]:
                        raise ValueError('自动草稿落盘副本已变化，原件保留；请明确保存当前窗口的草稿副本')
                    return True
        with self.lock, self._storage_lock():
            path = unlinked(self.directory / (identity + '.json'))
            if unlinked(self.directory / (identity + '.json.pending')).exists():
                raise ValueError('自动草稿有中断副本，原件保留；请在未完成草稿中核对并明确归档后重试')
            if not dirty:
                if path.exists():
                    value, _ = self._read(identity)
                    if value['session_id'] != self.session_id or revision < value['revision']:
                        raise ValueError('自动草稿版本已变化，原件保留')
                    path.unlink()
                self.fingerprints.pop(identity, None)
                return False
            if draft is None:
                return False
            if path.exists():
                previous, _ = self._read(identity)
                if previous['session_id'] != self.session_id or revision < previous['revision']:
                    raise ValueError('自动草稿版本已变化，原件保留')
            record = {'format': 2, 'kind': 'denghuo-unfinished-draft', 'id': identity,
                'surface_id': surface_id, 'draft_kind': 'offline-native' if kind == 'native' else 'web-session',
                'label': '自动保留 · ' + label[:110], 'saved': time.time(), 'draft': draft, 'lifecycle': 'active'}
            value = {'format': 1, 'kind': 'denghuo-recovery-checkpoint', 'session_id': self.session_id,
                     'revision': revision, 'record': checked_saved_draft(record, identity)}
            size = len(json_bytes(value))
            directory = unlinked(self.directory)
            directory.mkdir(parents=True, exist_ok=True)
            files = self._files()
            # Reserve the physical write peak: a crash can retain both siblings.
            if (len(files) + 1 > MAX_RECOVERY_RECORDS
                    or sum(unlinked(item).stat().st_size for item in files) + size > MAX_RECOVERY_BYTES):
                raise ValueError('自动草稿空间已满；请在未完成草稿中核对并归档旧副本，已有原件保留')
            atomic_json(path, value)
            written, raw = self._read(identity)
            if written != value:
                raise ValueError('自动草稿写入核验未完成，原件保留；请明确保存当前窗口的草稿副本')
            self.fingerprints[identity] = (signature, hashlib.sha256(raw).hexdigest(), (revision, kind, label))
            return True

    def verify_checkpoint(self, surface_id, revision, dirty, draft, kind, label):
        """Recheck preserved bytes without writing or clearing an unchanged draft."""
        identity = self.identity(surface_id)
        with self.lock:
            path = unlinked(self.directory / (identity + '.json'))
            if unlinked(self.directory / (identity + '.json.pending')).exists():
                raise ValueError('自动草稿有中断副本，原件保留；请重新核对')
            if not dirty and not path.exists():
                return False
            known = self.fingerprints.get(identity)
            if not dirty or not known or known[2] != (revision, kind, label):
                raise ValueError('自动草稿落盘副本已变化，原件保留；请明确保存当前窗口的草稿副本')
            if draft is not None and known[0] != json.dumps([revision, draft, kind, label], ensure_ascii=True, sort_keys=True):
                raise ValueError('自动草稿内容与已确认版本不一致；原件保留')
            # The digest covers the exact file that passed full validation at checkpoint time.
            raw = self._raw(identity)
            if hashlib.sha256(raw).hexdigest() != known[1]:
                raise ValueError('自动草稿落盘副本已变化，原件保留；请明确保存当前窗口的草稿副本')
            return True

    def load(self, identity, expected_revision=None):
        # Internal inspection may omit a revision; interactive recovery always supplies one.
        with self.lock, self._storage_lock():
            value, raw = self._read(identity)
            if expected_revision is not None and not identity.endswith('.pending') and self._active_checkpoint(value):
                raise ValueError('原窗口已重新连接，请重新读取列表；当前输入和自动副本仍保留')
            if expected_revision is not None and hashlib.sha256(raw).hexdigest() != expected_revision:
                raise ValueError('自动草稿已更新，请重新读取列表；双方内容仍保留')
            # Return a captured copy of exactly the selected bytes, never a live reference.
            if self._raw(identity) != raw:
                raise ValueError('读取期间自动草稿已更新，请重新读取列表；双方内容仍保留')
            if expected_revision is not None and not identity.endswith('.pending') and self._active_checkpoint(value):
                raise ValueError('原窗口已重新连接，请重新读取列表；当前输入和自动副本仍保留')
            return copy.deepcopy(value['record'])

    def contains(self, identity):
        path, _ = self._path(identity)
        return path.exists()

    def _active_checkpoint(self, value):
        return (value['session_id'] == self.session_id
                and (self.surface_active is None or self.surface_active(value['record']['surface_id'])))

    def list(self):
        with self.lock:
            if not self.directory.exists():
                return []
            with self._storage_lock():
                rows = []
                for path in self._files():
                    pending = path.name.endswith('.json.pending')
                    original = path.name[:-13] if pending else path.stem
                    if not DRAFT_ID.fullmatch(original):
                        continue
                    identity = original + ('.pending' if pending else '')
                    try:
                        value, raw = self._read(identity)
                        if not pending and self._active_checkpoint(value):
                            continue
                        record = value['record']
                        rows.append({**{key: record[key] for key in ('draft_kind', 'label', 'saved', 'surface_id')},
                                     'id': identity, 'label': ('中断副本 · ' if pending else '') + record['label'],
                                     'state': 'active', 'state_revision': hashlib.sha256(raw).hexdigest(),
                                     'recovery': True, 'pending': pending})
                    except (ValueError, OSError) as exc:
                        row = {'id': identity, 'saved': 0, 'recovery': True, 'pending': pending,
                               'state': 'active', 'path': str(path), 'raw_preservable': False,
                               'label': '无法核对的中断副本' if pending else '无法核对的自动草稿', 'error': str(exc)}
                        try:
                            raw = self._raw(identity)
                            row.update(raw_preservable=True, bytes=len(raw),
                                       state_revision=hashlib.sha256(raw).hexdigest(),
                                       sha256=hashlib.sha256(raw).hexdigest())
                        except (ValueError, OSError) as read_error:
                            row['error'] = str(read_error)
                        rows.append(row)
            return sorted(rows, key=lambda row: row['saved'], reverse=True)

    def read_preserved(self, identity):
        """Verify the stored original bytes; never interpret them as a form."""
        if not isinstance(identity, str) or not DRAFT_ID.fullmatch(identity):
            raise ValueError('已保留原始文件身份不正确')
        with self.lock:
            metadata_raw = self._bounded_bytes(self.preserved_directory / (identity + '.json'), 4096)
            try:
                value = json.loads(metadata_raw)
                if (not isinstance(value, dict)
                        or set(value) != {'format', 'kind', 'id', 'source_name', 'saved', 'bytes', 'sha256'}
                        or type(value['format']) is not int or value['format'] != 1
                        or value['kind'] != 'denghuo-recovery-original' or value['id'] != identity
                        or not isinstance(value['source_name'], str)
                        or not re.fullmatch(r'[a-f0-9]{32}\.json(?:\.pending)?', value['source_name'])
                        or type(value['saved']) not in (int, float) or not 0 <= value['saved'] <= 32503680000
                        or not math.isfinite(value['saved'])
                        or type(value['bytes']) is not int or not 0 <= value['bytes'] <= MAX_DRAFT_FILE
                        or not isinstance(value['sha256'], str) or not re.fullmatch(r'[a-f0-9]{64}', value['sha256'])):
                    raise ValueError('已保留原始文件的核对记录不兼容')
            except (UnicodeError, RecursionError, ValueError) as exc:
                raise ValueError('已保留原始文件的核对记录无法读取，副本仍保留') from exc
            raw = self._bounded_bytes(self.preserved_directory / (identity + '.raw'), MAX_DRAFT_FILE)
            if len(raw) != value['bytes'] or hashlib.sha256(raw).hexdigest() != value['sha256']:
                raise ValueError('已保留原始文件大小或内容已变化，副本仍保留；尚未获取')
            if self._bounded_bytes(self.preserved_directory / (identity + '.json'), 4096) != metadata_raw:
                raise ValueError('原始文件的核对记录已变化，副本仍保留；请重新核对')
            return value, raw

    def list_preserved(self):
        with self.lock:
            if not self.preserved_directory.exists():
                return []
            directory = unlinked(self.preserved_directory)
            identities = {path.stem for pattern in ('*.json', '*.raw') for path in directory.glob(pattern)
                          if DRAFT_ID.fullmatch(path.stem)}
            rows = []
            for identity in sorted(identities):
                row = {'id': 'raw-' + identity, 'saved': 0, 'state': 'archived', 'raw_original': True,
                       'label': '已保留的原始自动草稿文件', 'path': str(directory / (identity + '.raw'))}
                try:
                    value, raw = self.read_preserved(identity)
                    row.update({key: value[key] for key in ('saved', 'source_name', 'bytes', 'sha256')})
                    row['state_revision'] = value['sha256']
                except (ValueError, OSError) as exc:
                    row['error'] = str(exc)
                rows.append(row)
            return sorted(rows, key=lambda row: row['saved'], reverse=True)

    def original(self, identity, expected_revision):
        if not isinstance(identity, str) or not identity.startswith('raw-'):
            raise ValueError('请选择已保留的原始文件')
        value, raw = self.read_preserved(identity[4:])
        if value['sha256'] != expected_revision:
            raise ValueError('原始文件已变化，请重新读取列表后核对')
        return {**value, 'path': str(self.preserved_directory / (value['id'] + '.raw'))}, raw

    @staticmethod
    def _write_original(path, raw):
        with unlinked(path).open('xb') as stream:
            if stream.write(raw) != len(raw):
                raise OSError('原始副本未完整写入，活动原件保留')
            stream.flush()
            os.fsync(stream.fileno())

    def preserve_raw(self, identity, expected_revision, confirmed):
        if confirmed is not True:
            raise ValueError('请先核对文件位置、字节数和摘要，并明确确认保留原始文件')
        with self.lock, self._storage_lock():
            path, original = self._path(identity)
            raw = self._raw(identity)
            digest = hashlib.sha256(raw).hexdigest()
            if digest != expected_revision:
                raise ValueError('自动草稿已更新，请重新读取列表；原件仍保留')
            try:
                self._parse(original, raw)
            except ValueError:
                pass
            else:
                raise ValueError('这是可核对的完整草稿，请使用载入或普通归档')
            stored = uuid.uuid4().hex
            value = {'format': 1, 'kind': 'denghuo-recovery-original', 'id': stored,
                     'source_name': path.name, 'saved': time.time(), 'bytes': len(raw), 'sha256': digest}
            directory = unlinked(self.preserved_directory)
            directory.mkdir(parents=True, exist_ok=True)
            self._write_original(directory / (stored + '.raw'), raw)
            self._write_original(directory / (stored + '.json'), json.dumps(value, ensure_ascii=True).encode())
            sync_directory(directory)
            sync_directory(directory.parent)
            checked, copied = self.read_preserved(stored)
            if checked != value or copied != raw:
                raise ValueError('原始副本尚未核对，活动原件保留')
            if self._raw(identity) != raw:
                raise ValueError('保留期间自动草稿已更新；旧原始副本已保留，新原件仍在活动列表，请重新核对')
            path.unlink()
            self.fingerprints.pop(original, None)
            return {'id': 'raw-' + stored, 'state': 'archived', 'state_revision': digest,
                    'raw_original': True, 'path': str(directory / (stored + '.raw')),
                    'bytes': len(raw), 'sha256': digest, 'applied': False}

    @staticmethod
    def _archive_id(identity, revision):
        # A committed checkpoint and its interrupted sibling can contain identical bytes.
        return hashlib.sha256(f'denghuo-archive\0{identity}\0{revision}'.encode()).hexdigest()[:32]

    def archived_receipt(self, identity, expected_revision):
        """Recover the receipt if the process died after consuming the checkpoint."""
        if (not isinstance(identity, str) or not DRAFT_ID.fullmatch(identity.removesuffix('.pending'))
                or not isinstance(expected_revision, str) or not re.fullmatch('[0-9a-f]{64}', expected_revision)):
            return None
        stored = self._archive_id(identity, expected_revision)
        with self.saved_drafts.lock:
            if not unlinked(self.saved_drafts.directory / (stored + '.json')).exists():
                return None
            # The lifecycle sidecar binds the archived bytes after the source is gone.
            if not unlinked(self.saved_drafts.directory / (stored + '.state.json')).is_file():
                raise ValueError('归档副本缺少字节核对记录，请重新核对')
            record, raw = self.saved_drafts._read(stored)
            state = self.saved_drafts._lifecycle(stored, record, raw)
            if record.get('lifecycle') != 'archived' or state['state'] != 'archived':
                raise ValueError('已发布副本的归档状态已变化，请重新核对')
            return {'id': stored, **state, 'applied': False}

    def archive(self, identity, expected_revision):
        with self.lock, self._storage_lock():
            try:
                value, raw = self._read(identity)
            except FileNotFoundError:
                receipt = self.archived_receipt(identity, expected_revision)
                if receipt is None:
                    raise
                return receipt
            if not identity.endswith('.pending') and self._active_checkpoint(value):
                raise ValueError('这是当前窗口的自动副本，请先保存或明确处理当前草稿')
            if hashlib.sha256(raw).hexdigest() != expected_revision:
                raise ValueError('自动草稿已更新，请重新读取列表；双方内容仍保留')
            stored = self._archive_id(identity, expected_revision)
            record = {**value['record'], 'format': 2, 'id': stored, 'lifecycle': 'archived'}
            with self.saved_drafts.lock:
                destination = unlinked(self.saved_drafts.directory / (stored + '.json'))
                expected_record = json.dumps(record, sort_keys=True)

                def checked_state():
                    published, archived_bytes = self.saved_drafts._read(stored)
                    if json.dumps(published, sort_keys=True) != expected_record:
                        raise ValueError('归档身份已有不同内容，归档与自动草稿双方保留')
                    state = self.saved_drafts._lifecycle(stored, published, archived_bytes)
                    if state['state'] != 'archived':
                        raise ValueError('已发布副本的归档状态已变化，自动草稿原件保留')
                    return state

                sidecar = unlinked(destination.with_suffix('.state.json'))
                if destination.exists():
                    existing = self._bounded_bytes(destination, MAX_DRAFT_FILE)
                    try:
                        json.loads(existing)
                    except (ValueError, RecursionError):
                        encoded = json.dumps(record, ensure_ascii=True, indent=2).encode()
                        # A sidecar, if present, must still authorize these exact
                        # archived bytes. A reactivated or conflicting copy wins.
                        if self.saved_drafts._lifecycle(stored, record, encoded)['state'] != 'archived':
                            raise ValueError('已发布副本的归档状态已变化，自动草稿原件保留')

                        # The non-hardlink fallback may have died mid-write. Keep its
                        # exact bytes outside the active list before retrying publication.
                        retained = destination.with_name(f'{stored}.partial-{uuid.uuid4().hex}.raw')
                        destination.rename(unlinked(retained))
                        sync_directory(destination.parent)
                        if self._bounded_bytes(retained, MAX_DRAFT_FILE) != existing:
                            raise ValueError('归档残件在隔离期间变化，残件与自动草稿均保留')
                    else:
                        checked_state()
                saved = self.saved_drafts.import_record(record)
                if saved['id'] != stored:
                    raise ValueError('归档副本尚未核对，自动草稿原件保留')
                state = checked_state()
                if not sidecar.exists():
                    self.saved_drafts.set_lifecycle(stored, 'archived', state['state_revision'])
                    state = checked_state()
                if os.name == 'posix':
                    # A previous exclusive creator may have died between its write and fsync.
                    with destination.open('rb') as stream:
                        os.fsync(stream.fileno())
                    sync_directory(destination.parent)
                    sync_directory(destination.parent.parent)
                if not identity.endswith('.pending') and self._active_checkpoint(value):
                    raise ValueError('原窗口已重新连接；归档副本与当前自动草稿都已保留，请重新读取列表')
                path, _ = self._path(identity)
                if self._raw(identity) != raw or checked_state() != state:
                    raise ValueError('归档期间自动草稿已更新或归档状态变化；双方原件保留，请重新读取')
                path.unlink()
                sync_directory(path.parent)
                return {'id': stored, **state, 'applied': False}


class ExitCoordinator:
    def __init__(self, finalize, save_draft, clock=time.time, on_finished=None, checkpoint=None, verify_checkpoint=None):
        self.finalize, self.save_draft, self.clock = finalize, save_draft, clock
        self.on_finished = on_finished
        self.checkpoint = checkpoint
        self.verify_checkpoint = verify_checkpoint
        self.lock = threading.RLock()
        self.surfaces = {}
        self.request = None
        self.phase, self.error, self.backup_result = 'idle', '', None
        # One ordered, bounded lane owns coordinator persistence. Never wait for
        # its disk calls while holding the in-memory coordination lock.
        self._persistence = []
        self._persistence_running = None
        self._persistence_worker = None
        self._persistence_idle = threading.Event()
        self._persistence_idle.set()
        self._sequence = 0
        self._finalize_thread = None

    def flush_checkpoints(self, timeout=5):
        """Wait a bounded time for queued preservation, without claiming success."""
        return self._persistence_idle.wait(timeout)

    def wait_finalize(self, timeout=5):
        """Wait for any running exit-finalization thread to settle before cleanup."""
        with self.lock:
            thread = self._finalize_thread
        if thread is not None and thread.is_alive():
            thread.join(timeout)
        return thread is None or not thread.is_alive()

    def _job(self, surface, *, request_id=None, decision=None, offline=False, verify_only=False):
        self._sequence += 1
        return {'surface': surface, 'version': surface['version'], 'sequence': self._sequence,
                'surface_id': surface['surface_id'], 'revision': surface['revision'],
                'dirty': surface['dirty'], 'draft': None if verify_only else copy.deepcopy(surface['draft']),
                'kind': surface['kind'], 'label': surface['label'],
                'request_id': request_id, 'decision': decision, 'offline': offline, 'verify_only': verify_only,
                'done': threading.Event(), 'error': None, 'saved': None}

    def _enqueue(self, job):
        # Coalesce automatic work by identity, including closed/reopened windows.
        # Explicit decisions remain ordered barriers and are never silently lost.
        old = [item for item in self._persistence
               if item['surface_id'] == job['surface_id'] and item['request_id'] is None]
        remaining = [item for item in self._persistence
                     if item['surface_id'] != job['surface_id'] or item['request_id'] is not None]
        covered = {item['surface_id'] for item in [*remaining, job]}
        # Closed clean-window churn must not consume the slots needed to restore
        # live dirty input when cancellation wins an already-running clear.
        reserved = sum(surface['dirty'] and surface['restore_required']
                       and surface['surface_id'] not in covered
                       for surface in self.surfaces.values())
        if len(remaining) + 1 + reserved > 32:
            raise ValueError('自动草稿处理队列已满，当前输入仍保留；请稍后重试或明确保存副本')
        self._persistence[:] = [*remaining, job]
        for item in old:
            item['done'].set()
        surface = job['surface']
        if job['request_id'] is not None and surface['dirty']:
            surface['restore_required'] = True
        surface['operation'] = job['sequence']
        if not job['verify_only']:
            surface.update(recovery_pending=True, recovery_saved=False)
        self._persistence_idle.clear()
        if self._persistence_worker is None:
            self._persistence_worker = threading.Thread(target=self._persist,
                name='exit-draft-persistence', daemon=True)
            self._persistence_worker.start()

    def _schedule_checkpoint(self, surface):
        if self.checkpoint is None:
            return
        # A duplicate heartbeat must neither multiply work nor invalidate an
        # explicit decision. Changed content has a separate version counter.
        pending = [*self._persistence]
        if self._persistence_running is not None:
            pending.append(self._persistence_running)
        if any(item['surface'] is surface and item['version'] == surface['version']
               for item in pending):
            return
        complete = surface['completed_version'] == surface['version'] and not surface['recovery_error']
        if complete and self.verify_checkpoint is None:
            return
        try:
            self._enqueue(self._job(surface, verify_only=complete))
        except ValueError as exc:
            surface.update(recovery_pending=False, recovery_saved=False,
                           recovery_error=self._preservation_error(exc))

    @staticmethod
    def _preservation_error(exc):
        return '自动保留草稿尚未完成：' + str(exc) + '。当前窗口输入仍保留，请明确保存副本。'

    def _current_decision(self, job):
        self._check_request(job['request_id'])
        surface = self.surfaces.get(job['surface_id'])
        if surface is not job['surface'] or surface['version'] != job['version']:
            raise ValueError('窗口或草稿版本已变化，请重新确认；已保存的副本仍保留')
        return surface

    def _persist(self):
        while True:
            with self.lock:
                if not self._persistence:
                    self._persistence_running = self._persistence_worker = None
                    self._persistence_idle.set()
                    return
                job = self._persistence.pop(0)
                self._persistence_running = job
            try:
                if job['request_id'] is not None:
                    with self.lock:
                        self._current_decision(job)
                    if job['offline'] and job['decision'] == 'save':
                        job['saved'] = self.save_draft(job['surface_id'], 'offline-' + job['kind'],
                                                      job['label'], job['draft'])
                    with self.lock:
                        self._current_decision(job)
                saved = False
                checkpoint = self.verify_checkpoint if job['verify_only'] else self.checkpoint
                if checkpoint is not None:
                    saved = checkpoint(job['surface_id'], job['revision'],
                        job['dirty'] if job['request_id'] is None else False,
                        job['draft'], job['kind'], job['label'])
                with self.lock:
                    surface = job['surface']
                    if job['request_id'] is not None:
                        surface = self._current_decision(job)
                        surface['ack'] = ('saved' if job['decision'] == 'save' else job['decision'])
                    if (self.surfaces.get(job['surface_id']) is surface
                            and surface['version'] == job['version']
                            and surface['operation'] == job['sequence']):
                        surface.update(recovery_saved=saved, recovery_pending=False, recovery_error='')
                        surface['completed_version'] = (job['version'] if job['request_id'] is None
                            and (saved or not job['dirty']) else None)
                        if job['request_id'] is None and (saved or not job['dirty']):
                            surface['restore_required'] = False
                    if job['request_id'] is not None:
                        self._finish_if_ready()
            except Exception as exc:
                job['error'] = exc
                with self.lock:
                    surface = job['surface']
                    if (self.surfaces.get(job['surface_id']) is surface
                            and surface['version'] == job['version']
                            and surface['operation'] == job['sequence']):
                        surface.update(recovery_saved=False, recovery_pending=False,
                                       recovery_error=self._preservation_error(exc))
            finally:
                job['done'].set()

    def _wait_decision(self, job):
        job['done'].wait()
        if job['error'] is not None:
            raise job['error']

    def _identity(self, surface_id):
        if not isinstance(surface_id, str) or not SURFACE.fullmatch(surface_id):
            raise ValueError('窗口身份不正确')
        return surface_id

    def register(self, surface_id, *, kind='web', label='', notify=None):
        surface_id = self._identity(surface_id)
        if kind not in ('web', 'native'):
            raise ValueError('窗口类型不正确')
        label = bounded_text(label, 120, '窗口名称')
        with self.lock:
            if self.phase in ('backing-up', 'finished'):
                raise ValueError('正在结束本次辅助，请等待；尚未提交的草稿仍在当前窗口')
            if surface_id not in self.surfaces:
                self._prune_clean()
                if len(self.surfaces) >= 32:
                    raise ValueError('打开的编辑窗口过多，请先关闭不用的面板')
                self.surfaces[surface_id] = {'surface_id': surface_id, 'kind': kind, 'label': label or '编辑窗口',
                    'revision': 0, 'dirty': False, 'draft': None, 'last_seen': self.clock(),
                    'closed': False, 'notify': notify, 'ack': None, 'recovery_saved': False, 'recovery_error': '',
                    'recovery_pending': False, 'version': 0, 'operation': 0, 'restore_required': False,
                    'completed_version': None}
            else:
                surface = self.surfaces[surface_id]
                if surface['kind'] != kind:
                    raise ValueError('窗口身份与类型不匹配')
                surface.update(last_seen=self.clock(), closed=False)
                if notify is not None:
                    surface['notify'] = notify
                if label:
                    surface['label'] = label
            return self.status()

    def heartbeat(self, surface_id, revision):
        with self.lock:
            surface = self.surfaces.get(self._identity(surface_id))
            if (not surface or surface['kind'] != 'web' or surface['closed'] or surface['draft'] is None
                    or type(revision) is not int or revision != surface['revision']):
                return {'exit': self.status(), 'need_full_draft': True}
            surface['last_seen'] = self.clock()
            # Continue checking the journal on disk even with a matching browser receipt.
            if self.phase not in ('backing-up', 'finished') and not surface['ack']:
                self._schedule_checkpoint(surface)
            return {'exit': self.status(), 'need_full_draft': False}

    def report(self, surface_id, revision, dirty, *, draft=None, label=None, kind='web'):
        if type(revision) is not int or not 0 <= revision <= 2 ** 53 or type(dirty) is not bool:
            raise ValueError('草稿版本或修改状态不正确')
        if draft is not None:
            draft = checked_draft(draft)
        with self.lock:
            self.register(surface_id, kind=kind, label=label or '')
            surface = self.surfaces[surface_id]
            if revision < surface['revision']:
                raise ValueError('草稿版本已变化，请重新确认当前窗口')
            changed = ((revision, dirty) != (surface['revision'], surface['dirty'])
                       or draft is not None and draft != surface['draft'])
            if (revision == surface['revision'] and surface['draft'] is not None
                    and draft is not None and draft != surface['draft']):
                raise ValueError('草稿内容已变化，请更新草稿版本')
            surface.update(revision=revision, dirty=dirty, last_seen=self.clock(), closed=False)
            if draft is not None:
                surface['draft'] = draft
            if changed:
                surface['ack'] = None
                surface['version'] += 1
            if self.checkpoint is not None and (self.phase != 'confirming' or surface['ack'] is None):
                self._schedule_checkpoint(surface)
            return self.status()

    def unregister(self, surface_id, revision, dirty, *, draft=None):
        with self.lock:
            surface = self.surfaces.get(self._identity(surface_id))
            if surface is None:
                return self.status()
            self.report(surface_id, revision, dirty, draft=draft, kind=surface['kind'])
            if dirty:
                surface['closed'], surface['ack'] = True, None
            else:
                self.surfaces.pop(surface_id)
            self._finish_if_ready()
            return self.status()

    def _prune_clean(self):
        now = self.clock()
        for key, surface in list(self.surfaces.items()):
            if not surface['dirty'] and now - surface['last_seen'] > CLEAN_LEASE_SECONDS:
                self.surfaces.pop(key)

    def start(self, initiator='native', reason='结束本次辅助'):
        callbacks = []
        with self.lock:
            if self.phase in ('confirming', 'backing-up', 'finished'):
                return self.status()
            self._prune_clean()
            self.request = {'id': uuid.uuid4().hex, 'reason': bounded_text(reason, 120, '退出原因'),
                            'initiator': bounded_text(initiator, 80, '发起窗口')}
            self.phase, self.error, self.backup_result = 'confirming', '', None
            for surface in self.surfaces.values():
                surface['ack'] = None
                if surface['notify'] is not None and not surface['closed']:
                    callbacks.append(surface['notify'])
            state = self.status()
        for callback in callbacks:
            try:
                callback(copy.deepcopy(state))
            except Exception:
                # A failed UI delivery never counts as permission to discard.
                with self.lock:
                    self.error = '有窗口暂时无法响应退出确认；请取消，或明确保存/放弃其最近上报的草稿。'
        with self.lock:
            self._finish_if_ready()
            return self.status()

    def acknowledge(self, request_id, surface_id, decision, revision):
        with self.lock:
            self._check_request(request_id)
            surface = self.surfaces.get(self._identity(surface_id))
            if surface is None or type(revision) is not int or not 0 <= revision <= 2 ** 53:
                raise ValueError('窗口或草稿版本已变化，请重新确认')
            if decision == 'cancel':
                self.phase = 'cancelled'
                self.error = ''
                cancelled = [item for item in self._persistence if item['request_id'] == request_id]
                self._persistence[:] = [item for item in self._persistence if item['request_id'] != request_id]
                for item in cancelled:
                    item['error'] = ValueError('退出确认已过期，请重新发起')
                    item['done'].set()
                # An already-running unlink cannot be interrupted. Restore dirty
                # input behind it, including previously acknowledged surfaces.
                for current in self.surfaces.values():
                    if current['dirty']:
                        current['ack'] = None
                        if self.checkpoint is not None:
                            if current['restore_required']:
                                try:
                                    self._enqueue(self._job(current))
                                except ValueError as exc:
                                    current.update(recovery_pending=False, recovery_saved=False,
                                                   recovery_error=self._preservation_error(exc))
                            else:
                                self._schedule_checkpoint(current)
                return self.status()
            if revision != surface['revision']:
                raise ValueError('窗口或草稿版本已变化，请重新确认')
            if decision not in ('clean', 'saved', 'discard'):
                raise ValueError('请选择保存副本、取消或明确放弃')
            if decision == 'clean' and surface['dirty']:
                raise ValueError('当前窗口仍有未保存草稿，请明确选择处理方式')
            job = self._job(surface, request_id=request_id, decision=decision)
            self._enqueue(job)
        self._wait_decision(job)
        with self.lock:
            return self.status()

    def _check_request(self, request_id):
        if self.phase != 'confirming' or self.request is None or request_id != self.request['id']:
            raise ValueError('退出确认已过期，请重新发起')

    def resolve_offline(self, request_id, surface_id, decision, revision):
        with self.lock:
            self._check_request(request_id)
            surface = self.surfaces.get(self._identity(surface_id))
            if (surface is None or type(revision) is not int or revision != surface['revision']
                    or (not surface['closed'] and self.clock() - surface['last_seen'] <= ONLINE_SECONDS)):
                raise ValueError('该窗口仍在响应或草稿已更新，请在对应窗口确认')
            if decision == 'save':
                if surface['draft'] is None:
                    raise ValueError('没有可保存的已上报草稿；请取消并返回原窗口，或明确放弃')
            elif decision == 'discard':
                pass
            else:
                raise ValueError('请明确保存最近上报的草稿或放弃')
            job = self._job(surface, request_id=request_id, decision=decision, offline=True)
            self._enqueue(job)
        self._wait_decision(job)
        with self.lock:
            return {'exit': self.status(), 'saved': job['saved']}

    def _finish_if_ready(self):
        if self.phase != 'confirming':
            return
        self._prune_clean()
        if all(surface['ack'] is not None for surface in self.surfaces.values()):
            self.phase = 'backing-up'
            # Finalization runs off the HTTP/UI thread. No further editing is accepted.
            self._finalize_thread = threading.Thread(target=self._finalize, name='exit-finalize', daemon=True)
            self._finalize_thread.start()

    def _finalize(self):
        try:
            result = self.finalize()
        except Exception:
            result = {'ok': False, 'state': 'failed', 'error': '结束时的最后一次备份未完成；已有备份与活动存档原件仍保留。'}
        with self.lock:
            self.backup_result = result
            self.phase = 'finished'
            self.error = result.get('error', '')
            state = self.status()
            callbacks = [surface['notify'] for surface in self.surfaces.values() if surface['notify'] is not None]
        for callback in callbacks:
            try:
                callback(copy.deepcopy(state))
            except Exception:
                pass
        if self.on_finished is not None:
            self.on_finished(result)

    def is_online(self, surface_id):
        with self.lock:
            surface = self.surfaces.get(surface_id)
            return (surface is not None and not surface['closed']
                    and self.clock() - surface['last_seen'] <= ONLINE_SECONDS)

    def status(self):
        with self.lock:
            now = self.clock()
            participants = []
            for surface in self.surfaces.values():
                row = {key: surface[key] for key in ('surface_id', 'kind', 'label', 'revision', 'dirty', 'last_seen', 'ack')}
                row['online'] = not surface['closed'] and now - surface['last_seen'] <= ONLINE_SECONDS
                row['has_recovery_draft'] = surface['draft'] is not None
                row['has_reported_draft'] = surface['draft'] is not None
                row['recovery_saved'] = surface['recovery_saved']
                row['recovery_pending'] = surface['recovery_pending']
                row['recovery_error'] = surface['recovery_error']
                if self.checkpoint is not None:
                    row['has_recovery_draft'] = surface['recovery_saved']
                participants.append(row)
            return copy.deepcopy({**(self.request or {'id': None, 'reason': '', 'initiator': ''}),
                                  'phase': self.phase, 'participants': participants,
                                  'backup_result': self.backup_result, 'error': self.error})
