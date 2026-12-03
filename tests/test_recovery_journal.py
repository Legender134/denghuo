import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

from companion.service import Session
from companion.session_exit import ExitDraftStore, ExitRecoveryJournal


class RecoveryJournalTests(unittest.TestCase):
    def setUp(self):
        self.temporary=tempfile.TemporaryDirectory(prefix='denghuo-recovery-test-')
        self.addCleanup(self.temporary.cleanup)
        self.directory=Path(self.temporary.name)
        self.config=self.directory/'settings.json'

    def report(self, session, suffix='a', revision=1, dirty=True, raw='  -unfinished\t  '):
        session.report_exit_surface('web-'+suffix*8,revision,dirty,
            draft={'format':2,'schema':'denghuo-web-session','numeric':[{'identity':'actors.buffs.healing','raw':{'power':raw}}]},
            label='数值与炼金原始输入',kind='web')
        self.assertTrue(session.exit_coordinator.flush_checkpoints(5), 'checkpoint did not complete')
        return session.exit_status()

    def crash_pending(self, *, initial=False, damaged=False, quota='none', raw='  -unfinished\t  '):
        script='''import os,sys
from pathlib import Path
from unittest.mock import patch
from companion import session_exit
from companion.session_exit import ExitDraftStore,ExitRecoveryJournal
directory=Path(sys.argv[1])
j=ExitRecoveryJournal(directory/'exit-recovery',ExitDraftStore(directory/'exit-drafts'))
def report(revision,raw):
    return j.checkpoint('web-aaaaaaaa',revision,True,{'format':2,'schema':'denghuo-web-session','numeric':[{'identity':'actors.buffs.healing','raw':{'power':raw}}]},'web','raw input')
if sys.argv[2]=='initial':report(1,'committed raw')
if sys.argv[4]=='bytes':session_exit.MAX_RECOVERY_BYTES=4096
if sys.argv[4]=='count':session_exit.MAX_RECOVERY_RECORDS=2
replace=Path.replace
write_text=Path.write_text
def interrupted_replace(path,target):
    if path.name.endswith('.json.pending') and path.parent==j.directory:os._exit(23)
    return replace(path,target)
def interrupted_write(path,text,*args,**kwargs):
    if path.name.endswith('.json.pending') and path.parent==j.directory:
        path.write_bytes(b'{"format": 1, "broken raw": "unfinished')
        os._exit(23)
    return write_text(path,text,*args,**kwargs)
try:
    with patch.object(Path,'replace',interrupted_replace),patch.object(Path,'write_text',interrupted_write if sys.argv[3]=='damaged' else write_text):
        report(2 if sys.argv[2]=='initial' else 1,sys.argv[5])
except ValueError as exc:
    sys.stderr.buffer.write(str(exc).encode('utf-8'))
    raise SystemExit(24)
'''
        return subprocess.run([sys.executable,'-B','-c',script,str(self.directory),
            'initial' if initial else 'none','damaged' if damaged else 'none',quota,raw],
            cwd=Path(__file__).resolve().parents[1],capture_output=True,timeout=8)

    def journal(self):
        return ExitRecoveryJournal(self.directory/'exit-recovery',ExitDraftStore(self.directory/'exit-drafts'))

    def test_bounded_reader_accepts_stable_written_copied_and_renamed_originals(self):
        source = self.directory / 'source.bin'; original = b'rewritten original bytes'
        source.write_bytes(b'first write'); source.write_bytes(original)
        attrs = source.stat(); os.utime(source, ns=(attrs.st_atime_ns, attrs.st_mtime_ns - 10_000_000_000))
        copied = self.directory / 'copied.bin'; shutil.copy2(source, copied)
        pending = self.directory / 'rename.pending'; shutil.copy2(source, pending)
        renamed = self.directory / 'renamed.bin'; pending.replace(renamed)
        for path in (source, copied, renamed):
            with self.subTest(path=path.name):
                self.assertEqual(ExitRecoveryJournal._bounded_bytes(path, 4096), original)
                self.assertEqual(path.read_bytes(), original)

    def test_bounded_reader_compares_windows_ctime_within_each_api_and_posix_across_apis(self):
        from types import SimpleNamespace
        path = self.directory / 'different-ctime.bin'; original = b'stable original'; path.write_bytes(original)
        real_fstat = os.fstat
        fields = ('st_dev', 'st_ino', 'st_size', 'st_mtime_ns', 'st_ctime_ns')
        def handle_stat(descriptor):
            row = real_fstat(descriptor)
            value = {key: getattr(row, key) for key in fields}
            value['st_ctime_ns'] += 1_000_000_000
            return SimpleNamespace(**value)
        with patch('companion.session_exit.os', SimpleNamespace(name='nt', fstat=handle_stat)):
            self.assertEqual(ExitRecoveryJournal._bounded_bytes(path, 4096), original)
        with patch('companion.session_exit.os', SimpleNamespace(name='posix', fstat=handle_stat)):
            with self.assertRaisesRegex(ValueError, '正在变化'):
                ExitRecoveryJournal._bounded_bytes(path, 4096)
        for method in ('path', 'handle'):
            with self.subTest(method=method):
                count = 0
                def changing_handle(descriptor):
                    nonlocal count
                    value = handle_stat(descriptor); count += 1
                    if count == 2 and method == 'handle': value.st_ctime_ns += 1
                    return value
                real_stat = Path.stat
                def changing_path(selected, *args, **kwargs):
                    value = real_stat(selected, *args, **kwargs)
                    if selected == path and not kwargs and count == 2 and method == 'path':
                        return SimpleNamespace(**{key: getattr(value, key) + (1 if key == 'st_ctime_ns' else 0)
                                                  for key in fields})
                    return value
                with patch('companion.session_exit.os', SimpleNamespace(name='nt', fstat=changing_handle)), \
                        patch.object(Path, 'stat', changing_path):
                    with self.assertRaisesRegex(ValueError, '正在变化'):
                        ExitRecoveryJournal._bounded_bytes(path, 4096)
        self.assertEqual(path.read_bytes(), original)

    def test_bounded_reader_rejects_real_same_size_edit_and_path_replacement_during_read(self):
        actual_open = Path.open
        for operation in ('edit', 'replace'):
            with self.subTest(operation=operation):
                path = self.directory / (operation + '.bin'); original = b'old raw original'; changed = b'new raw original'
                self.assertEqual(len(original), len(changed)); path.write_bytes(original)
                attrs = path.stat()
                replacement = self.directory / (operation + '.replacement'); replacement.write_bytes(changed)
                os.utime(replacement, ns=(attrs.st_atime_ns, attrs.st_mtime_ns))
                class ChangedRead:
                    def __init__(self, stream): self.stream = stream
                    def __enter__(self): return self
                    def fileno(self): return self.stream.fileno()
                    def read(self, maximum):
                        raw = self.stream.read(maximum)
                        if operation == 'edit':
                            with actual_open(path, 'wb') as writer: writer.write(changed)
                            os.utime(path, ns=(attrs.st_atime_ns, attrs.st_mtime_ns + 2_000_000_000))
                        return raw
                    def __exit__(self, *args):
                        self.stream.close()
                        if operation == 'replace': replacement.replace(path)
                def changed_open(selected, *args, **kwargs):
                    stream = actual_open(selected, *args, **kwargs)
                    return ChangedRead(stream) if selected == path and args == ('rb',) else stream
                with patch.object(Path, 'open', changed_open):
                    with self.assertRaisesRegex(ValueError, '正在变化'):
                        ExitRecoveryJournal._bounded_bytes(path, 4096)
                self.assertEqual(path.read_bytes(), changed)

    def test_actual_interrupted_write_is_explicitly_recoverable_without_applying(self):
        result=self.crash_pending()
        self.assertEqual(result.returncode,23,result.stderr.decode(errors='replace'))
        restarted=Session(self.config)
        row,=restarted.list_exit_drafts()
        self.assertTrue(row['pending']);self.assertIn('中断副本',row['label'])
        self.assertTrue(row['id'].endswith('.pending'))
        record=restarted.load_exit_draft(row['id'])
        self.assertEqual(record['id'],row['id'][:-8])
        self.assertEqual(record['format'],2)
        self.assertEqual(record['draft']['numeric'][0]['raw']['power'],'  -unfinished\t  ')
        self.assertFalse(self.config.exists())
        self.assertEqual(restarted.exit_status()['participants'],[])
        result=restarted.set_exit_draft_lifecycle(row['id'],'archived',row['state_revision'])
        self.assertFalse(result['applied'])
        self.assertEqual(restarted.list_exit_drafts(),[])
        archived,=restarted.list_exit_drafts(include_archived=True)
        self.assertEqual(restarted.load_exit_draft(archived['id'])['draft'],record['draft'])

    def test_crash_pending_bytes_are_bounded_across_new_sessions(self):
        results=[self.crash_pending(quota='bytes',raw='x'*1000) for _ in range(3)]
        self.assertEqual([row.returncode for row in results],[23,23,24])
        self.assertIn('自动草稿空间已满',results[-1].stderr.decode('utf-8'))
        files=list((self.directory/'exit-recovery').glob('*.json.pending'))
        self.assertEqual(len(files),2)
        self.assertLessEqual(sum(path.stat().st_size for path in files),4096)
        before={path.name:path.read_bytes() for path in files}
        from companion import session_exit
        with patch.object(session_exit,'MAX_RECOVERY_BYTES',4096):
            state=self.report(Session(self.config),raw='x'*1000)
        self.assertFalse(state['participants'][0]['recovery_saved'])
        self.assertEqual(before,{path.name:path.read_bytes() for path in files})
        self.assertEqual(len(Session(self.config).list_exit_drafts()),2)

    def test_crash_pending_count_is_bounded_across_new_sessions(self):
        results=[self.crash_pending(quota='count') for _ in range(3)]
        self.assertEqual([row.returncode for row in results],[23,23,24])
        self.assertIn('自动草稿空间已满',results[-1].stderr.decode('utf-8'))
        from companion import session_exit
        with patch.object(session_exit,'MAX_RECOVERY_RECORDS',2):
            state=self.report(Session(self.config))
        self.assertFalse(state['participants'][0]['recovery_saved'])
        self.assertEqual(len(list((self.directory/'exit-recovery').glob('*.json.pending'))),2)
        self.assertEqual(len(Session(self.config).list_exit_drafts()),2)

    def test_update_reserves_both_committed_and_interrupted_bytes_and_records(self):
        from companion import session_exit
        session=Session(self.config)
        self.report(session,raw='committed raw')
        path=self.directory/'exit-recovery'/(session.exit_recovery.identity('web-aaaaaaaa')+'.json')
        before=path.read_bytes()
        # Enough for one committed file, but not its interrupted replacement too.
        with patch.object(session_exit,'MAX_RECOVERY_RECORDS',1):
            state=self.report(session,revision=2,raw='current raw')
        self.assertFalse(state['participants'][0]['recovery_saved'])
        with patch.object(session_exit,'MAX_RECOVERY_BYTES',len(before)+100):
            state=self.report(session,revision=2,raw='current raw')
        self.assertFalse(state['participants'][0]['recovery_saved'])
        self.assertEqual(path.read_bytes(),before)
        self.assertFalse(path.with_name(path.name+'.pending').exists())

    def test_byte_quota_uses_physical_json_newlines_at_the_exact_boundary(self):
        from companion import session_exit
        first,second=self.journal(),self.journal()
        with patch.object(session_exit.time,'time',return_value=1234):
            first.checkpoint('web-aaaaaaaa',1,True,{'raw':'same'},'web','same')
            path=self.directory/'exit-recovery'/(first.identity('web-aaaaaaaa')+'.json')
            size=path.stat().st_size
            with patch.object(session_exit,'MAX_RECOVERY_BYTES',2*size-1):
                with self.assertRaisesRegex(ValueError,'空间已满'):
                    second.checkpoint('web-aaaaaaaa',1,True,{'raw':'same'},'web','same')
            with patch.object(session_exit,'MAX_RECOVERY_BYTES',2*size):
                self.assertTrue(second.checkpoint('web-aaaaaaaa',1,True,{'raw':'same'},'web','same'))
        self.assertEqual(sum(path.stat().st_size for path in (self.directory/'exit-recovery').glob('*.json')),2*size)

    def test_committed_and_pending_siblings_are_selected_and_archived_independently(self):
        result=self.crash_pending(initial=True,raw='pending newer raw')
        self.assertEqual(result.returncode,23,result.stderr.decode(errors='replace'))
        restarted=Session(self.config)
        rows=restarted.list_exit_drafts()
        self.assertEqual(len(rows),2)
        pending=next(row for row in rows if row['pending'])
        committed=next(row for row in rows if not row['pending'])
        self.assertEqual(pending['id'],committed['id']+'.pending')
        self.assertEqual(restarted.load_exit_draft(pending['id'])['draft']['numeric'][0]['raw']['power'],'pending newer raw')
        self.assertEqual(restarted.load_exit_draft(committed['id'])['draft']['numeric'][0]['raw']['power'],'committed raw')
        path=self.directory/'exit-recovery'/(committed['id']+'.json')
        before=path.read_bytes()
        restarted.set_exit_draft_lifecycle(pending['id'],'archived',pending['state_revision'])
        self.assertEqual(path.read_bytes(),before)
        self.assertEqual([row['id'] for row in restarted.list_exit_drafts()],[committed['id']])

    def test_same_session_pending_blocks_overwrite_and_clear_until_explicit_archive(self):
        result=self.crash_pending(initial=True,raw='interrupted raw')
        self.assertEqual(result.returncode,23,result.stderr.decode(errors='replace'))
        j=self.journal()
        pending=next(row for row in j.list() if row['pending'])
        pending_path=self.directory/'exit-recovery'/(pending['id'][:-8]+'.json.pending')
        j.session_id=json.loads(pending_path.read_bytes())['session_id']
        paths=list((self.directory/'exit-recovery').glob('*.json*'))
        before={path.name:path.read_bytes() for path in paths}
        for dirty in (True,False):
            with self.assertRaisesRegex(ValueError,'中断副本'):
                j.checkpoint('web-aaaaaaaa',3,dirty,{'raw':'latest'},'web','current')
            self.assertEqual(before,{path.name:path.read_bytes() for path in paths})
        own_pending,=j.list()
        j.archive(own_pending['id'],own_pending['state_revision'])
        self.assertTrue(j.checkpoint('web-aaaaaaaa',3,True,{'raw':'latest'},'web','current'))
        self.assertEqual(j.load(pending['id'][:-8])['draft'],{'raw':'latest'})

    def test_damaged_interrupted_original_is_reported_and_kept_byte_for_byte(self):
        result=self.crash_pending(damaged=True)
        self.assertEqual(result.returncode,23,result.stderr.decode(errors='replace'))
        restarted=Session(self.config)
        row,=restarted.list_exit_drafts()
        self.assertTrue(row['pending']);self.assertTrue(row['error'])
        path=self.directory/'exit-recovery'/(row['id'][:-8]+'.json.pending')
        before=path.read_bytes()
        for action in ('load','archive'):
            with self.assertRaises(ValueError):
                if action=='load':restarted.load_exit_draft(row['id'])
                else:restarted.set_exit_draft_lifecycle(row['id'],'archived',row.get('state_revision'))
            self.assertEqual(path.read_bytes(),before)
        self.assertFalse(self.config.exists())
        self.assertEqual(restarted.exit_drafts.list(include_archived=True),[])
        from companion import session_exit
        with patch.object(session_exit,'MAX_RECOVERY_RECORDS',1):
            state=self.report(restarted)
        self.assertFalse(state['participants'][0]['recovery_saved'])
        self.assertEqual(path.read_bytes(),before)

    def test_damaged_real_interruption_can_be_confirmed_preserved_and_unblock_writer(self):
        self.assertEqual(self.crash_pending(initial=True, damaged=True).returncode, 23)
        session = Session(self.config)
        pending = next(row for row in session.list_exit_drafts() if row['pending'])
        path = Path(pending['path']); original = path.read_bytes()
        committed = path.with_name(path.name[:-8]); committed_before = committed.read_bytes()
        self.assertTrue(pending['raw_preservable'])
        self.assertEqual(pending['bytes'], len(original))
        self.assertEqual(pending['state_revision'], hashlib.sha256(original).hexdigest())
        result = session.exit_action({'action': 'draft-preserve-raw', 'id': pending['id'],
            'expected_revision': pending['state_revision'], 'confirmed': True})['draft_state']
        self.assertFalse(result['applied']); self.assertFalse(path.exists())
        self.assertEqual(committed.read_bytes(), committed_before)
        archived = next(row for row in session.list_exit_drafts(True) if row.get('raw_original'))
        value, raw = session.exit_recovery.original(archived['id'], archived['state_revision'])
        self.assertEqual(raw, original); self.assertEqual(value['bytes'], len(original))
        self.assertEqual(Path(value['path']).read_bytes(), original)
        self.assertEqual(session.exit_action({'action': 'draft-original-info', 'id': archived['id'],
            'expected_revision': archived['state_revision']})['original']['sha256'], hashlib.sha256(original).hexdigest())
        self.assertFalse(any(row.get('raw_original') for row in session.list_exit_drafts()))
        for action in ('load', 'restore'):
            with self.assertRaisesRegex(ValueError, '原始文件'):
                if action == 'load': session.load_exit_draft(archived['id'])
                else: session.set_exit_draft_lifecycle(archived['id'], 'active', archived['state_revision'])
        session.exit_recovery.session_id = json.loads(committed_before)['session_id']
        self.assertTrue(session.exit_recovery.checkpoint('web-aaaaaaaa', 3, True, {'raw': 'new input'}, 'web', 'new'))
        self.assertEqual(session.exit_recovery.load(pending['id'][:-8])['draft'], {'raw': 'new input'})
        self.assertFalse(self.config.exists())

    def damaged(self, raw=b'{incomplete', pending=False):
        j = self.journal(); j.directory.mkdir(exist_ok=True)
        path = j.directory / ('a' * 32 + '.json' + ('.pending' if pending else ''))
        path.write_bytes(raw)
        return j, path, j.list()[0]

    def test_unreadable_formats_and_empty_bytes_are_preserved_without_interpretation(self):
        for raw in (b'', b'{truncated', b'{"format":900,"kind":"unknown"}', b'\xff\x00\xfe'):
            with self.subTest(raw=raw):
                j, path, row = self.damaged(raw)
                result = j.preserve_raw(row['id'], row['state_revision'], True)
                metadata, copied = j.read_preserved(result['id'][4:])
                self.assertEqual(copied, raw); self.assertEqual(metadata['bytes'], len(raw))
                self.assertEqual(metadata['source_name'], path.name)
                self.assertEqual(metadata['sha256'], hashlib.sha256(raw).hexdigest())
                self.assertFalse(path.exists())

    def test_preserve_requires_explicit_confirmation_and_current_raw_revision(self):
        j, path, row = self.damaged()
        for confirmed in (None, False, 1, 'true'):
            with self.subTest(confirmed=confirmed):
                with self.assertRaisesRegex(ValueError, '明确确认'):
                    j.preserve_raw(row['id'], row['state_revision'], confirmed)
                self.assertEqual(path.read_bytes(), b'{incomplete')
        with self.assertRaisesRegex(ValueError, '已更新'):
            j.preserve_raw(row['id'], '0' * 64, True)
        path.write_bytes(b'{later bytes')
        with self.assertRaisesRegex(ValueError, '已更新'):
            j.preserve_raw(row['id'], row['state_revision'], True)
        self.assertEqual(path.read_bytes(), b'{later bytes')
        self.assertFalse(j.preserved_directory.exists())

    def test_read_and_size_failures_do_not_offer_or_consume_raw_revision(self):
        j, path, row = self.damaged()
        with patch.object(j, '_raw', side_effect=PermissionError('synthetic read denied')):
            denied, = j.list()
            self.assertFalse(denied['raw_preservable']); self.assertNotIn('state_revision', denied)
            self.assertIn('read denied', denied['error'])
            with self.assertRaises(PermissionError): j.preserve_raw(row['id'], row['state_revision'], True)
        with patch('companion.session_exit.MAX_DRAFT_FILE', 4):
            oversized, = j.list()
            self.assertFalse(oversized['raw_preservable']); self.assertNotIn('state_revision', oversized)
            with self.assertRaisesRegex(ValueError, '大小限制'):
                j.preserve_raw(row['id'], row['state_revision'], True)
        self.assertEqual(path.read_bytes(), b'{incomplete'); self.assertFalse(j.preserved_directory.exists())

    def test_original_write_and_fsync_failures_keep_active_original(self):
        j, path, row = self.damaged()
        with patch.object(j, '_write_original', side_effect=OSError('synthetic full')):
            with self.assertRaisesRegex(OSError, 'synthetic full'):
                j.preserve_raw(row['id'], row['state_revision'], True)
        with patch('companion.session_exit.os.fsync', side_effect=OSError('synthetic fsync failure')):
            with self.assertRaisesRegex(OSError, 'fsync'):
                j.preserve_raw(row['id'], row['state_revision'], True)
        self.assertEqual(path.read_bytes(), b'{incomplete')
        rows = j.list_preserved()
        self.assertTrue(rows); self.assertTrue(all(row.get('error') for row in rows))

    def test_short_original_write_is_rejected_before_consuming_active_source(self):
        from unittest.mock import MagicMock
        j, path, row = self.damaged()
        actual_open = Path.open
        def short_open(selected, *args, **kwargs):
            if selected.suffix == '.raw':
                stream = MagicMock(); stream.__enter__.return_value = stream; stream.write.return_value = 1
                return stream
            return actual_open(selected, *args, **kwargs)
        with patch.object(Path, 'open', short_open):
            with self.assertRaisesRegex(OSError, '未完整写入'):
                j.preserve_raw(row['id'], row['state_revision'], True)
        self.assertEqual(path.read_bytes(), b'{incomplete')

    def test_raw_copy_verification_failure_keeps_active_source_and_reports_preserved_error(self):
        j, path, row = self.damaged()
        write = j._write_original
        def corrupt_copy(selected, raw):
            write(selected, raw)
            if selected.suffix == '.raw': selected.write_bytes(b'changed stored copy')
        with patch.object(j, '_write_original', side_effect=corrupt_copy):
            with self.assertRaisesRegex(ValueError, '大小或内容已变化'):
                j.preserve_raw(row['id'], row['state_revision'], True)
        self.assertEqual(path.read_bytes(), b'{incomplete')
        preserved, = j.list_preserved(); self.assertTrue(preserved['error'])
        with self.assertRaises(ValueError): j.original(preserved['id'], row['state_revision'])

    def test_source_changed_after_copy_keeps_new_active_bytes_and_verified_old_copy(self):
        j, path, row = self.damaged()
        read = j.read_preserved
        def change_after_copy(identity):
            result = read(identity); path.write_bytes(b'{new active original'); return result
        with patch.object(j, 'read_preserved', side_effect=change_after_copy):
            with self.assertRaisesRegex(ValueError, '保留期间'):
                j.preserve_raw(row['id'], row['state_revision'], True)
        self.assertEqual(path.read_bytes(), b'{new active original')
        preserved, = j.list_preserved()
        self.assertEqual(j.original(preserved['id'], preserved['state_revision'])[1], b'{incomplete')

    def test_source_remove_failure_retains_active_original_and_usable_raw_copy(self):
        j, path, row = self.damaged()
        with patch.object(Path, 'unlink', side_effect=PermissionError('synthetic remove denied')):
            with self.assertRaises(PermissionError): j.preserve_raw(row['id'], row['state_revision'], True)
        self.assertEqual(path.read_bytes(), b'{incomplete')
        preserved, = j.list_preserved()
        self.assertEqual(j.original(preserved['id'], preserved['state_revision'])[1], b'{incomplete')

    def test_raw_preserved_metadata_is_strict_and_changed_download_revision_is_rejected(self):
        j, path, row = self.damaged()
        result = j.preserve_raw(row['id'], row['state_revision'], True)
        identity = result['id'][4:]
        metadata_path = j.preserved_directory / (identity + '.json')
        original = metadata_path.read_bytes(); metadata = json.loads(original)
        for changes in ({'format': True}, {'bytes': True}, {'source_name': '../private'},
                        {'id': 'b' * 32}, {'sha256': 'x' * 64}, {'extra': 1}):
            with self.subTest(changes=changes):
                metadata_path.write_text(json.dumps({**metadata, **changes}), encoding='utf-8')
                with self.assertRaises(ValueError): j.read_preserved(identity)
        metadata_path.write_bytes(original)
        with self.assertRaisesRegex(ValueError, '已变化'): j.original(result['id'], '0' * 64)
        self.assertEqual(j.original(result['id'], row['state_revision'])[1], b'{incomplete')

    def test_default_200_record_quota_can_be_released_then_checkpoint_succeeds(self):
        session = Session(self.config); j = session.exit_recovery; j.directory.mkdir(exist_ok=True)
        for number in range(200):
            (j.directory / (format(number, '032x') + '.json.pending')).write_bytes(b'{interrupted')
        state = self.report(session)
        self.assertFalse(state['participants'][0]['recovery_saved'])
        rows = session.list_exit_drafts(); self.assertEqual(len(rows), 200)
        row = rows[0]
        session.exit_action({'action': 'draft-preserve-raw', 'id': row['id'],
            'expected_revision': row['state_revision'], 'confirmed': True})
        state = self.report(session, revision=2, raw='after confirmed preservation')
        self.assertTrue(state['participants'][0]['recovery_saved'])
        self.assertEqual(len(j._files()), 200)
        self.assertEqual(len(j.list_preserved()), 1)
        self.assertEqual(j.load(j.identity('web-aaaaaaaa'))['draft']['numeric'][0]['raw']['power'], 'after confirmed preservation')

    def test_incompatible_numeric_metadata_still_has_raw_preservation_path(self):
        session = Session(self.config); self.report(session)
        identity = session.exit_recovery.identity('web-aaaaaaaa')
        path = session.exit_recovery.directory / (identity + '.json')
        record = json.loads(path.read_bytes()); record['record']['saved'] = 10 ** 1000
        original = json.dumps(record).encode(); path.write_bytes(original)
        restarted = Session(self.config); row, = restarted.list_exit_drafts()
        self.assertTrue(row['raw_preservable']); self.assertTrue(row['error'])
        result = restarted.exit_recovery.preserve_raw(row['id'], row['state_revision'], True)
        self.assertEqual(restarted.exit_recovery.read_preserved(result['id'][4:])[1], original)

    def test_valid_recovery_cannot_be_downgraded_to_raw_original(self):
        original = Session(self.config); self.report(original)
        restarted = Session(self.config); row, = restarted.list_exit_drafts()
        path = self.directory / 'exit-recovery' / (row['id'] + '.json'); before = path.read_bytes()
        with self.assertRaisesRegex(ValueError, '完整草稿'):
            restarted.exit_recovery.preserve_raw(row['id'], row['state_revision'], True)
        self.assertEqual(path.read_bytes(), before)
        self.assertFalse(restarted.exit_recovery.preserved_directory.exists())

    def test_pending_archive_copy_and_remove_failures_preserve_original(self):
        self.assertEqual(self.crash_pending().returncode,23)
        j=self.journal()
        row,=j.list()
        path=self.directory/'exit-recovery'/(row['id'][:-8]+'.json.pending')
        before=path.read_bytes()
        with patch.object(j.saved_drafts,'import_record',side_effect=OSError('synthetic disk full')):
            with self.assertRaises(OSError):j.archive(row['id'],row['state_revision'])
        self.assertEqual(path.read_bytes(),before)
        with patch.object(Path,'unlink',side_effect=OSError('synthetic remove denied')):
            with self.assertRaises(OSError):j.archive(row['id'],row['state_revision'])
        self.assertEqual(path.read_bytes(),before)
        archived,=j.saved_drafts.list(include_archived=True)
        self.assertEqual(j.saved_drafts.load(archived['id'])['draft'],j.load(row['id'])['draft'])

    def test_archive_retries_after_source_unlink_failure_reuse_one_verified_archive_per_branch(self):
        writer = self.journal()
        writer.checkpoint('web-aaaaaaaa', 1, True, {'raw': '  原输入'}, 'web', '表单')
        committed, = writer.directory.glob('*.json')
        pending = committed.with_suffix('.json.pending')
        original = committed.read_bytes()
        pending.write_bytes(original)
        revision = hashlib.sha256(original).hexdigest()
        ids = set()
        unlink = Path.unlink
        for path, selector in ((committed, committed.stem), (pending, committed.stem + '.pending')):
            def deny_source(item, *args, **kwargs):
                if item == path:
                    raise PermissionError('source is busy')
                return unlink(item, *args, **kwargs)
            for attempt in range(3):
                journal = self.journal()
                with patch.object(Path, 'unlink', deny_source), self.assertRaisesRegex(PermissionError, 'source is busy'):
                    journal.archive(selector, revision)
                self.assertEqual(path.read_bytes(), original)
                rows = journal.saved_drafts.list(include_archived=True)
                self.assertEqual(len(rows), len(ids) + 1)
                current, = {row['id'] for row in rows} - ids
                archive = journal.saved_drafts.directory / (current + '.json')
                if attempt == 0:
                    published = archive.read_bytes()
                self.assertEqual(archive.read_bytes(), published)
            result = self.journal().archive(selector, revision)
            self.assertEqual((result['id'], result['state']), (current, 'archived'))
            self.assertFalse(path.exists())
            self.assertEqual(self.journal().archive(selector, revision), result)
            self.assertEqual(Session(self.config).set_exit_draft_lifecycle(selector, 'archived', revision), result)
            ids.add(current)
        self.assertEqual(len(ids), 2)

    def test_archive_preserves_empty_and_truncated_publications_and_retries_once(self):
        for suffix, fragment in [('a', b''), ('b', b'{"format": 2, "draft":')]:
            writer = self.journal()
            writer.checkpoint('web-' + suffix * 8, 1, True, {'raw': '原始输入'}, 'web', '表单')
            journal = self.journal()
            row, = journal.list()
            selector, revision = row['id'], row['state_revision']
            stored = journal._archive_id(selector, revision)
            directory = journal.saved_drafts.directory
            directory.mkdir(exist_ok=True)
            destination = directory / (stored + '.json')
            destination.write_bytes(fragment)
            receipt = journal.archive(selector, revision)
            self.assertEqual((receipt['id'], receipt['state']), (stored, 'archived'))
            self.assertEqual(journal.saved_drafts.load(stored)['draft'], {'raw': '原始输入'})
            self.assertEqual(self.journal().archive(selector, revision), receipt)
            retained, = directory.glob(stored + '.partial-*.raw')
            self.assertEqual(retained.read_bytes(), fragment)
            self.assertEqual(journal.list(), [])

    def test_archive_conflicting_valid_record_cannot_be_quarantined_or_replaced(self):
        writer = self.journal()
        writer.checkpoint('web-aaaaaaaa', 1, True, {'raw':'source'}, 'web', '表单')
        reader = self.journal()
        row, = reader.list()
        stored = reader._archive_id(row['id'], row['state_revision'])
        source, _ = reader._read(row['id'])
        reader.saved_drafts.import_record({**source['record'], 'id':stored, 'format':2, 'lifecycle':'archived',
                                           'draft':{'raw':'other'}})
        with self.assertRaisesRegex(ValueError, '不同内容'):
            reader.archive(row['id'], row['state_revision'])
        self.assertEqual(reader.saved_drafts.load(stored)['draft'], {'raw':'other'})
        self.assertEqual(reader.load(row['id'])['draft'], {'raw':'source'})
        self.assertFalse(list(reader.saved_drafts.directory.glob('*.partial-*.raw')))

    def test_lost_archive_receipt_detects_subsequent_valid_json_edit(self):
        writer = self.journal()
        writer.checkpoint('web-aaaaaaaa', 1, True, {'raw': '原输入'}, 'web', '表单')
        reader = self.journal()
        row, = reader.list()
        result = reader.archive(row['id'], row['state_revision'])
        path = reader.saved_drafts.directory / (result['id'] + '.json')
        record = json.loads(path.read_bytes())
        record['draft']['raw'] = '外部编辑'
        external = json.dumps(record).encode()
        path.write_bytes(external)
        with self.assertRaisesRegex(ValueError, '归档状态无法核对'):
            self.journal().archive(row['id'], row['state_revision'])
        self.assertEqual(path.read_bytes(), external)

    def test_reactivated_archive_blocks_consumption_on_retry(self):
        writer = self.journal()
        writer.checkpoint('web-aaaaaaaa', 1, True, {'raw': '原输入'}, 'web', '表单')
        journal = self.journal()
        row, = journal.list()
        path = journal.directory / (row['id'] + '.json')
        raw = path.read_bytes()
        unlink = Path.unlink
        def deny_source(item, *args, **kwargs):
            if item == path:
                raise PermissionError('busy')
            return unlink(item, *args, **kwargs)
        with patch.object(Path, 'unlink', deny_source), self.assertRaises(PermissionError):
            journal.archive(row['id'], row['state_revision'])
        archive, = journal.saved_drafts.list(include_archived=True)
        journal.saved_drafts.set_lifecycle(archive['id'], 'active', archive['state_revision'])
        with self.assertRaisesRegex(ValueError, '归档状态已变化'):
            self.journal().archive(row['id'], row['state_revision'])
        self.assertEqual(path.read_bytes(), raw)
        self.assertEqual([r['id'] for r in journal.saved_drafts.list()], [archive['id']])

    def test_changed_pending_rejects_stale_archive_without_consuming_either_sibling(self):
        self.assertEqual(self.crash_pending(initial=True).returncode,23)
        j=self.journal()
        row=next(row for row in j.list() if row['pending'])
        path=self.directory/'exit-recovery'/(row['id'][:-8]+'.json.pending')
        value=json.loads(path.read_bytes())
        value['revision']+=1;value['record']['draft']['numeric'][0]['raw']['power']='later pending raw'
        path.write_text(json.dumps(value),encoding='utf-8')
        paths=list((self.directory/'exit-recovery').glob('*.json*'))
        before={path.name:path.read_bytes() for path in paths}
        with self.assertRaisesRegex(ValueError,'已更新'):j.archive(row['id'],row['state_revision'])
        self.assertEqual(before,{path.name:path.read_bytes() for path in paths})
        self.assertEqual(j.saved_drafts.list(include_archived=True),[])

    def test_pending_changed_during_archive_keeps_new_bytes_and_verified_old_copy(self):
        self.assertEqual(self.crash_pending().returncode,23)
        j=self.journal()
        row,=j.list()
        path=self.directory/'exit-recovery'/(row['id'][:-8]+'.json.pending')
        old=j.load(row['id'])
        value=json.loads(path.read_bytes())
        value['revision']+=1;value['record']['draft']['numeric'][0]['raw']['power']='external later raw'
        replacement=json.dumps(value).encode()
        original_import=j.saved_drafts.import_record
        def change_during_import(record):
            saved=original_import(record)
            path.write_bytes(replacement)
            return saved
        with patch.object(j.saved_drafts,'import_record',side_effect=change_during_import):
            with self.assertRaisesRegex(ValueError,'归档期间'):j.archive(row['id'],row['state_revision'])
        self.assertEqual(path.read_bytes(),replacement)
        archived,=j.saved_drafts.list(include_archived=True)
        self.assertEqual(j.saved_drafts.load(archived['id'])['draft'],old['draft'])

    def test_pending_archive_serializes_real_writer_and_stale_json_archive_keeps_new_checkpoint(self):
        self.assertEqual(self.crash_pending(initial=True,raw='interrupted raw').returncode,23)
        j=self.journal()
        rows=j.list()
        pending=next(row for row in rows if row['pending'])
        committed=next(row for row in rows if not row['pending'])
        script='''import json,sys,time
from pathlib import Path
from companion.session_exit import ExitDraftStore,ExitRecoveryJournal
directory=Path(sys.argv[1])
j=ExitRecoveryJournal(directory/'exit-recovery',ExitDraftStore(directory/'exit-drafts'))
j.session_id=json.loads((j.directory/(sys.argv[2]+'.json.pending')).read_bytes())['session_id']
(directory/'ready').write_text('ready')
deadline=time.monotonic()+5
while not (directory/'go').exists():
    if time.monotonic()>deadline:raise RuntimeError('go timeout')
    time.sleep(.01)
(directory/'attempting').write_text('attempting')
j.checkpoint('web-aaaaaaaa',3,True,{'raw':'newest checkpoint'},'web','new')
(directory/'done').write_text('done')
'''
        writer=subprocess.Popen([sys.executable,'-B','-c',script,str(self.directory),committed['id']],
            cwd=Path(__file__).resolve().parents[1],stdout=subprocess.PIPE,stderr=subprocess.PIPE)
        def finish_writer():
            if writer.poll() is None:writer.kill()
            writer.communicate(timeout=8)
        self.addCleanup(finish_writer)
        def wait_path(name):
            deadline=time.monotonic()+5
            while not (self.directory/name).exists():
                if time.monotonic()>deadline:self.fail(name+' timeout')
                time.sleep(.01)
        wait_path('ready')
        original_import=j.saved_drafts.import_record
        def while_archive_locked(record):
            (self.directory/'go').write_text('go')
            wait_path('attempting')
            time.sleep(.2)
            self.assertFalse((self.directory/'done').exists())
            return original_import(record)
        with patch.object(j.saved_drafts,'import_record',side_effect=while_archive_locked):
            archived=j.archive(pending['id'],pending['state_revision'])
        _,stderr=writer.communicate(timeout=8)
        self.assertEqual(writer.returncode,0,stderr.decode(errors='replace'))
        self.assertEqual(j.saved_drafts.load(archived['id'])['draft']['numeric'][0]['raw']['power'],'interrupted raw')
        self.assertEqual(j.load(committed['id'])['draft'],{'raw':'newest checkpoint'})
        with self.assertRaisesRegex(ValueError,'已更新'):j.archive(committed['id'],committed['state_revision'])
        self.assertEqual(j.load(committed['id'])['draft'],{'raw':'newest checkpoint'})

    def test_actual_process_crash_recovers_last_reported_raw_input_without_applying(self):
        script='''import os,sys
from pathlib import Path
from companion.service import Session
s=Session(Path(sys.argv[1]))
s.report_exit_surface('web-aaaaaaaa',7,True,draft={'format':2,'schema':'denghuo-web-session','numeric':[{'identity':'actors.buffs.healing','raw':{'power':'  -unfinished\\t  '}}]},kind='web',label='原始数值')
assert s.exit_coordinator.flush_checkpoints(5)
assert s.exit_status()['participants'][0]['recovery_saved']
os._exit(23)
'''
        result=subprocess.run([sys.executable,'-B','-c',script,str(self.config)],cwd=Path(__file__).resolve().parents[1],capture_output=True)
        self.assertEqual(result.returncode,23,result.stderr.decode(errors='replace'))
        restarted=Session(self.config)
        rows=restarted.list_exit_drafts()
        self.assertEqual(len(rows),1,'a reported dirty draft must survive a real service crash')
        self.assertTrue(rows[0]['recovery'])
        record=restarted.load_exit_draft(rows[0]['id'])
        self.assertEqual(record['draft']['numeric'][0]['raw']['power'],'  -unfinished\t  ')
        self.assertFalse(self.config.exists(),'recovery must not apply configuration or write game data')
        self.assertEqual(restarted.exit_status()['participants'],[])

    def test_each_surface_and_session_has_its_own_revision_and_recovery(self):
        first=Session(self.config)
        self.report(first,'a',2,raw='first-a')
        self.report(first,'b',1,raw='first-b')
        second=Session(self.config)
        self.assertEqual(len(second.list_exit_drafts()),2)
        self.report(second,'a',1,raw='second-a')
        with self.assertRaises(ValueError):self.report(first,'a',1,raw='stale')
        with self.assertRaises(ValueError):self.report(first,'a',2,raw='same-revision-changed')
        self.report(first,'a',3,raw='new-first-a')
        third=Session(self.config)
        raw={third.load_exit_draft(row['id'])['draft']['numeric'][0]['raw']['power'] for row in third.list_exit_drafts()}
        self.assertEqual(raw,{'new-first-a','first-b','second-a'})
        self.report(second,'a',2,False,raw='second-a')
        final=Session(self.config)
        self.assertEqual(len(final.list_exit_drafts()),2,'cleaning one session must not clear another session')

    def test_identical_reports_do_not_rewrite_and_new_revision_retries_failed_storage(self):
        session=Session(self.config)
        with patch('companion.session_exit.atomic_json',side_effect=OSError('synthetic disk full')):
            state=self.report(session)
        own=state['participants'][0]
        self.assertTrue(own['dirty']);self.assertFalse(own['has_recovery_draft'])
        self.assertIn('自动保留',own['recovery_error'])
        self.assertEqual(Session(self.config).list_exit_drafts(),[])
        state=self.report(session)
        self.assertTrue(state['participants'][0]['has_recovery_draft'])
        self.assertEqual(state['participants'][0]['recovery_error'],'')
        with patch('companion.session_exit.atomic_json',side_effect=AssertionError('identical heartbeat must not write')), \
                patch.object(session.exit_recovery,'_storage_lock',side_effect=AssertionError('identical heartbeat must not acquire a disk lock')):
            self.report(session)
        restarted=Session(self.config)
        self.assertEqual(len(restarted.list_exit_drafts()),1)

    def test_cancel_keeps_recovery_and_explicit_discard_clears_only_current_surface(self):
        session=Session(self.config)
        self.report(session)
        request=session.request_exit('web-aaaaaaaa')
        session.acknowledge_exit(request['id'],'web-aaaaaaaa','cancel',1)
        self.assertEqual(len(Session(self.config).list_exit_drafts()),1)
        request=session.request_exit('web-aaaaaaaa')
        with patch.object(session.exit_coordinator,'_finish_if_ready'):
            session.acknowledge_exit(request['id'],'web-aaaaaaaa','discard',1)
        self.assertEqual(Session(self.config).list_exit_drafts(),[])

    def test_archiving_recovery_preserves_a_verified_durable_raw_copy(self):
        original=Session(self.config)
        self.report(original,raw='  invalid 9x  ')
        restarted=Session(self.config)
        row=restarted.list_exit_drafts()[0]
        raw=restarted.load_exit_draft(row['id'])['draft']
        result=restarted.exit_action({'action':'draft-state','id':row['id'],'state':'archived','expected_revision':row['state_revision']})
        self.assertEqual(result['draft_state']['state'],'archived')
        self.assertEqual(restarted.list_exit_drafts(),[])
        archived=restarted.list_exit_drafts(include_archived=True)
        self.assertEqual(len(archived),1);self.assertFalse(archived[0].get('recovery',False))
        self.assertEqual(restarted.load_exit_draft(archived[0]['id'])['draft'],raw)
        self.assertFalse((self.directory/'exit-recovery'/(row['id']+'.json')).exists())

    def test_explicit_draft_load_requires_the_selected_content_and_lifecycle(self):
        session = Session(self.config)
        raw = {'entry': 'actors.buffs.healing', 'raw_params': {'power': ' 32 '}}
        saved = session.save_exit_draft('web-aaaaaaaa', 'numeric', 'unfinished', raw)
        path = Path(saved['path']); original = path.read_bytes()
        row, = session.list_exit_drafts()
        payload = {'action': 'draft-load', 'id': row['id']}
        for revision in (None, '', 'invalid'):
            with self.subTest(revision=revision), self.assertRaisesRegex(ValueError, '重新读取'):
                session.exit_action({**payload, 'expected_revision': revision})
        captured = session.exit_action({**payload, 'expected_revision': row['state_revision']})['draft']
        self.assertEqual(captured['draft'], raw)
        session.set_exit_draft_lifecycle(row['id'], 'archived', row['state_revision'])
        with self.assertRaisesRegex(ValueError, '已变化'):
            session.exit_action({**payload, 'expected_revision': row['state_revision']})
        archived, = session.list_exit_drafts(include_archived=True)
        self.assertEqual(session.exit_action({**payload, 'expected_revision': archived['state_revision']})['draft']['draft'], raw)
        self.assertEqual(path.read_bytes(), original)
        changed = json.loads(original); changed['draft']['raw_params']['power'] = '99'
        path.write_text(json.dumps(changed), encoding='utf-8')
        with self.assertRaisesRegex(ValueError, '归档状态无法核对'):
            session.exit_action({**payload, 'expected_revision': archived['state_revision']})
        self.assertEqual(captured['draft'], raw)

    def test_explicit_draft_replacement_and_mid_load_changes_do_not_substitute_content(self):
        for operation in ('replace-before', 'replace-during', 'archive-during'):
            with self.subTest(operation=operation):
                store = ExitDraftStore(self.directory / operation)
                saved = store.save('web-aaaaaaaa', 'numeric', 'unfinished', {'raw': ' 32 '})
                identity = saved['id']; path = Path(saved['path']); original = path.read_bytes()
                revision = store.lifecycle(identity)['state_revision']
                changed = json.loads(original); changed['draft']['raw'] = '99'
                def mutate():
                    if operation == 'archive-during':
                        ExitDraftStore(store.directory).set_lifecycle(identity, 'archived', revision)
                    else:
                        path.write_text(json.dumps(changed), encoding='utf-8')
                if operation == 'replace-before':
                    mutate()
                    with self.assertRaisesRegex(ValueError, '已变化'):
                        store.load(identity, revision)
                    current = store.lifecycle(identity)['state_revision']
                    self.assertEqual(store.load(identity, current)['draft']['raw'], '99')
                else:
                    read = store._read; calls = 0
                    def changed_read(key):
                        nonlocal calls
                        result = read(key); calls += 1
                        if calls == 1: mutate()
                        return result
                    with patch.object(store, '_read', changed_read), self.assertRaisesRegex(ValueError, '已变化'):
                        store.load(identity, revision)
                    self.assertEqual(json.loads(path.read_bytes())['draft']['raw'], ' 32 ' if operation == 'archive-during' else '99')

    def test_closed_web_drafts_can_be_loaded_and_archived_without_restarting(self):
        session = Session(self.config)
        raw = {'format': 2, 'schema': 'denghuo-web-session',
               'numeric': [{'identity': 'actors.buffs.healing', 'raw': {'power': ' 1e '}}],
               'compare': {'level_a': [{'value': '-', 'checked': False}]},
               'alchemy': {'targets': [{'recipe': 'potion-healing', 'quantity': '2'}], 'energy': '7'}}
        session.report_exit_surface('web-aaaaaaaa', 1, True, draft=raw, kind='web')
        self.assertTrue(session.exit_coordinator.flush_checkpoints(5))
        self.assertEqual(session.list_exit_drafts(), [], 'online windows keep their own editing state')
        session.unregister_exit_surface('web-aaaaaaaa', 1, True, draft=raw)
        self.report(session, 'b', dirty=False, raw='new renderer')
        row, = session.exit_action({'action': 'draft-list'})['drafts']
        self.assertEqual(row['surface_id'], 'web-aaaaaaaa')
        self.assertEqual(session.exit_action({'action': 'draft-load', 'id': row['id'], 'expected_revision': row['state_revision']})['draft']['draft'], raw)
        result = session.set_exit_draft_lifecycle(row['id'], 'archived', row['state_revision'])
        self.assertEqual(session.list_exit_drafts(), [])
        self.assertEqual(session.load_exit_draft(result['id'])['draft'], raw)
        self.assertEqual(session.exit_status()['phase'], 'idle')

    def test_expired_window_recovery_hides_again_when_it_reconnects(self):
        from companion.session_exit import ONLINE_SECONDS
        session = Session(self.config)
        clock = [100]
        session.exit_coordinator.clock = lambda: clock[0]
        self.report(session, raw='unfinished input')
        clock[0] += ONLINE_SECONDS + 1
        row, = session.list_exit_drafts()
        path = session.exit_recovery.directory / (row['id'] + '.json')
        original = path.read_bytes()
        self.report(session, raw='unfinished input')
        self.assertEqual(session.list_exit_drafts(), [])
        with self.assertRaisesRegex(ValueError, '当前窗口'):
            session.set_exit_draft_lifecycle(row['id'], 'archived', row['state_revision'])
        with self.assertRaisesRegex(ValueError, '重新连接'):
            session.exit_action({'action': 'draft-load', 'id': row['id'], 'expected_revision': row['state_revision']})
        self.assertEqual(path.read_bytes(), original)

    def test_stale_load_does_not_substitute_a_newer_offline_checkpoint(self):
        session = Session(self.config)
        self.report(session, raw=' 1e ')
        session.unregister_exit_surface('web-aaaaaaaa', 1, True)
        self.assertTrue(session.exit_coordinator.flush_checkpoints(5))
        row, = session.list_exit_drafts()
        with self.assertRaisesRegex(ValueError, '重新读取'):
            session.exit_action({'action': 'draft-load', 'id': row['id']})
        self.report(session, revision=2, raw='777')
        session.unregister_exit_surface('web-aaaaaaaa', 2, True)
        self.assertTrue(session.exit_coordinator.flush_checkpoints(5))
        with self.assertRaisesRegex(ValueError, '已更新'):
            session.exit_action({'action': 'draft-load', 'id': row['id'], 'expected_revision': row['state_revision']})
        current, = session.list_exit_drafts()
        captured = session.load_exit_draft(current['id'], current['state_revision'])
        self.assertEqual(captured['draft']['numeric'][0]['raw']['power'], '777')
        self.report(session, revision=3, raw='888')
        self.assertEqual(captured['draft']['numeric'][0]['raw']['power'], '777', 'a returned copy stays at the selected revision')

    def test_reconnection_during_load_keeps_both_windows_unchanged(self):
        session = Session(self.config)
        self.report(session, raw='unfinished input')
        session.unregister_exit_surface('web-aaaaaaaa', 1, True)
        self.assertTrue(session.exit_coordinator.flush_checkpoints(5))
        row, = session.list_exit_drafts()
        read = session.exit_recovery._read
        def reconnect(identity):
            result = read(identity)
            session.register_exit_surface('web-aaaaaaaa', kind='web')
            return result
        with patch.object(session.exit_recovery, '_read', side_effect=reconnect):
            with self.assertRaisesRegex(ValueError, '重新连接'):
                session.load_exit_draft(row['id'], row['state_revision'])
        self.assertEqual(session.list_exit_drafts(), [])
        self.assertEqual(read(row['id'])[0]['record']['draft']['numeric'][0]['raw']['power'], 'unfinished input')

    def test_reconnection_during_archive_preserves_the_current_checkpoint(self):
        session = Session(self.config)
        self.report(session, raw='unfinished input')
        session.unregister_exit_surface('web-aaaaaaaa', 1, True)
        self.assertTrue(session.exit_coordinator.flush_checkpoints(5))
        row, = session.list_exit_drafts()
        path = session.exit_recovery.directory / (row['id'] + '.json')
        original = path.read_bytes()
        save = session.exit_drafts.import_record
        def reconnect(record):
            result = save(record)
            session.register_exit_surface('web-aaaaaaaa', kind='web')
            return result
        with patch.object(session.exit_drafts, 'import_record', side_effect=reconnect):
            with self.assertRaisesRegex(ValueError, '重新连接'):
                session.set_exit_draft_lifecycle(row['id'], 'archived', row['state_revision'])
        self.assertEqual(path.read_bytes(), original)
        self.assertEqual(session.list_exit_drafts(), [])
        archived, = session.list_exit_drafts(include_archived=True)
        self.assertEqual(session.load_exit_draft(archived['id'])['draft']['numeric'][0]['raw']['power'], 'unfinished input')

    def test_stale_archive_preserves_a_later_checkpoint(self):
        original=Session(self.config)
        self.report(original,raw='first')
        restarted=Session(self.config)
        row=restarted.list_exit_drafts()[0]
        self.report(original,revision=2,raw='newer')
        with self.assertRaises(ValueError):
            restarted.exit_action({'action':'draft-state','id':row['id'],'state':'archived','expected_revision':row['state_revision']})
        self.assertEqual(restarted.load_exit_draft(row['id'])['draft']['numeric'][0]['raw']['power'],'newer')

    def test_recovery_capacity_error_is_visible_and_existing_originals_remain(self):
        from companion import session_exit
        session=Session(self.config)
        with patch.object(session_exit,'MAX_RECOVERY_RECORDS',1):
            first=self.report(session,'a',raw='preserved')
            self.assertTrue(first['participants'][0]['has_recovery_draft'])
            second=self.report(session,'b',raw='not persisted')
        failed=next(row for row in second['participants'] if row['surface_id']=='web-bbbbbbbb')
        self.assertFalse(failed['has_recovery_draft']);self.assertIn('自动保留',failed['recovery_error'])
        restarted=Session(self.config)
        self.assertEqual(len(restarted.list_exit_drafts()),1)
        self.assertEqual(restarted.load_exit_draft(restarted.list_exit_drafts()[0]['id'])['draft']['numeric'][0]['raw']['power'],'preserved')

    def test_discarded_revision_is_not_recreated_by_a_confirming_heartbeat(self):
        session=Session(self.config)
        self.report(session,'a')
        self.report(session,'b')
        request=session.request_exit('web-aaaaaaaa')
        session.acknowledge_exit(request['id'],'web-aaaaaaaa','discard',1)
        self.report(session,'a')
        restarted=Session(self.config)
        self.assertEqual([row['surface_id'] for row in restarted.list_exit_drafts()],['web-bbbbbbbb'])
        session.acknowledge_exit(request['id'],'web-bbbbbbbb','cancel',1)
        self.report(session,'a')
        self.assertEqual(len(Session(self.config).list_exit_drafts()),2,'cancelled exit keeps all live raw drafts recoverable')

    def test_failed_offline_checkpoint_clear_does_not_acknowledge_or_finish(self):
        session=Session(self.config)
        self.report(session)
        session.unregister_exit_surface('web-aaaaaaaa',1,True,draft=None)
        request=session.request_exit('native')
        with patch.object(session.exit_coordinator,'checkpoint',side_effect=OSError('synthetic denied clear')):
            with self.assertRaises(OSError):
                session.exit_coordinator.resolve_offline(request['id'],'web-aaaaaaaa','discard',1)
        self.assertIsNone(session.exit_status()['participants'][0]['ack'])
        self.assertEqual(session.exit_status()['phase'],'confirming')
        self.assertEqual(len(Session(self.config).list_exit_drafts()),1)

    def test_unchanged_heartbeat_keeps_saved_status_during_read_only_verification(self):
        session = Session(self.config)
        self.report(session, raw='preserved raw')
        coordinator = session.exit_coordinator
        entered, release = threading.Event(), threading.Event()
        original = coordinator.verify_checkpoint
        def verify(*args):
            self.assertIsNone(args[3], 'a confirmed revision verifies stored bytes without copying the live draft')
            entered.set()
            if not release.wait(3):
                raise AssertionError('verification was not released')
            return original(*args)
        try:
            with patch.object(coordinator, 'verify_checkpoint', side_effect=verify), \
                    patch.object(coordinator, 'checkpoint', side_effect=AssertionError('unchanged draft was rewritten')):
                for _ in range(3):
                    result = session.exit_action({'action':'heartbeat', 'surface_id':'web-aaaaaaaa', 'revision':1})
                    self.assertFalse(result['need_full_draft'])
                    self.assertTrue(entered.wait(1))
                    own = session.exit_status()['participants'][0]
                    self.assertTrue(own['recovery_saved'])
                    self.assertFalse(own['recovery_pending'])
                release.set()
                self.assertTrue(coordinator.flush_checkpoints(3))
            self.assertTrue(session.exit_status()['participants'][0]['recovery_saved'])
        finally:
            release.set()
        self.assertTrue(self.report(session, revision=2, raw='edited')['participants'][0]['recovery_saved'])

    def test_unchanged_heartbeat_detects_corrupted_disk_copy_and_preserves_it(self):
        session=Session(self.config)
        self.report(session,raw='current raw')
        identity=session.exit_recovery.identity('web-aaaaaaaa')
        path=self.directory/'exit-recovery'/(identity+'.json')
        damaged=b'{incomplete external replacement'
        path.write_bytes(damaged)
        self.assertFalse(session.exit_coordinator.heartbeat('web-aaaaaaaa', 1)['need_full_draft'])
        self.assertTrue(session.exit_coordinator.flush_checkpoints(3))
        own=session.exit_status()['participants'][0]
        self.assertFalse(own['has_recovery_draft'])
        self.assertFalse(own['recovery_saved'])
        self.assertTrue(own['recovery_error'])
        self.assertEqual(path.read_bytes(),damaged)
        self.assertEqual(session.exit_coordinator.surfaces['web-aaaaaaaa']['draft']['numeric'][0]['raw']['power'],'current raw')
        saved=session.save_exit_draft('web-aaaaaaaa','web','explicit current copy',session.exit_coordinator.surfaces['web-aaaaaaaa']['draft'])
        self.assertEqual(session.exit_drafts.load(saved['id'])['draft']['numeric'][0]['raw']['power'],'current raw')

    def test_unchanged_heartbeat_detects_valid_old_bytes_replacing_current_checkpoint(self):
        session=Session(self.config)
        self.report(session,revision=1,raw='older raw')
        identity=session.exit_recovery.identity('web-aaaaaaaa')
        path=self.directory/'exit-recovery'/(identity+'.json')
        older=path.read_bytes()
        self.report(session,revision=2,raw='current raw')
        path.write_bytes(older)
        state=self.report(session,revision=2,raw='current raw')
        own=state['participants'][0]
        self.assertFalse(own['has_recovery_draft'])
        self.assertFalse(own['recovery_saved'])
        self.assertIn('副本已变化',own['recovery_error'])
        self.assertEqual(path.read_bytes(),older)
        self.assertEqual(session.exit_coordinator.surfaces['web-aaaaaaaa']['draft']['numeric'][0]['raw']['power'],'current raw')

    def test_storage_lock_is_released_after_a_process_crash(self):
        script='''import os,sys
from pathlib import Path
from companion.session_exit import ExitDraftStore,ExitRecoveryJournal
j=ExitRecoveryJournal(Path(sys.argv[1])/'exit-recovery',ExitDraftStore(Path(sys.argv[1])/'exit-drafts'))
with j._storage_lock():os._exit(23)
'''
        result=subprocess.run([sys.executable,'-B','-c',script,str(self.directory)],cwd=Path(__file__).resolve().parents[1],capture_output=True)
        self.assertEqual(result.returncode,23,result.stderr.decode(errors='replace'))
        state=self.report(Session(self.config))
        self.assertTrue(state['participants'][0]['has_recovery_draft'])


if __name__=='__main__':unittest.main()
