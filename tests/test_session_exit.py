import copy
import gzip
import hashlib
import json
import os
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

from companion.backups import BackupManager
from companion.session_exit import ExitCoordinator, ExitDraftStore


class SessionExitTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='denghuo-exit-test-')
        self.addCleanup(self.temporary.cleanup)
        self.store = ExitDraftStore(Path(self.temporary.name) / 'exit-drafts')
        self.finished = threading.Event()
        self.final_calls = []
        self.now = 1000
        def finalize():
            self.final_calls.append(True)
            return {'ok': True, 'state': 'no-save', 'error': ''}
        self.exit = ExitCoordinator(finalize, self.store.save, clock=lambda: self.now,
                                    on_finished=lambda result: self.finished.set())

    def web(self, suffix, revision=0, dirty=False, draft=None):
        identity = 'web-' + suffix * 8
        self.exit.report(identity, revision, dirty, draft=draft, kind='web', label='完整面板')
        return identity

    def test_incremental_heartbeat_requires_existing_live_full_report_at_same_revision(self):
        self.assertTrue(self.exit.heartbeat('web-aaaaaaaa', 3)['need_full_draft'])
        surface = self.web('a', 3, True, {'raw':'手填🕯'})
        self.now += 8
        reply = self.exit.heartbeat(surface, 3)
        self.assertFalse(reply['need_full_draft'])
        self.assertEqual(reply['exit']['participants'][0]['last_seen'], self.now)
        self.assertTrue(self.exit.heartbeat(surface, 4)['need_full_draft'])
        self.assertTrue(self.exit.heartbeat(surface, True)['need_full_draft'])
        self.exit.unregister(surface, 3, True, draft={'raw':'手填🕯'})
        self.assertTrue(self.exit.heartbeat(surface, 3)['need_full_draft'])

    def test_web_request_waits_for_native_realtime_draft_and_cancel_keeps_session_alive(self):
        delivered = []
        self.exit.register('native', kind='native', label='桌面窗口', notify=delivered.append)
        self.exit.report('native', 1, True, draft={'lookup': {'hero_level': '5'}}, kind='native')
        web = self.web('a')
        request = self.exit.start(web)
        self.exit.acknowledge(request['id'], web, 'clean', 0)
        self.assertEqual(len(delivered), 1)
        self.assertFalse(self.final_calls)
        self.assertEqual(self.exit.status()['phase'], 'confirming')
        self.exit.acknowledge(request['id'], 'native', 'cancel', 1)
        self.assertEqual(self.exit.status()['phase'], 'cancelled')
        self.assertFalse(self.finished.is_set())
        self.assertEqual(self.exit.status()['participants'][0]['dirty'], True)

    def test_conflict_copy_identity_ignores_archive_state_and_recognizes_legacy_ids(self):
        saved = self.store.save('web-12345678', 'workspace', '本机原件', {'raw': '本机'})
        original = Path(saved['path']).read_bytes()
        incoming = {**self.store.load(saved['id']), 'draft': {'raw': '便携副本'}}
        first = self.store.import_record(incoming)['id']
        row = self.store.lifecycle(first)
        self.store.set_lifecycle(first, 'archived', row['state_revision'])
        archived = self.store.lifecycle(first)
        for state in ('active', 'archived'):
            result = self.store.import_record({**incoming, 'lifecycle': state})
            self.assertEqual(result['id'], first)
            self.assertEqual(self.store.lifecycle(first), archived)
        self.assertEqual(len(self.store.list(include_archived=True)), 2)
        self.assertEqual(Path(saved['path']).read_bytes(), original)
        changed = self.store.import_record({**incoming, 'draft': {'raw': '另一份不同内容'}})['id']
        self.assertNotEqual(changed, first)
        for variant in ('v1', 'active', 'archived'):
            with self.subTest(legacy=variant):
                other = ExitDraftStore(self.store.directory.parent / ('legacy-' + variant))
                other.directory.mkdir()
                (other.directory / (saved['id'] + '.json')).write_bytes(original)
                record = {k: v for k, v in incoming.items() if k != 'lifecycle'}
                if variant == 'v1':
                    record['format'] = 1
                else:
                    record['lifecycle'] = variant
                legacy_id = hashlib.sha256(json.dumps(record, ensure_ascii=True, sort_keys=True).encode()).hexdigest()[:32]
                legacy_path = other.directory / (legacy_id + '.json')
                legacy_bytes = json.dumps({**record, 'id': legacy_id}).encode()
                legacy_path.write_bytes(legacy_bytes)
                result = other.import_record({**incoming, 'lifecycle': 'archived'})
                self.assertEqual(result['id'], legacy_id)
                self.assertEqual(legacy_path.read_bytes(), legacy_bytes)
                self.assertEqual(len(other.list(include_archived=True)), 2)

    def test_large_raw_form_round_trips_ascii_escaped_storage_and_keeps_finite_bounds(self):
        from companion.session_exit import MAX_DRAFT, checked_draft
        raw = {'raw': '无效输入待核对' * 40000}
        saved = self.store.save('web-12345678', 'workspace', '保留大表单', raw)
        self.assertGreater(Path(saved['path']).stat().st_size, 512 * 1024)
        self.assertEqual(self.store.load(saved['id'])['draft'], raw)
        self.assertIn(saved['id'] + '.json', self.store.stamp())
        with self.assertRaisesRegex(ValueError, '1 MiB'):
            checked_draft({'raw': 'x' * MAX_DRAFT})
        with self.assertRaisesRegex(ValueError, '口令'):
            checked_draft({'authorization': 'secret'})

    def test_new_edit_invalidates_an_old_confirmation_and_old_revision_is_rejected(self):
        a, b = self.web('a'), self.web('b')
        request = self.exit.start(a)
        self.exit.acknowledge(request['id'], a, 'clean', 0)
        self.exit.report(a, 1, True, draft={'hp': '9'})
        self.exit.acknowledge(request['id'], b, 'clean', 0)
        self.assertFalse(self.final_calls)
        with self.assertRaisesRegex(ValueError, '版本'):
            self.exit.acknowledge(request['id'], a, 'discard', 0)
        with self.assertRaisesRegex(ValueError, '未保存'):
            self.exit.acknowledge(request['id'], a, 'clean', 1)
        self.exit.acknowledge(request['id'], a, 'discard', 1)
        self.assertTrue(self.finished.wait(1))
        self.assertEqual(len(self.final_calls), 1)

    def test_offline_dirty_tab_is_preserved_until_explicit_save_and_can_be_loaded(self):
        draft = {'numeric': {'id': 'items.potions.potionofhealing', 'raw': {'hp': '9'}},
                 'settings': {'save_root': 'unavailable-folder', 'slot': 'auto'}}
        source = self.web('a', 4, True, draft)
        self.exit.unregister(source, 4, True, draft=draft)
        self.now += 500
        active = self.web('b')
        request = self.exit.start(active)
        self.exit.acknowledge(request['id'], active, 'clean', 0)
        self.assertFalse(self.finished.is_set())
        self.assertEqual(len(self.exit.status()['participants']), 2)
        result = self.exit.resolve_offline(request['id'], source, 'save', 4)
        loaded = self.store.load(result['saved']['id'])
        self.assertEqual(loaded['draft'], draft)
        self.assertTrue(self.finished.wait(1))
        self.assertEqual(len(self.store.list()), 1)

    def test_offline_save_failure_never_counts_as_permission_to_discard(self):
        source = self.web('a', 1, True, {'raw': {'hp': '9'}})
        self.now += 20
        request = self.exit.start()
        with patch.object(self.exit, 'save_draft', side_effect=OSError('controlled full disk')):
            with self.assertRaises(OSError):
                self.exit.resolve_offline(request['id'], source, 'save', 1)
        self.assertFalse(self.final_calls)
        self.assertEqual(self.exit.status()['phase'], 'confirming')
        self.assertIsNone(self.exit.status()['participants'][0]['ack'])

    def test_cancelled_request_cannot_be_used_for_a_later_exit(self):
        a = self.web('a', 1, True, {'hp': '9'})
        first = self.exit.start(a)
        self.exit.acknowledge(first['id'], a, 'cancel', 1)
        second = self.exit.start(a)
        self.assertNotEqual(first['id'], second['id'])
        with self.assertRaisesRegex(ValueError, '过期'):
            self.exit.acknowledge(first['id'], a, 'discard', 1)
        self.assertFalse(self.final_calls)

    def test_raw_draft_preserves_invalid_inputs_without_applying_them_and_rejects_tokens(self):
        raw = {'lookup': {'hp': '-not-an-integer', 'note': '稍后查\n避免重复升级'},
               'play_settings': {'unknown_hotkey': 'Ctrl+bad-key'}}
        original = copy.deepcopy(raw)
        saved = self.store.save('native', 'native-session', '待完成', raw)
        self.assertEqual(self.store.load(saved['id'])['draft'], original)
        self.assertEqual(raw, original)
        with self.assertRaisesRegex(ValueError, '口令'):
            self.store.save('native', 'native-session', '不要保存认证字段', {'nested': {'token': 'secret'}})
        with self.assertRaises(ValueError):
            self.store.load('../outside')

    def test_explicit_archive_is_reversible_keeps_id_and_original_and_rejects_stale_state(self):
        saved = self.store.save('web-12345678', 'web-session', '已处理原始输入', {'raw': {'hp': '9'}})
        identity = saved['id']; path = Path(saved['path']); original = path.read_bytes()
        initial = self.store.list()[0]
        # Loading or a successful downstream save never implicitly archives.
        self.store.load(identity)
        self.assertEqual(self.store.list()[0]['state'], 'active')
        receipt = self.store.set_lifecycle(identity, 'archived', initial['state_revision'])
        self.assertFalse(receipt['applied']); self.assertEqual(self.store.list(), [])
        restarted = ExitDraftStore(self.store.directory)
        archived = restarted.list(include_archived=True)[0]
        self.assertEqual((archived['id'], archived['state']), (identity, 'archived'))
        with self.assertRaisesRegex(ValueError, '已变化'):
            restarted.set_lifecycle(identity, 'active', initial['state_revision'])
        restarted.set_lifecycle(identity, 'active', archived['state_revision'])
        active = restarted.list()[0]
        self.assertEqual(active['id'], identity)
        self.assertNotEqual(active['state_revision'], initial['state_revision'])
        self.assertEqual(path.read_bytes(), original)
        self.assertEqual(restarted.load(identity)['draft'], {'raw': {'hp': '9'}})

    def test_archive_failure_or_invalid_metadata_never_hides_the_original(self):
        saved = self.store.save('native', 'numeric', '无效原始输入', {'raw': '-'})
        identity = saved['id']; original = Path(saved['path']).read_bytes(); row = self.store.list()[0]
        with patch('companion.session_exit.atomic_json', side_effect=OSError('controlled state write failure')):
            with self.assertRaises(OSError):
                self.store.set_lifecycle(identity, 'archived', row['state_revision'])
        self.assertEqual(self.store.list()[0]['state'], 'active')
        state = self.store.directory / (identity + '.state.json')
        state.write_text('{broken metadata', encoding='utf-8')
        visible = self.store.list()[0]
        self.assertEqual(visible['id'], identity); self.assertIn('归档状态', visible['error'])
        self.assertEqual(Path(saved['path']).read_bytes(), original)
        self.assertEqual(self.store.load(identity)['draft']['raw'], '-')
        with self.assertRaises(ValueError):
            self.store.set_lifecycle(identity, 'active', row['state_revision'])

    def test_legacy_record_is_active_and_archive_export_does_not_rewrite_original(self):
        saved = self.store.save('native', 'numeric', '旧版本副本', {'raw': '-'})
        path = Path(saved['path']); value = json.loads(path.read_bytes()); value['format'] = 1; value.pop('lifecycle')
        path.write_text(json.dumps(value), encoding='utf-8'); original = path.read_bytes()
        row = self.store.list()[0]; self.assertEqual(row['state'], 'active')
        self.store.set_lifecycle(row['id'], 'archived', row['state_revision'])
        portable = self.store.export_records([row['id']])[0]
        self.assertEqual((portable['format'], portable['lifecycle']), (2, 'archived'))
        self.assertEqual(path.read_bytes(), original)
        # Importing the same original preserves the target's explicit local state.
        self.store.set_lifecycle(row['id'], 'active', self.store.lifecycle(row['id'])['state_revision'])
        result = self.store.import_record(portable)
        self.assertEqual(result['id'], row['id']); self.assertEqual(len(self.store.list()), 1)
        self.assertEqual(path.read_bytes(), original)

    def test_no_editing_surface_finalizes_once_and_reports_backup_failure(self):
        self.exit.finalize = lambda: {'ok': False, 'state': 'failed', 'error': '最后一次备份未完成'}
        first = self.exit.start('headless')
        self.assertTrue(self.finished.wait(1))
        second = self.exit.start('headless')
        self.assertEqual(first['id'], second['id'])
        self.assertEqual(second['phase'], 'finished')
        self.assertIn('未完成', second['error'])


class RecoveryOriginalHTTPTests(unittest.TestCase):
    def setUp(self):
        from companion.server import Server
        from companion.service import Session
        self.temporary = tempfile.TemporaryDirectory(prefix='denghuo-raw-original-http-')
        self.addCleanup(self.temporary.cleanup)
        self.directory = Path(self.temporary.name)
        save_root = self.directory / 'synthetic-saves'
        save_root.mkdir()
        self.original_settings = json.dumps({'save_root': str(save_root)}).encode('utf-8')
        (self.directory / 'settings.json').write_bytes(self.original_settings)
        self.session = Session(self.directory / 'settings.json')
        self.server = Server(self.session)
        self.worker = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.worker.start()
        self.addCleanup(self.close_server)
        self.path = self.directory / 'exit-recovery' / ('b' * 32 + '.json.pending')
        self.path.parent.mkdir(exist_ok=True)
        self.original = b'{"partial":"\xff\x00\xfe'
        self.path.write_bytes(self.original)

    def close_server(self):
        self.server.shutdown(); self.server.server_close(); self.worker.join(timeout=3)
        self.assertFalse(self.worker.is_alive())
        self.assertTrue(self.session.exit_coordinator.flush_checkpoints(5), 'Pending draft preservation must finish before fixture cleanup')

    def request(self, payload, token=True):
        from http.client import HTTPConnection
        connection = HTTPConnection('127.0.0.1', self.server.server_port, timeout=3)
        headers = {'Content-Type': 'application/json', 'Origin': self.server.origin}
        if token: headers['X-Companion-Token'] = self.server.token
        connection.request('POST', '/api/session-exit', json.dumps(payload).encode(), headers)
        response = connection.getresponse()
        result = response.status, dict(response.getheaders()), response.read()
        connection.close()
        return result

    def test_http_exit_requires_a_reported_current_web_draft(self):
        surface = 'web-aaaaaaaa'
        payload = {'action': 'request', 'surface_id': surface, 'revision': 0}
        self.assertEqual(self.request(payload)[0], 400)
        self.assertEqual(self.session.exit_status()['phase'], 'idle')
        self.session.exit_coordinator.register(surface, kind='web')
        self.assertEqual(self.request(payload)[0], 400)
        draft = {'manual': {'hp': {'value': '-', 'checked': False}}}
        self.session.report_exit_surface(surface, 1, True, draft=draft, kind='web')
        self.assertEqual(self.request(payload)[0], 400)
        status, _, raw = self.request({**payload, 'revision': 1})
        self.assertEqual(status, 200)
        exit_state = json.loads(raw)['exit']
        self.assertEqual(exit_state['phase'], 'confirming')
        self.assertEqual(exit_state['participants'][0]['surface_id'], surface)
        self.assertTrue(exit_state['participants'][0]['dirty'])

    def test_http_exit_cannot_impersonate_trusted_native_shutdown(self):
        self.session.register_exit_surface('native', kind='native')
        self.session.report_exit_surface('native', 1, False, draft={}, kind='native')
        self.assertEqual(self.request({'action': 'request', 'surface_id': 'native', 'revision': 1})[0], 400)
        self.assertEqual(self.session.exit_status()['phase'], 'idle')

    def test_http_exit_cannot_use_a_closed_window_report(self):
        surface = 'web-bbbbbbbb'
        draft = {'manual': {'hp': '-'}}
        self.session.report_exit_surface(surface, 1, True, draft=draft, kind='web')
        self.session.unregister_exit_surface(surface, 1, True, draft=draft)
        self.assertEqual(self.request({'action': 'request', 'surface_id': surface, 'revision': 1})[0], 400)
        self.assertEqual(self.session.exit_status()['phase'], 'idle')

    def test_confirmed_original_download_is_byte_exact_authenticated_and_never_loads_a_form(self):
        status, _, raw = self.request({'action': 'draft-list'})
        self.assertEqual(status, 200)
        row, = json.loads(raw)['drafts']
        payload = {'action': 'draft-preserve-raw', 'id': row['id'], 'expected_revision': row['state_revision']}
        self.assertEqual(self.request(payload)[0], 400)
        self.assertEqual(self.path.read_bytes(), self.original)
        payload['confirmed'] = True
        self.assertEqual(self.request(payload, token=False)[0], 403)
        self.assertEqual(self.path.read_bytes(), self.original)
        self.assertEqual(self.request(payload)[0], 200)
        self.assertFalse(self.path.exists())
        self.assertEqual(json.loads(self.request({'action': 'draft-list'})[2])['drafts'], [])
        archived, = json.loads(self.request({'action': 'draft-list', 'include_archived': True})[2])['drafts']
        self.assertTrue(archived['raw_original'])
        self.assertEqual(archived['bytes'], len(self.original))
        self.assertEqual(Path(archived['path']).read_bytes(), self.original)
        download = {'action': 'draft-original-download', 'id': archived['id'], 'expected_revision': archived['state_revision']}
        self.assertEqual(self.request(download, token=False)[0], 403)
        status, headers, raw = self.request(download)
        self.assertEqual(status, 200); self.assertEqual(raw, self.original)
        self.assertEqual(headers['Content-Type'], 'application/octet-stream')
        self.assertEqual(headers['Content-Length'], str(len(self.original)))
        self.assertIn(self.path.name, headers['Content-Disposition'])
        self.assertEqual(self.request({**download, 'expected_revision': '0' * 64})[0], 400)
        self.assertEqual(self.request({'action': 'draft-load', 'id': archived['id']})[0], 400)
        self.assertEqual(self.request({'action': 'draft-state', 'id': archived['id'], 'state': 'active',
            'expected_revision': archived['state_revision']})[0], 400)
        Path(archived['path']).write_bytes(b'replaced archived original')
        self.assertEqual(self.request(download)[0], 400)
        self.assertEqual((self.directory / 'settings.json').read_bytes(), self.original_settings)

    def test_recovery_migration_notice_distinguishes_unusable_originals_from_verified_drafts(self):
        from companion.service import Session
        report = {'unavailable_exit_recovery': [{'file': self.path.name}],
                  'unavailable_preserved_recovery': [{'preserved_copy': 'exit-recovery-preserved-unavailable/a.raw',
                      'bytes': 0, 'sha256': hashlib.sha256(b'').hexdigest()}],
                  'source_recognition': 'bounded-recovery-originals'}
        (self.directory / 'migration.json').write_text(json.dumps(report), encoding='utf-8')
        notice = Session(self.directory / 'settings.json').configuration_notice
        self.assertIn('未发现可用的已验证草稿', notice)
        self.assertIn('未完成草稿列表', notice)
        self.assertIn('exit-recovery-preserved-unavailable', notice)
        self.assertIn('未载入、计算或应用', notice)
        self.assertEqual(self.path.read_bytes(), self.original)


class FinalCaptureTests(unittest.TestCase):
    def test_missing_default_is_only_allowed_before_any_protected_progress(self):
        missing = self.root / 'never-created-default'
        result = self.manager.final_capture(missing, time.monotonic() + 1, allow_missing_default=True)
        self.assertEqual((result['ok'], result['state']), (True, 'no-save'))
        result = self.manager.final_capture(missing, time.monotonic() + 1)
        self.assertEqual((result['ok'], result['state']), (False, 'unavailable'))
        self.manager.capture(self.root, 1)
        relocated = self.root.with_name('preserved-original-saves')
        self.root.replace(relocated)
        result = self.manager.final_capture(self.root, time.monotonic() + 1, allow_missing_default=True)
        self.assertFalse(result['ok']); self.assertEqual(result['state'], 'unavailable')
        reloaded = BackupManager(self.manager.directory, closed_check=lambda: None)
        self.assertFalse(reloaded.final_capture(self.root, time.monotonic() + 1, allow_missing_default=True)['ok'])

    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='denghuo-final-capture-test-')
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name) / 'saves'
        self.folder = self.root / 'game1'
        self.folder.mkdir(parents=True)
        self.manager = BackupManager(Path(self.temporary.name) / 'backups', closed_check=lambda: None)
        self.write(20)

    def write(self, hp):
        game = {'depth': 2, 'branch': 0, 'version': 922, 'generated_levels': [2], 'seed': 9,
                'hero': {'class': 'MAGE', 'HP': hp, 'HT': 40, 'STR': 10, 'lvl': 2,
                         'inventory': [], 'buffs': []}}
        level = {'__className': 'com.shatteredpixel.shatteredpixeldungeon.levels.SewerLevel',
                 'version': 922, 'width': 4, 'height': 4, 'map': [4] * 16,
                 'visited': [False] * 16, 'mapped': [False] * 16}
        (self.folder / 'game.dat').write_bytes(gzip.compress(json.dumps(game).encode()))
        (self.folder / 'depth2.dat').write_bytes(gzip.compress(json.dumps({'level': level}).encode()))

    def hashes(self):
        return {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in self.folder.iterdir()}

    def test_last_progress_written_inside_ten_second_gap_is_captured_without_touching_original(self):
        first = self.manager.capture(self.root, 1)
        self.write(34)
        original = self.hashes()
        # Match the product shutdown budget; deadline behavior has separate clock-controlled tests.
        final = self.manager.final_capture(self.root, time.monotonic() + 3)
        self.assertTrue(final['ok'], final)
        self.assertNotEqual(first['id'], final['captured'][0]['id'])
        metadata, payloads, game, identity = self.manager.checked_archive(self.root, final['captured'][0]['id'], 1)
        self.assertEqual(payloads['game.dat'], (self.folder / 'game.dat').read_bytes())
        self.assertEqual(self.hashes(), original)

    def test_unstable_first_attempt_retries_and_never_uses_a_mixed_snapshot(self):
        actual = self.manager.capture
        calls, clock = [], [1000.0]
        def interleaved(root, slot, *, deadline=None):
            calls.append(True)
            self.assertLessEqual(len(calls), 2)
            self.assertEqual(deadline, 1001.0)
            if len(calls) == 1:
                self.write(34)
                raise ValueError('游戏正在保存，下一次重试')
            return actual(root, slot, deadline=deadline)
        def retry_wait(seconds):
            self.assertGreater(seconds, 0)
            self.assertLessEqual(seconds, .1)
            clock[0] += seconds
        # Exercise real archive I/O and exact snapshot bytes without making the
        # retry contract depend on a shared Windows runner finishing it in 1s.
        # Separate deadline tests cover exhausted budgets and late workers.
        with (patch('companion.backups.time.monotonic', side_effect=lambda: clock[0]),
              patch('companion.backups.time.sleep', side_effect=retry_wait),
              patch.object(self.manager, 'capture', side_effect=interleaved)):
            result = self.manager.final_capture(self.root, 1001.0)
        self.assertTrue(result['ok'], result)
        self.assertEqual(len(calls), 2)
        self.assertAlmostEqual(clock[0], 1000.1)
        _, payloads, game, identity = self.manager.checked_archive(self.root, result['captured'][0]['id'], 1)
        self.assertEqual(payloads['game.dat'], (self.folder / 'game.dat').read_bytes())

    def test_capacity_failure_is_bounded_and_preserves_original_bytes(self):
        before = self.hashes()
        clock, attempts = [1000.0], []
        actual = self.manager.capture
        def fail_at_deadline(root, slot, *, deadline=None):
            attempts.append(slot)
            try:
                return actual(root, slot, deadline=deadline)
            finally:
                # Expire the shared budget after the real capacity check, rather
                # than racing Windows file I/O against a 150 ms wall-clock limit.
                clock[0] = 1000.15
        with (patch('companion.backups.MAX_STORAGE', 1),
              patch('companion.backups.time.monotonic', side_effect=lambda: clock[0]),
              patch.object(self.manager, 'capture', side_effect=fail_at_deadline)):
            result = self.manager.final_capture(self.root, 1000.15)
        self.assertFalse(result['ok'])
        self.assertIn('512 MiB', result['error'])
        self.assertEqual(attempts, [1])
        self.assertEqual(clock[0], 1000.15)
        self.assertEqual(self.hashes(), before)
        self.assertFalse(list(self.manager.directory.rglob('*.zip')))

    def test_exhausted_inconsistent_snapshot_has_one_slot_and_actionable_final_receipt(self):
        import os
        original = self.hashes()
        saved = (self.folder / 'game.dat').stat().st_mtime
        os.utime(self.folder / 'depth2.dat', (saved - 120, saved - 120))
        clock = [1000.0]
        actual = self.manager.capture
        def expire_after_real_attempt(root, slot, *, deadline=None):
            try:
                return actual(root, slot, deadline=deadline)
            finally:
                clock[0] = 1000.2
        with (patch('companion.backups.time.monotonic', side_effect=lambda: clock[0]),
              patch.object(self.manager, 'capture', side_effect=expire_after_real_attempt)):
            result = self.manager.final_capture(self.root, 1000.2)
        self.assertFalse(result['ok'])
        self.assertEqual(result['state'], 'failed')
        self.assertIn('一致存档', result['error'])
        self.assertEqual(result['error'].count('槽位 1：'), 1)
        self.assertNotIn('稍后自动重试', result['error'])
        self.assertIn('重试已结束', result['error'])
        self.assertIn('下次启动', result['error'])
        self.assertEqual(self.hashes(), original)
        self.assertFalse(list(self.manager.directory.rglob('*.zip')))

    def test_exhausted_save_errors_do_not_promise_future_retries(self):
        for message in ('角色存档在读取期间无法访问，稍后自动重试',
                        '游戏正在写入存档，稍后重试', '游戏正在保存，下一次重试'):
            with self.subTest(message=message):
                clock = [1000.0]
                def fail(root, slot, *, deadline=None):
                    clock[0] = 1000.2
                    raise ValueError(message)
                with (patch('companion.backups.time.monotonic', side_effect=lambda: clock[0]),
                      patch.object(self.manager, 'capture', side_effect=fail)):
                    result = self.manager.final_capture(self.root, 1000.2)
                self.assertFalse(result['ok'])
                self.assertIn(message.split('，')[0], result['error'])
                self.assertNotIn('稍后', result['error'])
                self.assertNotIn('下一次重试', result['error'])
                self.assertIn('重试已结束', result['error'])
                self.assertIn('下次启动', result['error'])

    def test_timeline_write_failure_keeps_the_verified_archive_in_final_receipt(self):
        from companion.backups import atomic_json
        original = self.hashes()
        def fail_timeline(path, value):
            if Path(path).name == 'timeline.json':
                raise OSError('controlled timeline write failure')
            return atomic_json(path, value)
        with patch('companion.backups.atomic_json', side_effect=fail_timeline):
            result = self.manager.final_capture(self.root, time.monotonic() + 2)
        self.assertFalse(result['ok'])
        self.assertEqual(result['state'], 'partial')
        self.assertEqual([row['slot'] for row in result['captured']], [1])
        self.assertIn('controlled timeline write failure', result['error'])
        _, payloads, _, _ = self.manager.checked_archive(self.root, result['captured'][0]['id'], 1)
        self.assertEqual(payloads, {p.name: p.read_bytes() for p in self.folder.iterdir()})
        self.assertEqual(self.hashes(), original)

    def test_deadline_keeps_already_verified_slot_and_late_worker_cannot_rewrite_receipt(self):
        from companion.service import Session
        second = self.root / 'game2'
        second.mkdir()
        for path in self.folder.iterdir():
            # Directory iteration order must not manufacture an inconsistent save.
            stamp = path.stat()
            copied = second / path.name
            copied.write_bytes(path.read_bytes())
            os.utime(copied, ns=(stamp.st_atime_ns, stamp.st_mtime_ns))
        original = {str(p.relative_to(self.root)): p.read_bytes()
                    for p in self.root.rglob('*') if p.is_file()}
        config = Path(self.temporary.name) / 'settings.json'
        config.write_text(json.dumps({'save_root': str(self.root), 'slot': 1, 'mode': 'save'}), encoding='utf-8')
        session = Session(config)
        entered_second, release_second = threading.Event(), threading.Event()
        actual_capture = session.backups.capture
        actual_wait = session._shutdown_done.wait
        def capture(root, slot, *, deadline=None):
            if slot == 2:
                entered_second.set()
                if not release_second.wait(5):
                    raise RuntimeError('test did not release second capture')
            return actual_capture(root, slot, deadline=deadline)
        def expire_parent_wait(timeout):
            if not entered_second.wait(5):
                raise AssertionError('first real capture never finished')
            return False
        try:
            with (patch.object(session.backups, 'capture', side_effect=capture),
                  patch('companion.service.time.monotonic', return_value=1000.0),
                  patch.object(session._shutdown_done, 'wait', side_effect=expire_parent_wait)):
                result = session.prepare_shutdown()
                persisted = (config.parent / 'last-exit.json').read_bytes()
                self.assertFalse(result['ok'])
                self.assertEqual(result['state'], 'partial')
                self.assertEqual([row['slot'] for row in result['captured']], [1])
                self.assertIn('尚未确认', result['error'])
                self.assertEqual(json.loads(persisted)['backup'], result)
                identity = result['captured'][0]['id']
                release_second.set()
                self.assertTrue(actual_wait(5))
                _, payloads, _, _ = session.backups.checked_archive(self.root, identity, 1)
                self.assertEqual(payloads, {p.name: p.read_bytes() for p in self.folder.iterdir()})
                self.assertEqual(session._shutdown_result, result)
                self.assertEqual((config.parent / 'last-exit.json').read_bytes(), persisted)
                self.assertEqual(len(session.backups.history(self.root)), 2)
                self.assertEqual({str(p.relative_to(self.root)): p.read_bytes()
                                  for p in self.root.rglob('*') if p.is_file()}, original)
        finally:
            release_second.set()
            if session._shutdown_thread:
                session._shutdown_thread.join(5)

    def test_paused_backup_is_respected_and_no_save_is_a_normal_exit(self):
        self.manager.set_enabled(False)
        self.assertEqual(self.manager.final_capture(self.root, time.monotonic() + 1)['state'], 'paused')
        self.assertFalse(list(self.manager.directory.rglob('*.zip')))
        self.manager.set_enabled(True)
        empty = self.root / 'empty'
        empty.mkdir()
        self.assertEqual(self.manager.final_capture(empty, time.monotonic() + 1)['state'], 'no-save')


if __name__ == '__main__':
    unittest.main()
