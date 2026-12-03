"""Visible companion geometry, separate from game and personal preferences."""
from __future__ import annotations

import copy
import json
import logging
import os
import hashlib
import time
from pathlib import Path
import threading

from .backups import atomic_json, unlinked
from .fs_safety import FileLock, json_bytes, sync_directory

MAX_LAYOUT_BYTES = 8192


DEFAULT = {'width': 310, 'height': 300, 'x': None, 'y': None,
           'game_x': 16, 'game_y': 16, 'collapsed': False, 'page': 'overview',
           'brief_width': 310, 'brief_height': 240, 'brief_auto': True, 'text_scale': 100,
           'follow_default': True, 'reader_auto': True}
PREVIOUS_KEYS = set(DEFAULT) - {'reader_auto'}
LEGACY_KEYS = PREVIOUS_KEYS - {'brief_width', 'brief_height', 'brief_auto', 'text_scale', 'follow_default'}
PAGES = {'overview', 'inventory', 'lookup', 'equipment', 'alchemy', 'character',
         'floor', 'map', 'backups', 'plans', 'settings'}


def validate(raw):
    if not isinstance(raw, dict) or set(raw) not in (set(DEFAULT), PREVIOUS_KEYS, LEGACY_KEYS):
        raise ValueError('窗口布局格式不兼容；原件保留')
    raw = copy.deepcopy(raw)
    if set(raw) == LEGACY_KEYS:
        custom = (raw.get('width'), raw.get('height')) != (380, 460)
        raw.update(brief_width=raw['width'] if custom else 310,
                   brief_height=raw['height'] if custom else 240,
                   brief_auto=not custom, text_scale=100, follow_default=raw.get('x') is None)
    # Earlier layouts have no automatic-reader preference; keep their chosen size.
    raw.setdefault('reader_auto', False)
    for key in ('width', 'height', 'x', 'y', 'game_x', 'game_y'):
        value = raw[key]
        if key in ('x', 'y') and value is None:
            continue
        low, high = (280 if key == 'width' else 180, 2400) if key in ('width', 'height') else (-32768, 32768)
        if type(value) is not int or not low <= value <= high:
            raise ValueError('窗口布局超出可用范围；原件保留')
    if type(raw['collapsed']) is not bool or raw['page'] not in PAGES:
        raise ValueError('窗口布局状态不兼容；原件保留')
    for key, low in (('brief_width', 280), ('brief_height', 140)):
        if type(raw[key]) is not int or not low <= raw[key] <= 2400:
            raise ValueError('随行简报尺寸超出可用范围；原件保留')
    if type(raw['reader_auto']) is not bool or type(raw['follow_default']) is not bool or type(raw['brief_auto']) is not bool or type(raw['text_scale']) is not int or raw['text_scale'] not in (100, 115, 130):
        raise ValueError('随行显示设置不兼容；原件保留')
    if (raw['x'] is None) != (raw['y'] is None):
        raise ValueError('窗口位置不完整；原件保留')
    return copy.deepcopy(raw)


def _layout_bytes(path):
    try:
        with unlinked(path).open('rb') as stream:
            return stream.read(MAX_LAYOUT_BYTES + 1)
    except FileNotFoundError:
        return None


def _stream_digest(path, target=None):
    digest = hashlib.sha256()
    with unlinked(path).open('rb') as source:
        while chunk := source.read(65536):
            digest.update(chunk)
            if target is not None and target.write(chunk) != len(chunk):
                raise OSError('布局原件副本未完整写入')
    return digest.hexdigest()


def _preserve_layout(path):
    expected = _stream_digest(path)
    preserved = path.with_name(f'companion-window.before-reset-{time.time_ns()}-{expected[:12]}.json')
    with unlinked(preserved).open('xb') as target:
        copied = _stream_digest(path, target)
        target.flush()
        os.fsync(target.fileno())
    sync_directory(path.parent)
    if copied != expected or _stream_digest(preserved) != expected or _stream_digest(path) != expected:
        raise ValueError('布局在恢复默认期间变化；原件与副本均保留，请重试')


class WindowLayout:
    def __init__(self, config):
        self.path = Path(config).with_name('companion-window.json')
        self.lock_path = self.path.with_suffix('.lock')
        self.values, self.error = copy.deepcopy(DEFAULT), ''
        self.lock, self.pending, self.stop = threading.Lock(), threading.Event(), threading.Event()
        self.idle = threading.Event()
        self.idle.set()
        self.original = None
        self.reset_requested = False
        try:
            raw = None
            if self.path.parent.exists():
                with FileLock(self.lock_path):
                    raw = _layout_bytes(self.path)
            if raw is not None:
                if len(raw) > MAX_LAYOUT_BYTES:
                    raise ValueError('窗口布局文件过大；原件保留')
                self.values = validate(json.loads(raw))
                self.original = raw
        except (ValueError, OSError) as exc:
            self.error = str(exc)
        self.worker = threading.Thread(target=self.persist, daemon=True, name='companion-layout')
        self.worker.start()

    def update(self, raw, reset=False):
        value = validate(raw)
        with self.lock:
            self.values = value
            self.reset_requested = self.reset_requested or reset
            self.idle.clear()
            self.pending.set()

    def persist(self):
        while True:
            self.pending.wait(.2)
            if self.pending.is_set():
                with self.lock:
                    self.pending.clear()
                    value = copy.deepcopy(self.values)
                    reset, self.reset_requested = self.reset_requested, False
                try:
                    unlinked(self.path.parent).mkdir(parents=True, exist_ok=True)
                    with FileLock(self.lock_path):
                        current = _layout_bytes(self.path)
                        if current != self.original and (not reset or current is None):
                            raise ValueError('布局文件已被外部修改；本次位置仍保留，原文件未覆盖。')
                        if current != self.original:
                            _preserve_layout(self.path)
                        atomic_json(self.path, value)
                        written = json_bytes(value)
                        if _layout_bytes(self.path) != written:
                            raise ValueError('布局在保存期间变化，请重新核对')
                        self.original, self.error = written, ''
                except (ValueError, OSError) as exc:
                    self.error = '布局尚未保存：' + str(exc)
                    logging.warning(self.error)
                finally:
                    with self.lock:
                        if not self.pending.is_set():
                            self.idle.set()
            if self.stop.is_set() and not self.pending.is_set():
                return

    def flush(self, timeout):
        """Wait for the latest queued write attempt; errors remain visible in error."""
        return self.idle.wait(timeout)

    def close(self):
        self.stop.set()
        self.worker.join(1)
        return not self.worker.is_alive()
