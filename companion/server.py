"""Loopback-only dashboard with explicitly confirmed, guarded save restoration."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import hashlib
import json
import logging
from pathlib import Path
import secrets
import threading
import time
from urllib.parse import parse_qs, urlsplit
from .backups import MAX_TOTAL
from .service import SettingsConflict
from .scouting import ScoutingConflict

WEB = Path(__file__).resolve().parents[1] / "web"
STATIC_MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".ico": "image/x-icon",
    ".json": "application/json; charset=utf-8",
    ".wasm": "application/wasm",
}


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, session, port=0):
        self.session = session
        self.token = secrets.token_urlsafe(32)
        self.preview_lock = threading.Lock()
        self.previews = {}
        super().__init__(("127.0.0.1", port), Handler)
        self.origin = f"http://127.0.0.1:{self.server_port}"
        session.panel.bind(self.origin)

    def service_actions(self):
        with self.preview_lock:
            for handle, (expires, *_) in list(self.previews.items()):
                if expires <= time.monotonic():
                    del self.previews[handle]

    def stage_preview(self, scope, context, expected, raw):
        handle = secrets.token_urlsafe(24)
        with self.preview_lock:
            while self.previews and (len(self.previews) >= 16 or
                    sum(len(entry[-1]) for entry in self.previews.values()) + len(raw) > 2 * MAX_TOTAL):
                del self.previews[next(iter(self.previews))]
            self.previews[handle] = (time.monotonic() + 300, scope, context, expected, raw)
        return handle

    def take_preview(self, handle, scope, context, expected):
        with self.preview_lock:
            entry = self.previews.get(handle) if isinstance(handle, str) else None
            if not entry or entry[0] <= time.monotonic() or entry[1:4] != (scope, context, expected):
                raise ValueError('迁移预览已失效或目标已变化，请重新预览原包。')
            return self.previews.pop(handle)[-1]


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        logging.debug(format, *args)

    def send_data(self, payload, status=200, mime="application/json; charset=utf-8", filename=None, etag=None):
        raw = payload if isinstance(payload, bytes) else json.dumps(payload, ensure_ascii=True).encode("utf-8")
        if etag:
            matches = (tag.strip().removeprefix('W/') for tag in self.headers.get('If-None-Match', '').split(','))
            if any(tag in (etag, '*') for tag in matches):
                status = 304
        self.send_response(status)
        self.send_header("Content-Type", mime)
        if etag:
            self.send_header("ETag", etag)
        self.send_header("Content-Length", str(len(raw)))
        if filename:
            self.send_header('Content-Disposition', f'attachment; filename="{filename}"')
        self.send_header("Cache-Control", "private, max-age=3600, immutable" if etag else "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
        self.end_headers()
        try:
            if status != 304:
                self.wfile.write(raw)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def send_asset(self, raw, suffix):
        etag = '"' + hashlib.sha256(raw).hexdigest() + '"'
        self.send_data(raw, mime=STATIC_MIME_TYPES[suffix], etag=etag)

    def valid_host(self):
        return self.headers.get("Host") in (f"127.0.0.1:{self.server.server_port}", f"localhost:{self.server.server_port}")

    def do_GET(self):
        if not self.valid_host():
            self.send_data({"error": "Invalid host"}, 403)
            return
        url = urlsplit(self.path)
        if url.path == "/api/status":
            self.send_data({**self.server.session.snapshot(), "token": self.server.token})
        elif url.path == '/api/migration':
            try:
                self.send_data(self.server.session.migration_status())
            except (OSError, ValueError) as exc:
                self.send_data({'error': str(exc)}, 400)
        elif url.path in ('/api/workspace', '/api/workspace/plan', '/api/workspace/export',
                          '/api/decisions', '/api/help', '/api/help/export', '/api/play-settings'):
            try:
                session = self.server.session
                if url.path == '/api/workspace':
                    result = session.workspace_status()
                elif url.path == '/api/workspace/plan':
                    result = session.knowledge.reopen(parse_qs(url.query).get('id', [''])[0])
                elif url.path == '/api/workspace/export':
                    self.send_data(session.knowledge.export(), filename='denghuo-knowledge.json')
                    return
                elif url.path == '/api/decisions':
                    result = session.decisions()
                elif url.path == '/api/help':
                    result = session.help_status()
                elif url.path == '/api/help/export':
                    raw = session.help_status()['diagnostic_text'].encode('utf-8')
                    self.send_data(raw, filename='denghuo-diagnostic.json')
                    return
                else:
                    result = session.play_settings()
                self.send_data(result)
            except (OSError, ValueError, KeyError, OverflowError) as exc:
                self.send_data({'error': str(exc) if isinstance(exc, ValueError) else '本地资料暂时不可读，请打开帮助与排查'}, 400)
        elif url.path == "/api/library":
            args = parse_qs(url.query)
            try:
                offset = int(args.get("offset", ["0"])[0])
                if not 0 <= offset <= 100000:
                    raise ValueError()
                self.send_data(self.server.session.catalog.search(args.get("q", [""])[0][:200], args.get("category", ["全部"])[0], offset=offset))
            except ValueError:
                self.send_data({"error": "页码不正确"}, 400)
        elif url.path in ('/api/reference', '/api/reference-images'):
            from .reference import entry, images
            try:
                result = images() if url.path.endswith('-images') else entry(
                    self.server.session.catalog, parse_qs(url.query).get('id', [''])[0][:300])
                self.send_data(result)
            except KeyError:
                self.send_data({'error': '没有找到这项图鉴资料'}, 404)
            except (OSError, ValueError):
                self.send_data({'error': '图鉴资料暂时不可用，请重试'}, 503)
        elif url.path.startswith('/reference-images/'):
            from .reference import image_path
            try:
                self.send_asset(image_path(url.path).read_bytes(), '.png')
            except (OSError, ValueError, KeyError):
                self.send_data({'error': '图像不存在'}, 404)
        elif url.path.startswith('/map-atlas/'):
            from .map_art import atlas_bytes
            try:
                self.send_asset(atlas_bytes(url.path[len('/map-atlas/'):]), '.png')
            except (OSError, ValueError, KeyError):
                self.send_data({'error': '图像不存在'}, 404)
        elif url.path == '/api/forecast':
            from .forecast import information
            try:
                self.send_data(information(self.server.session.catalog))
            except (OSError, ValueError):
                self.send_data({'error': '本地预测资料缺失，请完整解压助手。'}, 503)
        elif url.path == '/forecast.wasm':
            try:
                self.send_asset((WEB/'forecast.wasm').read_bytes(), '.wasm')
            except OSError:
                self.send_data({'error': '本地预测模块缺失'}, 404)
        elif url.path == "/api/values":
            args = parse_qs(url.query)
            try:
                self.send_data(self.server.session.values.detail(args.get("id", [""])[0][:300],
                    {key: value[0] for key, value in args.items() if key != "id"}))
            except KeyError:
                self.send_data({"error": "暂未收录此条目的数值"}, 404)
            except ValueError as exc:
                self.send_data({'error': str(exc)[:500] or '请核对当前条目的参数'}, 400)
            except OverflowError:
                self.send_data({'error': '数值过大，请核对当前条目的参数'}, 400)
            except OSError:
                self.send_data({"error": "数值资料缺失，请完整解压后启动"}, 503)
        elif url.path == '/api/compare':
            from .values_decisions import compare_equipment
            try:
                self.send_data(compare_equipment(self.server.session.values,
                    {k: v[0] for k, v in parse_qs(url.query).items()}))
            except ValueError as exc:
                self.send_data({'error': str(exc)[:500] or '请核对装备类型和显示的参数范围'}, 400)
            except (KeyError, OverflowError):
                self.send_data({'error': '装备或参数无法计算，请重新选择同类条目并核对显示的范围'}, 400)
        elif url.path in ("/api/rules", "/api/rule"):
            args = parse_qs(url.query)
            try:
                rules = self.server.session.rules
                if url.path == "/api/rule":
                    level = int(args.get("level", ["0"])[0])
                    if not 0 <= level <= 100:
                        raise ValueError()
                    result = rules.detail(args.get("id", [""])[0][:300], level)
                else:
                    offset = int(args.get("offset", ["0"])[0])
                    if not 0 <= offset <= 100000:
                        raise ValueError()
                    result = rules.search(args.get("q", [""])[0][:200], args.get("group", ["全部"])[0], offset)
                self.send_data(result)
            except KeyError:
                self.send_data({"error": "没有对应的数值规则"}, 404)
            except ValueError:
                self.send_data({"error": "查询参数或数值资料不正确"}, 400)
            except OSError:
                self.send_data({"error": "数值资料缺失，请完整解压交付包后启动"}, 503)
        elif url.path == '/api/global-history':
            args = parse_qs(url.query)
            try:
                self.send_data(self.server.session.global_history_status(args.get('library', [None])[0],
                    args.get('context', [None])[0], args.get('archive', [None])[0]))
            except (OSError, ValueError) as exc:
                self.send_data({'error': str(exc)}, 400)
        elif url.path == '/api/backup-destination':
            try:
                self.send_data(self.server.session.backup_destination_status())
            except (OSError, ValueError) as exc:
                self.send_data({'error': str(exc)}, 400)
        elif url.path == '/api/backup-libraries':
            args = parse_qs(url.query)
            try:
                self.send_data(self.server.session.backup_library_status(
                    args.get('id', [None])[0], args.get('context', [''])[0]))
            except (OSError, ValueError) as exc:
                self.send_data({'error': str(exc)}, 400)
        elif url.path == '/api/backups/storage':
            try:
                context = parse_qs(url.query).get('context', [''])[0]
                self.send_data(self.server.session.backup_workflow('storage', context=context))
            except (OSError, ValueError) as exc:
                self.send_data({'error': str(exc)}, 400)
        elif url.path == "/api/backups":
            try:
                context = parse_qs(url.query).get('context', [None])[0]
                self.send_data(self.server.session.backup_status(context))
            except (OSError, ValueError) as exc:
                self.send_data({'error': str(exc)}, 400)
        elif url.path in ('/api/backups/preview', '/api/backups/undo-preview', '/api/backups/export'):
            args = parse_qs(url.query)
            try:
                payload = {'slot': int(args.get('slot', ['0'])[0]), 'id': args.get('id', [''])[0][:100],
                           'context': args.get('context', [''])[0]}
                action = url.path.rsplit('/', 1)[-1]
                result = self.server.session.backup_transfer(action, payload)
                if action == 'export':
                    self.send_data(result[0], mime='application/zip', filename=result[1])
                else:
                    self.send_data(result)
            except (OSError, ValueError) as exc:
                self.send_data({'error': str(exc)}, 400)
        elif url.path in {
            "/", "/index.html", "/style.css", "/icon.svg", "/main.js", "/app.js",
            "/core/dom.js", "/core/api.js", "/core/store.js",
            "/references.js", "/backups.js", "/rules.js", "/compare.js", "/workspace.js",
            "/help.js", "/updates.js", "/play.js", "/backup-workflows.js", "/backup-libraries.js",
            "/backup-destination.js", "/global-history.js", "/migration.js", "/alchemy.js",
            "/character.js", "/scouting.js", "/floor-guide.js", "/forecast.js", "/forecast-worker.js",
        }:
            path = WEB / ("index.html" if url.path == "/" else url.path[1:])
            try:
                self.send_data(path.read_bytes(), mime=STATIC_MIME_TYPES[path.suffix])
            except OSError:
                self.send_data({"error": "页面文件缺失"}, 404)
        else:
            self.send_data({"error": "Not found"}, 404)

    def do_POST(self):
        if not self.valid_host() or self.headers.get("X-Companion-Token") != self.server.token:
            self.send_data({"error": "请刷新助手页面后重试"}, 403)
            return
        origin = self.headers.get("Origin")
        if origin and origin != self.server.origin:
            self.send_data({"error": "请求来源不正确"}, 403)
            return
        url = urlsplit(self.path)
        upload_paths = ('/api/migration/preview', '/api/migration/import', '/api/backups/batch-preview', '/api/backups/batch-import')
        if url.path in upload_paths and not (url.path.endswith('import') and self.headers.get_content_type() == 'application/json'):
            if self.headers.get_content_type() != 'application/zip':
                self.send_data({'error': '请选择灯火导出的迁移 ZIP'}, 415)
                return
            try:
                size = int(self.headers.get('Content-Length', '0'))
                if not 1 < size <= MAX_TOTAL:
                    raise ValueError('迁移包大小需要小于64 MiB')
                self.connection.settimeout(15)
                raw = self.rfile.read(size)
                if len(raw) != size:
                    raise ValueError('上传未完成，尚未导入')
                migration = url.path.startswith('/api/migration/')
                scope, action = url.path.rsplit('/', 1)
                context = self.headers.get('X-Companion-Backup-Context')
                prefix = 'X-Companion-Migration-' if migration else 'X-Companion-Transfer-'
                selection = self.headers.get(prefix + 'Selection', '[]')
                if len(selection) > (60000 if migration else 8192):
                    raise ValueError('选择清单过大')
                payload = {'expected': self.headers.get(prefix + 'Digest'), 'selected': json.loads(selection),
                           'confirmed': self.headers.get(prefix + 'Confirmed') == 'true'}
                if migration:
                    global_choices = self.headers.get(prefix + 'Global-Choices', '{}')
                    if len(global_choices) > 1000:
                        raise ValueError('全局进度冲突选择过大')
                    payload.update(global_choices=json.loads(global_choices),
                                   global_confirmed=self.headers.get(prefix + 'Global-Confirmed') == 'true')
                    result = self.server.session.migration_action(action, payload, raw)
                else:
                    result = self.server.session.backup_workflow(action, payload, raw=raw, context=context)
                if action.endswith('preview') and parse_qs(url.query).get('stage') == ['1']:
                    result['preview_handle'] = self.server.stage_preview(scope, context, result['expected'], raw)
                self.send_data({'ok': True, **result})
            except (ValueError, OSError, RecursionError) as exc:
                self.send_data({'error': str(exc) if isinstance(exc, (ValueError, OSError)) else '迁移请求不正确'}, 400)
            return
        if urlsplit(self.path).path == '/api/workspace/import':
            if self.headers.get_content_type() != 'application/json':
                self.send_data({'error': '请选择灯火收藏与方案 JSON'}, 415)
                return
            from .knowledge import MAX_BYTES
            try:
                size = int(self.headers.get('Content-Length', '0'))
                if not 0 < size <= MAX_BYTES:
                    raise ValueError('资料文件大小需要小于1 MiB')
                self.connection.settimeout(10)
                raw = self.rfile.read(size)
                if len(raw) != size:
                    raise ValueError('上传未完成，尚未导入')
                result = self.server.session.knowledge.import_records(raw)
                self.send_data({'ok': True, **result})
            except (ValueError, OSError) as exc:
                self.send_data({'error': str(exc)}, 400)
            return
        if urlsplit(self.path).path == '/api/backups/import':
            if self.headers.get_content_type() != 'application/zip':
                self.send_data({'error': '请选择灯火导出的 ZIP 备份'}, 415)
                return
            try:
                size = int(self.headers.get('Content-Length', '0'))
                if not 1 < size <= MAX_TOTAL:
                    raise ValueError('备份大小需要小于64 MiB')
                self.connection.settimeout(15)
                raw = self.rfile.read(size)
                if len(raw) != size:
                    raise ValueError('上传未完成，尚未导入')
                self.server.session.backup_transfer('import', raw, context=self.headers.get('X-Companion-Backup-Context'))
                self.send_data({'ok': True})
            except (ValueError, OSError) as exc:
                self.send_data({'error': str(exc)}, 400)
            return
        if self.headers.get_content_type() != "application/json":
            self.send_data({"error": "需要 JSON 请求"}, 415)
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            path = urlsplit(self.path).path
            if path == '/api/session-exit':
                from .session_exit import MAX_DRAFT
                maximum = MAX_DRAFT + 8192
            elif path in (*upload_paths, '/api/migration/export', '/api/migration/export-preview', '/api/backups/workflow'):
                maximum = 1024 * 1024
            elif path == '/api/workspace':
                from .knowledge import MAX_BYTES
                maximum = MAX_BYTES
            else:
                maximum = 16384
            if not 0 < size <= maximum:
                raise ValueError("请求大小不正确")
            self.connection.settimeout(5)
            raw = self.rfile.read(size)
            if len(raw) != size:
                raise ValueError('请求未完成，请重试')
            payload = json.loads(raw)
            if not isinstance(payload, dict):
                raise ValueError('请求格式需要是一个对象')
            path = urlsplit(self.path).path
            if path in upload_paths:
                scope, action = path.rsplit('/', 1)
                context = payload.pop('context', None)
                archive = self.server.take_preview(payload.pop('preview_handle', None), scope, context, payload.get('expected'))
                if scope == '/api/migration':
                    result = self.server.session.migration_action(action, payload, archive)
                else:
                    result = self.server.session.backup_workflow(action, payload, raw=archive, context=context)
                self.send_data({'ok': True, **result})
                return
            if path == '/api/select-directory':
                self.send_data({'ok':True,**self.server.session.choose_directory(payload)})
                return
            if path == '/api/update':
                self.send_data({'ok': True, 'update': self.server.session.update_action(payload)})
                return
            if path == '/api/session-exit':
                if payload.get('action') == 'draft-original-download':
                    value, original = self.server.session.exit_recovery.original(
                        payload.get('id'), payload.get('expected_revision'))
                    self.send_data(original, mime='application/octet-stream', filename=value['source_name'])
                else:
                    self.send_data({'ok': True, **self.server.session.exit_action(payload)})
                return
            if path == '/api/backup-libraries':
                result = self.server.session.backup_library_action(payload)
                if payload['action'] == 'batch-export':
                    self.send_data(result[0], mime='application/zip', filename=result[1])
                else:
                    self.send_data({'ok': True, **result})
                return
            if path == '/api/global-history':
                result = self.server.session.global_history_action(payload)
                if payload['action'] in ('export', 'portable-export', 'archive-export', 'damaged-export'):
                    self.send_data(result[0], mime='application/zip', filename=result[1])
                else:
                    self.send_data({'ok': True, **result})
                return
            if path == '/api/backup-destination':
                self.send_data({'ok': True, **self.server.session.backup_destination_action(payload)})
                return
            if path == '/api/backups/workflow':
                action = payload.get('action')
                result = self.server.session.backup_workflow(action, payload)
                if action in ('batch-export', 'preserved-export'):
                    self.send_data(result[0], mime='application/zip', filename=result[1])
                else:
                    self.send_data({'ok': True, **result})
                return
            if path in ('/api/migration/export-preview', '/api/migration/export',
                        '/api/migration/global-recovery-preview', '/api/migration/global-recovery'):
                result = self.server.session.migration_action(path.rsplit('/', 1)[-1], payload)
                if path.endswith('/export'):
                    self.send_data(result[0], mime='application/zip', filename=result[1])
                else:
                    self.send_data({'ok': True, **result})
                return
            if path in ('/api/workspace', '/api/support', '/api/play-settings', '/api/play-settings/reload'):
                session = self.server.session
                if path == '/api/play-settings/reload':
                    from .workspace_service import reload_play
                    result = reload_play(session, payload)
                else:
                    result = (session.workspace_action(payload) if path == '/api/workspace' else
                              session.support_action(payload) if path == '/api/support' else session.update_play_settings(payload))
                self.send_data({'ok': True, **result})
                return
            if path == '/api/panel':
                if payload.get('action') == 'heartbeat':
                    command = self.server.session.panel.heartbeat(payload.get('client'),payload.get('ack'))
                    self.send_data({'command':command})
                elif payload.get('action') == 'open':
                    self.server.session.panel.request(payload.get('page','overview'), plan_id=payload.get('plan_id'))
                    self.send_data({'ok':True})
                elif payload.get('action') == 'show':
                    if self.server.session.manager_available:
                        self.server.session.manager_commands.put(('show', None))
                    else:
                        self.server.session.panel.request()
                    self.send_data({'ok':True})
                else:
                    raise ValueError('不支持的面板操作')
                return
            if path == '/api/forecast':
                from .forecast import read_seed
                self.send_data(read_seed(self.server.session, payload))
                return
            if path == '/api/scouting':
                from .scouting import inspect_saved
                result = inspect_saved(self.server.session, payload)
                if parse_qs(url.query).get('textures') == ['url']:
                    art = result.get('map', {}).get('art', {})
                    for key in ('atlas', 'water', 'items'):
                        if art.get(key+'_url'):
                            art.pop(key, None)
                self.send_data(result)
                return
            if path == '/api/inventory/reveal':
                from .inventory_inspection import inspect_item
                self.send_data(inspect_item(self.server.session, payload))
                return
            if path == '/api/settings/reload':
                if (not isinstance(payload, dict) or set(payload) != {'expected_revision'}
                        or not isinstance(payload['expected_revision'], str) or not payload['expected_revision']):
                    raise ValueError('请先读取当前连接设置，再重新载入。')
                self.send_data(self.server.session.reload_settings(expected_revision=payload['expected_revision']))
                return
            if path == "/api/settings":
                patch = dict(payload)
                revision = patch.pop('expected_revision', None)
                if not isinstance(revision, str) or not revision:
                    raise ValueError('连接设置尚未核对，请刷新面板后重试。草稿仍保留。')
                receipt = self.server.session.update_settings(patch, expected_revision=revision, return_receipt=True)
                self.send_data(receipt)
                return
            elif path == "/api/manual":
                self.server.session.update_manual(payload)
            elif path == "/api/shutdown":
                self.send_data({"ok": True, "exit": self.server.session.request_exit(payload.get("surface_id", "web"))})
                return
            elif path == "/api/refresh":
                self.server.session.refresh()
            elif path == "/api/backups":
                self.send_data(self.server.session.backup_action(payload) or {"ok": True})
                return
            else:
                self.send_data({"error": "Not found"}, 404)
                return
            self.send_data({"ok": True})
        except SettingsConflict as exc:
            # Preserve the original play-settings HTTP contract for older panels.
            self.send_data({'error': str(exc), 'code': 'settings_conflict'},
                           400 if path.startswith('/api/play-settings') else 409)
        except ScoutingConflict as exc:
            self.send_data({'error': str(exc), 'code': 'scouting_conflict'}, 409)
        except (ValueError, OSError, KeyError, RecursionError, OverflowError) as exc:
            self.send_data({"error": str(exc) if isinstance(exc, (ValueError, OSError)) else '请求参数或资料不正确'}, 400)
