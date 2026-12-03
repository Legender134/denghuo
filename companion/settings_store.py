"""Durable storage and compare-and-swap publication of connection settings."""
from datetime import datetime, timedelta, timezone
import hashlib
import json
import logging
from pathlib import Path
import time
import uuid

from .fs_safety import FileLock, assert_unlinked as unlinked, exclusive_create_bytes, staged_bytes, sync_directory
from .play_state import SettingsConflict
from .saves import default_root

CST = timezone(timedelta(hours=8))
DEFAULTS = {"save_root": str(default_root()), "slot": "auto", "mode": "save", "reveal": False,
            "always_on_top": False, "stop_at": "", "startup_surface": "native", "backup_root": ""}


def validate_settings(patch, *, require_existing_root=True):
    if not isinstance(patch, dict) or set(patch) - set(DEFAULTS):
        raise ValueError("包含不支持的设置")
    clean = {}
    for key, value in patch.items():
        if key == "backup_root":
            from .backup_destination import normalize_root
            clean[key] = normalize_root(value)
        elif key == "save_root":
            if not isinstance(value, str) or not value.strip() or len(value) > 1000:
                raise ValueError("请输入存档目录")
            path = Path(value.strip()).expanduser()
            standard = path.resolve() == Path(DEFAULTS['save_root']).resolve()
            if require_existing_root and not path.is_dir() and (not standard or path.exists()):
                raise ValueError("存档目录不存在")
            if path.name.startswith("game") and (path / "game.dat").exists():
                path = path.parent
            clean[key] = str(path.resolve())
        elif key == "slot":
            if value != "auto" and (type(value) is not int or value not in range(1, 7)):
                raise ValueError("槽位必须是自动或 1–6")
            clean[key] = value
        elif key == "mode":
            if value not in ("save", "manual"):
                raise ValueError("不支持的模式")
            clean[key] = value
        elif key == "startup_surface":
            if value not in ("panel", "native"):
                raise ValueError("请选择完整面板或桌面窗口作为启动入口")
            clean[key] = value
        elif key in ("reveal", "always_on_top"):
            if not isinstance(value, bool):
                raise ValueError("开关值必须是布尔值")
            clean[key] = value
        elif key == "stop_at":
            if not isinstance(value, str):
                raise ValueError("截止时间格式不正确")
            if value:
                try:
                    parsed = datetime.fromisoformat(value)
                except ValueError as exc:
                    raise ValueError("截止时间格式不正确") from exc
                if parsed.tzinfo is None:
                    parsed = parsed.replace(tzinfo=CST)
                value = parsed.astimezone(CST).isoformat()
            clean[key] = value
    return clean


class SettingsStore:
    def __init__(self, path):
        self.config_path = Path(path)
        self.disk_fingerprint = None

    @staticmethod
    def fingerprint(raw):
        # Oversized invalid settings retain their bounded startup fingerprint.
        return hashlib.sha256(raw[:65537]).digest() if raw is not None else None

    def read_bytes(self, *, full=False):
        try:
            with unlinked(self.config_path).open('rb') as stream:
                return stream.read() if full else stream.read(65537)
        except FileNotFoundError:
            return None

    @staticmethod
    def decode(raw):
        settings = dict(DEFAULTS)
        if raw is not None:
            if len(raw) > 65536:
                raise ValueError('设置文件过大')
            settings.update(validate_settings(json.loads(raw.decode('utf-8-sig')), require_existing_root=False))
        settings['mode'] = 'save'
        if settings['stop_at'] and datetime.fromisoformat(settings['stop_at']).timestamp() <= time.time():
            settings['stop_at'] = ''
        return settings

    def load(self):
        try:
            raw = self.read_bytes()
            self.disk_fingerprint = self.fingerprint(raw)
            return self.decode(raw), ''
        except (OSError, ValueError, RecursionError):
            return self.decode(None), '助手设置无法读取，已暂停自动读档。请在「连接设置」中确认存档目录和槽位后保存；原配置会先备份。'

    def read_saved(self):
        raw = self.read_bytes()
        if raw is None and self.disk_fingerprint is not None:
            raise SettingsConflict('已保存的配置文件被移除，尚未改用默认设置；请核对原配置。')
        try:
            return raw, self.decode(raw)
        except (ValueError, RecursionError) as exc:
            raise ValueError('磁盘上的连接设置无法读取，当前草稿和原配置仍保留；请核对配置文件后重试。') from exc

    def storage_lock(self):
        unlinked(self.config_path.parent).mkdir(exist_ok=True, parents=True)
        target = unlinked(self.config_path.with_name(self.config_path.name + '.lock'))
        return FileLock(target, busy_error=SettingsConflict,
                        busy_message='另一个助手正在保存或重新读取连接设置，请稍后重试；当前草稿仍保留。')

    def persist_locked(self, updated, publish, *, state_lock, check_current, on_uncertain, recovery=False):
        """Prepare outside the state lock and roll back only bytes owned by this write."""
        def read():
            raw = self.read_bytes(full=recovery)
            if not recovery and raw is not None and len(raw) > 65536:
                raise SettingsConflict('设置文件过大或在保存期间变化，原件仍保留')
            return raw

        def retain(raw, kind):
            if raw is not None:
                target = self.config_path.with_name(f'{self.config_path.stem}.{kind}-{uuid.uuid4().hex}.json')
                exclusive_create_bytes(unlinked(target), raw)
                return target
        def digest(raw):
            return hashlib.sha256(raw).digest() if raw is not None else None
        check_current()
        unlinked(self.config_path.parent).mkdir(exist_ok=True, parents=True)
        original = read()
        if self.fingerprint(original) != self.disk_fingerprint:
            raise SettingsConflict('磁盘上的连接设置已被另一个助手或程序更新，尚未覆盖；草稿仍保留，请点击「重新载入已保存设置」后核对。')
        submitted = json.dumps(updated, ensure_ascii=False, indent=2).encode('utf-8')
        with staged_bytes(self.config_path, submitted) as temporary:
            try:
                backup = retain(original, 'recovery') if recovery else None
            except OSError as exc:
                raise ValueError('原配置备份失败，尚未覆盖。请检查设置目录的访问权限。') from exc
            check_current()
            if digest(read()) != digest(original):
                raise SettingsConflict('设置文件已被其他程序更改，尚未覆盖；请重新载入并核对原件')
            check_current()
            try:
                temporary.replace(unlinked(self.config_path))
                sync_directory(self.config_path.parent)
                if digest(read()) != digest(submitted):
                    raise SettingsConflict('设置文件在提交期间被其他程序更改，尚未发布；原件仍保留')
                with state_lock:
                    check_current()
                    publish(backup)
                    self.disk_fingerprint = self.fingerprint(submitted)
            except Exception as exc:
                try:
                    current = read()
                    if digest(current) != digest(original) and digest(current) == digest(submitted):
                        retain(submitted, 'cancelled')
                        if original is None:
                            # This exact file was created by this cancelled operation.
                            if digest(read()) == digest(submitted):
                                unlinked(self.config_path).unlink()
                        else:
                            rollback = retain(original, 'rollback')
                            if digest(read()) == digest(submitted):
                                rollback.replace(self.config_path)
                    uncertain = digest(read()) != digest(original)
                    if uncertain:
                        retain(original, 'prior')
                        retain(submitted, 'cancelled')
                except (OSError, ValueError) as rollback_error:
                    try:
                        retain(original, 'prior')
                        retain(submitted, 'cancelled')
                    except (OSError, ValueError):
                        logging.exception('Could not preserve configuration transaction copies')
                    raise SettingsConflict(on_uncertain()) from rollback_error
                if uncertain:
                    raise SettingsConflict(on_uncertain()) from exc
                raise
