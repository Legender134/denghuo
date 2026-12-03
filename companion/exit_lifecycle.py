"""Bounded final backup capture and durable receipt for one assistant session."""
import copy
import json
import logging
import threading
import time


def lifecycle_attribute(name):
    """Keep existing Session attributes backed by the lifecycle's single state."""
    return property(lambda session: getattr(session.exit_lifecycle, name),
                    lambda session, value: setattr(session.exit_lifecycle, name, value))


class ExitLifecycle:
    def __init__(self, receipt_path, backup_gate, backup_context):
        self.receipt_path = receipt_path
        self.backup_gate = backup_gate
        self.backup_context = backup_context
        self.requested = threading.Event()
        self.lock = threading.RLock()
        self.done = threading.Event()
        self.thread = None
        self.deadline = None
        self.result = None
        self.capture_result = None
        self.backup_result = None
        self.receipt_thread = None
        self.receipt_done = threading.Event()
        self.receipt_error = ''
        self.captured = []
        self.global_result = None
        self.started = False

    def previous_notice(self):
        try:
            with self.receipt_path.open('rb') as stream:
                receipt_raw = stream.read(32769)
            if len(receipt_raw) > 32768:
                raise ValueError('退出记录过大')
            receipt = json.loads(receipt_raw)
            if receipt.get('format') == 1 and receipt.get('backup', {}).get('ok') is False:
                return '上次结束时的最后一次备份未完成。已有备份与活动存档原件仍保留；请检查存档历史和备份状态。'
        except FileNotFoundError:
            pass
        except (OSError, ValueError, AttributeError, RecursionError):
            logging.warning('Last exit record could not be read; original retained')
        return ''

    def record_capture(self, row):
        with self.lock:
            if self.backup_result is None and time.monotonic() < self.deadline:
                self.captured.append(copy.deepcopy(row))

    def record_global_capture(self, result):
        with self.lock:
            if self.backup_result is None and time.monotonic() < self.deadline:
                self.global_result = copy.deepcopy(result)

    def capture_for_shutdown(self, deadline):
        result = None
        try:
            if not self.backup_gate.acquire(timeout=max(0, deadline - time.monotonic())):
                return
            try:
                context = self.backup_context(deadline)
                if context is None:
                    return
                root, config_error, manager, allow_missing_default = context
                result = ({'ok': False, 'state': 'configuration-error', 'captured': [],
                           'error': '最后一次备份未完成：连接设置尚未修复；已有原件仍保留。'}
                          if config_error else manager.final_capture(root, deadline,
                              allow_missing_default=allow_missing_default,
                              on_capture=self.record_capture,
                              on_global_capture=self.record_global_capture))
            finally:
                self.backup_gate.release()
        except Exception:
            logging.exception('Final backup capture failed')
            with self.lock:
                captured = copy.deepcopy(self.captured)
                global_result = copy.deepcopy(self.global_result)
            result = {'ok': False, 'state': 'partial' if captured or global_result and global_result.get('raw_retained') else 'failed', 'captured': captured,
                      'global_progress': global_result,
                      'error': '最后一次备份未完成；已有备份与活动存档原件仍保留。'}
        finally:
            with self.lock:
                if result is not None and self.backup_result is None and time.monotonic() < deadline:
                    self.capture_result = result
            self.done.set()

    def write_receipt(self, result):
        from .backups import atomic_json, unlinked
        try:
            unlinked(self.receipt_path.parent).mkdir(parents=True, exist_ok=True)
            atomic_json(self.receipt_path,
                        {'format': 1, 'finished': time.time(), 'backup': result})
        except (OSError, ValueError):
            with self.lock:
                self.receipt_error = '退出检查记录无法写入；请查看本次运行日志。'
            logging.exception('Could not record last exit backup result')
        finally:
            self.receipt_done.set()

    def prepare_shutdown(self, timeout=3):
        """Bound the waiting time even if a filesystem call cannot return promptly."""
        deadline = time.monotonic() + min(3, max(0, timeout))
        self.requested.set()
        self.started = True
        with self.lock:
            if self.thread is None:
                self.deadline = deadline
                self.thread = threading.Thread(target=self.capture_for_shutdown,
                    args=(deadline,), name='last-save-capture', daemon=True)
                self.thread.start()
            deadline = min(deadline, self.deadline)
            if self.result is not None:
                return copy.deepcopy(self.result)
        self.done.wait(max(0, deadline - time.monotonic()))
        with self.lock:
            if self.backup_result is None:
                captured = copy.deepcopy(self.captured)
                global_result = copy.deepcopy(self.global_result)
                self.backup_result = self.capture_result or {
                    'ok': False, 'state': 'partial' if captured or global_result and global_result.get('raw_retained') else 'timeout',
                    'captured': captured, 'global_progress': global_result,
                    'error': '最后一次备份检查未能在结束前完成；未列为已完成的槽位与全局进度结果尚未确认。已有备份与活动存档原件仍保留；下次启动助手后，请检查存档历史与备份状态。'}
            if self.receipt_thread is None:
                self.receipt_thread = threading.Thread(target=self.write_receipt,
                    args=(copy.deepcopy(self.backup_result),), name='last-exit-receipt', daemon=True)
                self.receipt_thread.start()
        self.receipt_done.wait(max(0, deadline - time.monotonic()))
        with self.lock:
            if self.result is None:
                result = copy.deepcopy(self.backup_result)
                if not self.receipt_done.is_set():
                    result['receipt_error'] = '退出检查记录尚未确认写入；已有原件仍保留，请在下次启动后核对备份状态。'
                elif self.receipt_error:
                    result['receipt_error'] = self.receipt_error
                self.result = result
            return copy.deepcopy(self.result)
