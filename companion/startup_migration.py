"""Copy and verify a previous installation before publishing the new data directory."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import uuid

from .fs_safety import assert_unlinked as unlinked, durable_write_bytes, durable_write_json, sync_directory

MIGRATION_STATE = '.denghuo-migration-v1'
COMPLETE = b'complete\n'


def _sync_migration_directory(path):
    if os.name != 'nt':
        sync_directory(path)
        return
    import ctypes
    from ctypes import wintypes
    import msvcrt
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    create = kernel.CreateFileW
    create.argtypes = (wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD,
                       wintypes.LPVOID, wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE)
    create.restype = wintypes.HANDLE
    close = kernel.CloseHandle
    close.argtypes, close.restype = (wintypes.HANDLE,), wintypes.BOOL
    # Open a directory for FlushFileBuffers via CreateFileW (Python 3.10's
    # _winapi.CreateFile uses the ANSI codepage and breaks non-ASCII paths),
    # allowing other users to read, write and rename it (GENERIC_WRITE,
    # FILE_SHARE_READ|WRITE|DELETE, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS).
    handle = create(str(path), 0x40000000, 0x7, None, 3, 0x02000000, None)
    if handle == wintypes.HANDLE(-1).value:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        fd = msvcrt.open_osfhandle(handle, os.O_WRONLY)
    except BaseException:
        close(handle)
        raise
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _incomplete_migration(directory):
    state = unlinked(directory / MIGRATION_STATE)
    if not state.exists():
        return False  # Existing installations predate completion markers.
    try:
        with unlinked(state / 'complete').open('rb') as stream:
            return stream.read(len(COMPLETE) + 1) != COMPLETE
    except FileNotFoundError:
        return True


def _complete_migration(directory):
    folders = [directory]
    for parent in folders:
        folders.extend(path for path in parent.iterdir() if path.is_dir())
    for folder in reversed(folders):
        _sync_migration_directory(folder)
    state = directory / MIGRATION_STATE
    durable_write_bytes(state / 'complete', COMPLETE)
    _sync_migration_directory(state)


def _migration_size(path, maximum):
    attrs = unlinked(path).stat()
    if not stat.S_ISREG(attrs.st_mode) or attrs.st_size > maximum:
        raise ValueError('旧资料文件类型或大小不受支持，原件仍保留，尚未迁移')
    return attrs.st_size


def _migration_digest(path, maximum):
    _migration_size(path, maximum)
    digest, size = hashlib.sha256(), 0
    with path.open('rb') as stream:
        while chunk := stream.read(65536):
            size += len(chunk)
            if size > maximum:
                raise ValueError('旧资料在迁移期间超过限制，原件仍保留，尚未迁移')
            digest.update(chunk)
    return size, digest.hexdigest()


def _copy_synced(source, target):
    with source.open('rb') as reader, target.open('xb') as writer:
        shutil.copyfileobj(reader, writer)
        writer.flush()
        shutil.copystat(source, target)
        os.fsync(writer.fileno())


def _copy_migration_file(source, target, maximum, *, expected=None):
    original = _migration_digest(source, maximum)
    if expected is not None and original != expected:
        raise ValueError('旧资料在核对后已变化，原件仍保留，尚未迁移')
    _copy_synced(source, target)
    if (_migration_digest(target, maximum) != original
            or _migration_digest(source, maximum) != original):
        raise ValueError('迁移副本核对失败或旧资料已变化，原件仍保留，尚未迁移')
    return original


def _recovery_migration_files(directory, *, recognised=False):
    from .session_exit import DRAFT_ID, MAX_DRAFT_FILE, MAX_RECOVERY_RECORDS, MAX_RECOVERY_BYTES
    directory = unlinked(directory)
    paths, total = [], 0
    if not directory.exists():
        return paths
    if not directory.is_dir():
        raise ValueError('旧自动草稿目录类型不正确，原件仍保留，尚未迁移')
    for path in sorted([*directory.glob('*.json'), *directory.glob('*.json.pending')]):
        identity = path.name[:-13] if path.name.endswith('.json.pending') else path.stem
        if not DRAFT_ID.fullmatch(identity):
            if recognised:
                raise ValueError('旧自动草稿文件名不受支持，原件仍保留，尚未迁移')
            continue
        total += _migration_size(path, MAX_DRAFT_FILE)
        paths.append(path)
        if len(paths) > MAX_RECOVERY_RECORDS or total > MAX_RECOVERY_BYTES:
            raise ValueError('旧自动草稿超过迁移限制，原件仍保留，尚未迁移')
    return paths


def _preserved_migration_files(directory, *, recognised=False):
    from .session_exit import DRAFT_ID, MAX_DRAFT_FILE
    directory = unlinked(directory)
    paths, total = [], 0
    if not directory.exists():
        return paths
    if not directory.is_dir():
        raise ValueError('旧原始恢复副本目录类型不正确，原件仍保留，尚未迁移')
    for path in sorted([*directory.glob('*.json'), *directory.glob('*.raw')]):
        if not DRAFT_ID.fullmatch(path.stem):
            if recognised:
                raise ValueError('旧原始恢复副本文件名不受支持，原件仍保留，尚未迁移')
            continue
        total += _migration_size(path, 4096 if path.suffix == '.json' else MAX_DRAFT_FILE)
        paths.append(path)
        if len(paths) > 12000 or total > 600*1024*1024:
            raise ValueError('旧原始恢复副本超过迁移限制，原件仍保留，尚未迁移')
    return paths


def _knowledge_migration_files(source):
    from .knowledge import HEALTHY_ID, MAX_BYTES
    directory = unlinked(source/'knowledge-healthy')
    if not directory.exists():return []
    if not directory.is_dir():raise ValueError('旧健康副本目录类型不正确，原件仍保留，尚未迁移')
    paths,total = [],0
    for path in sorted(directory.glob('*.json')):
        if not HEALTHY_ID.fullmatch(path.stem):continue
        total += _migration_size(path,16*MAX_BYTES)
        paths.append(path)
        if len(paths)>12000 or total>600*1024*1024:
            raise ValueError('旧健康副本超过迁移限制，原件仍保留，尚未迁移')
    return paths


def _backup_migration_files(source):
    from .backup_destination import CONTAINERS
    paths,total = [],0
    for name in CONTAINERS:
        directory = unlinked(source/name)
        if not directory.exists():continue
        if not directory.is_dir():raise ValueError('旧备份目录类型不正确，原件仍保留，尚未迁移')
        for path in directory.rglob('*'):
            unlinked(path)
            if path.is_dir():continue
            total += _migration_size(path,600*1024*1024)
            paths.append(path)
            if len(paths)>12000 or total>600*1024*1024:
                raise ValueError('旧备份及保留副本合计超过迁移限制，请在旧版内导出重要记录')
    return paths


def _recognise_default_data(source):
    """Recognise owned records, without trusting raw originals as usable forms."""
    from .backup_archive import read_archive
    from .knowledge import KnowledgeWorkspace, MAX_BYTES
    from .session_exit import ExitDraftStore, ExitRecoveryJournal, DRAFT_ID, MAX_DRAFT_FILE
    knowledge = unlinked(source/'knowledge.json')
    if knowledge.exists():
        try:
            _migration_size(knowledge, MAX_BYTES)
            KnowledgeWorkspace(knowledge, None).read_state()
            return 'verified-data'
        except ValueError:
            pass
    workspace = KnowledgeWorkspace(knowledge,None)
    for path in _knowledge_migration_files(source):
        try:
            workspace.read_healthy_copy(path.stem)
            return 'verified-data'
        except (OSError,ValueError,TypeError,KeyError,AttributeError,RecursionError,OverflowError):
            pass
    drafts = ExitDraftStore(source/'exit-drafts')
    for path in sorted(unlinked(drafts.directory).glob('*.json')):
        if DRAFT_ID.fullmatch(path.stem):
            try:
                _migration_size(path, MAX_DRAFT_FILE)
                drafts.load(path.stem)
                drafts.lifecycle(path.stem)
                return 'verified-data'
            except ValueError:
                pass
    recovery = ExitRecoveryJournal(source/'exit-recovery', drafts)
    recovery_paths = _recovery_migration_files(recovery.directory)
    for path in recovery_paths:
        identity = path.name[:-5] if path.name.endswith('.json') else path.name[:-13]+'.pending'
        try:
            recovery.read_checkpoint(identity)
            return 'verified-data'
        except ValueError:
            pass
    preserved_paths = _preserved_migration_files(recovery.preserved_directory)
    for identity in sorted({path.stem for path in preserved_paths}):
        try:
            recovery.read_preserved(identity)
            return 'verified-data'
        except (ValueError, FileNotFoundError):
            pass
    for path in _backup_migration_files(source):
        if (path.suffix == '.zip' and re.fullmatch(r'[0-9a-f]{64}(?:-[0-9]+)?', path.stem)
                and re.fullmatch(r'[0-9a-f]{24}', path.parent.name)):
            try:
                read_archive(path, identity=path.stem.split('-')[0])
                return 'verified-data'
            except ValueError:
                pass
    return 'bounded-recovery-originals' if recovery_paths or preserved_paths else None


OPTIONAL_PREFERENCES = ('knowledge.json', 'play-mode.json', 'companion-window.json', 'overlay-layout.json')


def _migration_manifest(source):
    """Bind every supported member to its copy limit and original byte digest."""
    from .backup_destination import REGISTRY
    from .session_exit import MAX_DRAFT_FILE
    limits = {source / name: 65536 for name in ('settings.json', REGISTRY)}
    limits.update({source / name: 16 * 1024 * 1024 for name in OPTIONAL_PREFERENCES})
    fixed = set(limits)
    limits.update(dict.fromkeys(_knowledge_migration_files(source), 16 * 1024 * 1024))
    limits.update(dict.fromkeys(_backup_migration_files(source), 600 * 1024 * 1024))
    drafts = unlinked(source / 'exit-drafts')
    if drafts.exists() and not drafts.is_dir():
        raise ValueError('旧草稿目录类型不正确，原件仍保留，尚未迁移')
    for path in drafts.glob('*.json'):
        limits[path] = 4096 if path.name.endswith('.state.json') else MAX_DRAFT_FILE
    limits.update(dict.fromkeys(_recovery_migration_files(source / 'exit-recovery', recognised=True), MAX_DRAFT_FILE))
    for path in _preserved_migration_files(source / 'exit-recovery-preserved', recognised=True):
        limits[path] = 4096 if path.suffix == '.json' else MAX_DRAFT_FILE
    members = {}
    for path, limit in limits.items():
        try:
            missing = path in fixed and not unlinked(path).exists()
            members[path] = limit, None if missing else _migration_digest(path, limit)
        except (OSError, ValueError) as exc:
            if path == source / REGISTRY:
                raise ValueError('旧备份目的地身份记录无法核对，原件仍保留，尚未迁移') from exc
            raise
    return members


def migrate_data(destination, sources):
    """Copy a recognised previous install, without overwriting either install."""
    from .settings_store import validate_settings
    destination = unlinked(Path(destination))
    startup_log = retained_directory = destination_identity = None
    incomplete = destination.is_dir() and _incomplete_migration(destination)
    if destination.exists():
        # A failed first migration can create only this diagnostic file. It is
        # not an initialized user library and must not suppress the retry.
        if incomplete:
            suffix = '.migration-incomplete-'
        else:
            if not destination.is_dir() or sorted(path.name for path in destination.iterdir()) != ['startup-error.log']:
                return None
            startup_log = _migration_digest(unlinked(destination/'startup-error.log'), 1024*1024)
            suffix = '.startup-log-'
        attrs = destination.stat()
        destination_identity = attrs.st_dev, attrs.st_ino
        retained_directory = unlinked(destination.with_name(destination.name + suffix + uuid.uuid4().hex))
    for source in sources:
        source = unlinked(Path(source))
        if source.resolve() == destination.resolve():
            continue
        settings = unlinked(source/'settings.json')
        settings_copied = settings.exists()
        if settings_copied:
            settings_digest = _migration_digest(settings, 65536)
            try:
                with settings.open('rb') as stream:
                    raw = stream.read(65537)
                if len(raw) > 65536:
                    raise ValueError('旧设置超过限制')
                value = json.loads(raw.decode('utf-8-sig'))
                if not isinstance(value, dict) or not {'save_root', 'slot', 'mode', 'reveal'}.issubset(value):
                    raise ValueError('旧设置字段不完整')
                validate_settings(value, require_existing_root=False)
            except (ValueError, UnicodeError, RecursionError) as exc:
                raise ValueError('旧设置损坏或版本不兼容，原件仍保留，尚未迁移') from exc
            recognition = 'settings'
        else:
            recognition = _recognise_default_data(source)
            if recognition is None:
                continue
        from .backup_destination import CONTAINERS, REGISTRY, registry
        manifest = _migration_manifest(source)
        if manifest[settings][1] != (settings_digest if settings_copied else None):
            raise ValueError('旧设置在迁移期间已变化，原件仍保留，请重新迁移')
        destination_record = unlinked(source/REGISTRY)
        destination_digest = manifest[destination_record][1]
        if destination_digest is not None:
            try:
                registry(source/'settings.json')
            except (OSError, ValueError, UnicodeError, RecursionError) as exc:
                raise ValueError('旧备份目的地身份记录无法核对，原件仍保留，尚未迁移；'
                                 '请在旧版核对备份目录及身份记录后重试') from exc
        temporary = unlinked(destination.with_name(destination.name+'.migration-'+uuid.uuid4().hex))
        temporary.mkdir(parents=True)
        (temporary / MIGRATION_STATE).mkdir()
        _sync_migration_directory(temporary)
        def copy_file(previous, target):
            maximum, expected = manifest[previous]
            return _copy_migration_file(previous, target, maximum, expected=expected)

        if settings_copied:
            copy_file(settings, temporary/'settings.json')
            validate_settings(json.loads((temporary/'settings.json').read_text(encoding='utf-8-sig')),
                              require_existing_root=False)
        carried_preferences = []
        if destination_digest is not None:
            copy_file(destination_record, temporary/REGISTRY)
            registry(temporary/'settings.json')
            carried_preferences.append(REGISTRY)
        # Retain corrupt but bounded originals too; their readers report the error
        # without preventing unrelated save monitoring or backup work.
        for name in OPTIONAL_PREFERENCES:
            previous = source / name
            if manifest[previous][1] is not None:
                copy_file(previous, temporary/name)
                carried_preferences.append(name)
        for previous in sorted(path for path in manifest if path.parent == source/'knowledge-healthy'):
            target = temporary/'knowledge-healthy'/previous.name
            target.parent.mkdir(exist_ok=True)
            copy_file(previous, target)
        from .knowledge import KnowledgeWorkspace
        copied_knowledge = KnowledgeWorkspace(temporary/'knowledge.json',None).healthy_copies()
        from .session_exit import ExitDraftStore, DRAFT_ID, MAX_DRAFT_FILE
        drafts = ExitDraftStore(source/'exit-drafts')
        copied_drafts, uncarried_drafts = [], []
        paths = sorted(path for path in manifest if path.parent == drafts.directory)
        if paths:
            target_store = ExitDraftStore(temporary/'exit-drafts')
            state_paths = {}
            for path in paths:
                if path.name.endswith('.state.json') and DRAFT_ID.fullmatch(path.name[:-11]):
                    unlinked(path)
                    if path.stat().st_size > 4096 or not unlinked(path.with_name(path.name[:-11]+'.json')).is_file():
                        raise ValueError('旧草稿归档状态缺少原件或超过限制，原件仍保留，尚未迁移')
                    state_paths[path.name[:-11]] = path
            for path in paths:
                if path in state_paths.values():
                    continue
                unlinked(path)
                if not DRAFT_ID.fullmatch(path.stem) or path.stat().st_size > MAX_DRAFT_FILE:
                    raise ValueError('旧草稿文件名或大小不受支持，原件仍保留，尚未迁移')
                try:
                    drafts.load(path.stem)
                    drafts.lifecycle(path.stem)
                except ValueError as exc:
                    # Carry bounded incompatible originals out of the active draft list.
                    preserved = temporary/'exit-drafts-preserved'
                    preserved.mkdir(exist_ok=True)
                    copy_file(path, preserved/path.name)
                    if path.stem in state_paths:
                        copy_file(state_paths[path.stem], preserved/state_paths[path.stem].name)
                    uncarried_drafts.append({'file': path.name, 'error': str(exc),
                                             'preserved_copy': 'exit-drafts-preserved/'+path.name})
                    continue
                target_store.directory.mkdir(exist_ok=True)
                copy_file(path, target_store.directory/path.name)
                if path.stem in state_paths:
                    copy_file(state_paths[path.stem], target_store.directory/state_paths[path.stem].name)
                target_store.load(path.stem)  # Validate the actual copy before publication.
                target_store.lifecycle(path.stem)
                copied_drafts.append(path.name)
        from .session_exit import ExitRecoveryJournal
        recovery = ExitRecoveryJournal(source/'exit-recovery', drafts)
        target_recovery = ExitRecoveryJournal(temporary/'exit-recovery', ExitDraftStore(temporary/'exit-drafts'))
        copied_recovery, unavailable_recovery = [], []
        for path in sorted(path for path in manifest if path.parent == recovery.directory):
            identity = path.name[:-5] if path.name.endswith('.json') else path.name[:-13]+'.pending'
            error = None
            try:
                recovery.read_checkpoint(identity)
            except ValueError as exc:
                error = str(exc)
            target_recovery.directory.mkdir(exist_ok=True)
            size, digest = copy_file(path, target_recovery.directory/path.name)
            if error is not None:
                unavailable_recovery.append({'file': path.name, 'error': error,
                    'preserved_copy': 'exit-recovery/'+path.name, 'bytes': size, 'sha256': digest})
            else:
                target_recovery.read_checkpoint(identity)
                copied_recovery.append(path.name)
        copied_preserved, unavailable_preserved = [], []
        preserved_paths = sorted(path for path in manifest if path.parent == recovery.preserved_directory)
        for identity in sorted({path.stem for path in preserved_paths}):
            originals = [path for path in preserved_paths if path.stem == identity]
            try:
                recovery.read_preserved(identity)
            except (ValueError, FileNotFoundError) as exc:
                preserved = temporary/'exit-recovery-preserved-unavailable'
                preserved.mkdir(exist_ok=True)
                for path in originals:
                    size, digest = copy_file(path, preserved/path.name)
                    unavailable_preserved.append({'file': path.name, 'error': str(exc),
                        'preserved_copy': 'exit-recovery-preserved-unavailable/'+path.name,
                        'bytes': size, 'sha256': digest})
            else:
                target_recovery.preserved_directory.mkdir(exist_ok=True)
                for path in originals:
                    copy_file(path, target_recovery.preserved_directory/path.name)
                target_recovery.read_preserved(identity)
                copied_preserved.append(identity)
        backup_paths = sorted(path for path in manifest if path.relative_to(source).parts[0] in CONTAINERS)
        count,total = len(backup_paths),0
        for previous in backup_paths:
            target = temporary/previous.relative_to(source)
            target.parent.mkdir(parents=True,exist_ok=True)
            size,_ = copy_file(previous, target)
            total += size
        from .backups import BackupLibrary, BackupManager
        from .backup_workflows import automatic_recovery_plan
        pending_recovery = []
        for previous in backup_paths:
            relative = previous.relative_to(source)
            if (len(relative.parts)==3 and relative.parts[0]=='backups'
                    and re.fullmatch(r'[0-9a-f]{24}',relative.parts[1])
                    and relative.name=='automatic-retention-pending.json'):
                library = BackupLibrary(relative.parts[1])
                for parent in (source,temporary):
                    automatic_recovery_plan(BackupManager(parent/'backups'),library)
                pending_recovery.append(relative.as_posix())
        if recognition == 'verified-data' and _recognise_default_data(temporary) != 'verified-data':
            raise ValueError('迁移后的资料无法再次核对，旧原件仍保留，尚未迁移')
        if startup_log is not None:
            _copy_migration_file(destination/'startup-error.log', temporary/'startup-error.log', 1024*1024, expected=startup_log)
        report = {'source':str(source), 'copied_files':count, 'copied_bytes':total,
                  'copied_preferences':carried_preferences, 'original_preserved':True,
                  'copied_knowledge_generations':copied_knowledge,
                  'copied_backup_containers':sorted({path.relative_to(source).parts[0] for path in backup_paths}),
                  'verified_pending_retention':pending_recovery,
                  'copied_exit_drafts': copied_drafts, 'unavailable_exit_drafts': uncarried_drafts,
                  'settings_copied': settings_copied, 'source_recognition': recognition,
                  'copied_exit_recovery': copied_recovery, 'unavailable_exit_recovery': unavailable_recovery,
                  'copied_preserved_recovery': copied_preserved,
                  'unavailable_preserved_recovery': unavailable_preserved,
                  **({'preserved_startup_log_directory': str(retained_directory)} if startup_log is not None else {}),
                  **({'preserved_incomplete_directory': str(retained_directory)} if incomplete else {}),
                  'draft_notice': ('有草稿或恢复原件无法核对，未计为可载入的迁移；原始字节已保留，'
                                   '请按迁移记录中的位置核对并明确处理；未计算或应用。'
                                   if uncarried_drafts or unavailable_recovery or unavailable_preserved
                                   else '已保存原始草稿仅复制，需用户明确载入；未计算或应用。')}
        durable_write_json(temporary/'migration.json', report, ensure_ascii=False)
        if _migration_manifest(source) != manifest:
            raise ValueError('旧资料在迁移期间已变化，原件仍保留，请重新迁移')
        _complete_migration(temporary)
        unlinked(destination)
        if retained_directory is None:
            if destination.exists():
                raise ValueError('目的资料目录已建立，原有资料仍保留，尚未迁移')
            temporary.replace(destination)
        else:
            def check_previous(directory):
                attrs = unlinked(directory).stat()
                if (attrs.st_dev, attrs.st_ino) != destination_identity:
                    raise ValueError('目的资料目录在迁移期间已变化，原件仍保留')
                if incomplete:
                    if not _incomplete_migration(directory):
                        raise ValueError('目的资料目录的迁移状态已变化，请重试')
                elif (sorted(path.name for path in directory.iterdir()) != ['startup-error.log']
                      or _migration_digest(unlinked(directory/'startup-error.log'), 1024*1024) != startup_log):
                    raise ValueError('启动错误记录目录在迁移期间已变化，尚未迁移')

            check_previous(destination)
            if retained_directory.exists():
                raise ValueError('原件保留目录已存在，请重试')
            destination.rename(retained_directory)
            try:
                _sync_migration_directory(destination.parent)
                check_previous(retained_directory)
                temporary.replace(destination)
            except Exception:
                if not destination.exists():
                    retained_directory.rename(destination)
                    _sync_migration_directory(destination.parent)
                raise
        _sync_migration_directory(destination.parent)
        return report
    if incomplete:
        raise ValueError('目的资料目录缺少有效的迁移完成标记；请重新连接旧资料目录后重试，所有原件仍保留')
    return None
