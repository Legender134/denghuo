"""Offline release contracts, including faults on both sides of publication."""
from contextlib import redirect_stderr, redirect_stdout
import hashlib
import inspect
from io import BytesIO, StringIO
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from companion import __version__
from tools import build_catalog, build_reference_images, build_release, manifest, package_desktop
from tools import run_js_verifiers, verify_release, verify_rules

ROOT = manifest.ROOT


class ManifestTests(unittest.TestCase):
    def test_desktop_copies_the_reviewed_docs_and_entire_web_tree(self):
        self.assertIs(build_release.FILES, manifest.FILES)
        self.assertEqual(len(manifest.FILES), len(set(manifest.FILES)))
        images = {f'docs/images/{name}.png' for name in ('overview','companion','library','planning','alchemy','history')}
        self.assertEqual(set(manifest.PLAYER_DOCS), images | {'docs/guide.md', 'docs/media.md', 'docs/updates.md'})
        # A previous image generation can still serve readers holding its manifest.
        # All other static files, and every image in the shipped generation, are required.
        web = {p.relative_to(ROOT).as_posix() for p in (ROOT / 'web').rglob('*') if p.is_file()
               and ROOT / 'web/reference-images' not in p.parents}
        artwork = json.loads((ROOT / 'data/reference_images.json').read_bytes())
        web.update('web' + row['url'] for row in artwork['entries'].values())
        self.assertEqual(web, set(manifest.WEB_ASSETS))
        self.assertTrue({'web/core/api.js', 'web/core/dom.js', 'web/core/store.js'} <= web)
        self.assertTrue(set(manifest.DESKTOP_DOCS) | web <= set(manifest.FILES))
        self.assertTrue({'tools/manifest.py', 'tools/run_js_verifiers.py', 'tests/test_build_manifest.py'}
                        <= set(manifest.FILES))

    def test_manifest_only_export_builds_and_copies_all_desktop_assets(self):
        self.assertFalse(any(name.startswith('tools/promo/') for name in manifest.FILES))
        self.assertTrue({'docs/images/film-poster.jpg', 'docs/images/scouting.png'}.isdisjoint(manifest.FILES))
        with tempfile.TemporaryDirectory() as directory:
            export, app = Path(directory) / 'export', Path(directory) / 'desktop'
            for name in manifest.FILES:
                (export / name).parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(ROOT / name, export / name)
            archive, _ = build_release.build_release(export)
            with ZipFile(archive) as package:
                verify_release.verify_document_images(package, archive.stem + '/', manifest.FILES)
            package_desktop.copy_player_assets(app, export)
            for name in (*manifest.DESKTOP_DOCS, *manifest.WEB_ASSETS):
                target = app / '_internal' / name if name.startswith('web/') else app / name
                self.assertEqual(target.read_bytes(), (ROOT / name).read_bytes(), name)

    def test_local_promo_references_only_exempt_the_two_known_doc_assets(self):
        for document, link in [('README.md', 'docs/images/scouting.png'), ('docs/media.md', 'images/film-poster.jpg')]:
            with ZipFile(BytesIO(), 'w') as package:
                package.writestr(document, f'![local]({link})')
                self.assertEqual(verify_release.verify_document_images(package, '', {document}),
                                 [(document, 'docs/images/' + Path(link).name)])
        for document, link in [('docs/guide.md', 'images/film-poster.jpg'), ('README.md', 'docs/images/overview.png')]:
            with ZipFile(BytesIO(), 'w') as package:
                package.writestr(document, f'![required]({link})')
                with self.assertRaisesRegex(ValueError, 'Missing relative image'):
                    verify_release.verify_document_images(package, '', {document})

    def test_installer_default_matches_the_only_app_version(self):
        script = (ROOT / 'tools/installer.iss').read_text(encoding='utf-8')
        default = re.search(r'^\s*#define MyAppVersion "([^"]+)"', script, re.M)
        self.assertEqual(default[1], manifest.__version__)
        self.assertEqual(manifest.__version__, __version__)
        self.assertIn('#ifndef MyAppVersion', script)
        self.assertIn('AppVersion={#MyAppVersion}', script)

    def test_verifier_inventory_and_drift_before_execution(self):
        expected = set(manifest.JS_VERIFIERS)
        self.assertEqual(run_js_verifiers.discover(), expected)
        self.assertEqual(len(expected), len(manifest.JS_VERIFIERS))
        self.assertTrue(expected <= set(manifest.FILES))
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'tests').mkdir()
            (root / 'tests/verify_new.js').touch()
            with patch.object(subprocess, 'run') as node, redirect_stderr(StringIO()) as errors:
                self.assertNotEqual(run_js_verifiers.run(root), 0)
                node.assert_not_called()
                self.assertIn('tests/verify_new.js', errors.getvalue())
                self.assertIn('tools/verify_frontend.js', errors.getvalue())

    def test_verifier_failure_is_reported_after_running_the_suite_in_order(self):
        results = [subprocess.CompletedProcess([], int(i == 1)) for i in range(len(manifest.JS_VERIFIERS))]
        with patch.object(subprocess, 'run', side_effect=results) as node:
            with redirect_stderr(StringIO()) as errors, redirect_stdout(StringIO()):
                self.assertNotEqual(run_js_verifiers.run(), 0)
        self.assertEqual([call.args[0][1] for call in node.call_args_list], list(manifest.JS_VERIFIERS))
        self.assertIn(manifest.JS_VERIFIERS[1], errors.getvalue())

    def test_embedded_python_and_wheels_require_trusted_hashes_even_on_cache_hits(self):
        raw = b'controlled distribution bytes'
        digest = hashlib.sha256(raw).hexdigest()
        with tempfile.TemporaryDirectory() as directory:
            for name in ('python-embed-amd64.zip', 'library-py3-none-any.whl'):
                path = Path(directory) / name
                with patch.object(package_desktop, 'urlopen', return_value=BytesIO(raw)) as network:
                    for invalid in (None, 'not a digest'):
                        with self.assertRaisesRegex(ValueError, 'SHA-256'):
                            package_desktop.download('unused', path, invalid)
                    network.assert_not_called()
                    with self.assertRaisesRegex(ValueError, 'mismatch'):
                        package_desktop.download('unused', path, '0' * 64)
                    self.assertFalse(path.exists())
                with patch.object(package_desktop, 'urlopen', return_value=BytesIO(raw)):
                    self.assertEqual(package_desktop.download('unused', path, digest).read_bytes(), raw)
                with patch.object(package_desktop, 'urlopen') as network:
                    package_desktop.download('unused', path, digest.upper())
                    path.write_bytes(b'corrupted cache')
                    with self.assertRaisesRegex(ValueError, 'mismatch'):
                        package_desktop.download('unused', path, digest)
                    network.assert_not_called()

    def test_rule_counts_and_image_links_use_the_delivered_archive(self):
        self.assertNotIn('2069', inspect.getsource(verify_release))
        coverage = {'class_count': 2, 'uncovered_literals': 0}
        index = {'classes': {'one': {}, 'two': {}}, 'coverage': coverage}
        verify_release.verify_rule_count({'total': 2, 'coverage': coverage}, index)
        for count, response_coverage in ((3, coverage), (2, dict(coverage, class_count=1))):
            with self.assertRaises(ValueError):
                verify_release.verify_rule_count({'total': count, 'coverage': response_coverage}, index)
        index['classes'].pop('one')
        with self.assertRaises(ValueError):
            verify_release.verify_rule_count({'total': 2, 'coverage': coverage}, index)

        document = 'tools/nested/note.md'
        for link in ('![alt](../../docs/img%20one.png "Caption")', '[picture](<../../docs/img one.png>)',
                     '<img src="../../docs/img%20one.png?v=1#s">', '![alt][photo]\n[photo]: <../../docs/img one.png>',
                     '<a href="../../docs/img%20one.png">poster</a>',
                     '<picture><source srcset="../../docs/img%20one.png 2x"></picture>'):
            with self.subTest(link=link), ZipFile(BytesIO(), 'w') as archive:
                archive.writestr('pkg/' + document, link + '\n![external](https://example.org/file.jpg)')
                with self.assertRaisesRegex(ValueError, 'Missing relative image'):
                    verify_release.verify_document_images(archive, 'pkg/', {document})
                archive.writestr('pkg/docs/img one.png', b'image')
                verify_release.verify_document_images(archive, 'pkg/', {document, 'docs/img one.png'})


class GenerationTests(unittest.TestCase):
    @staticmethod
    def documents():
        revision = {'version': build_catalog.VERSION, 'commit': build_catalog.COMMIT}
        catalog = {**revision, 'version_code': build_catalog.VERSION_CODE, 'entries': [{'id': 'rat'}], 'enemy_ids': ['rat']}
        rules = {**revision, 'classes': {'Rat': {}}, 'entry_coverage': {'total': 1},
                 'coverage': {'files': [{'path': 'Rat.java', 'sha256': 'abc'}], 'class_count': 1,
                              'file_count': 1, 'uncovered_literals': 0}}
        monsters = {**revision, 'monsters': {'rat': {}}, 'verified_source_files': {'Rat.java': 'abc'}}
        engine = json.loads((ROOT / 'third_party/seed_seeker/source.json').read_bytes())['commit']
        forecast = {'game_version': revision['version'], 'game_commit': revision['commit'], 'engine_commit': engine,
                    'items': [{'id': 'rat', 'key': 'rat'}]}
        return catalog, rules, monsters, forecast

    def test_staged_catalog_faults_preserve_every_previous_file_and_clean_up(self):
        with tempfile.TemporaryDirectory() as directory:
            data = Path(directory) / 'data'
            data.mkdir()
            for name in (*build_catalog.OUTPUTS, 'lamp.ico'):
                (data / name).write_bytes(b'previous ' + name.encode())
            before = {p.name: p.read_bytes() for p in data.iterdir()}
            write = Path.write_bytes

            def interrupt(path, raw):
                if path.name == 'monster_reference.json':
                    raise KeyboardInterrupt()
                return write(path, raw)

            documents = self.documents()
            with patch.object(build_catalog, 'catalog_documents', return_value=documents):
                with patch.object(Path, 'write_bytes', interrupt), self.assertRaises(KeyboardInterrupt):
                    build_catalog.build_catalog(data)
                documents[2]['commit'] = 'wrong'
                with self.assertRaisesRegex(ValueError, 'revision'):
                    build_catalog.build_catalog(data)
            self.assertEqual({p.name: p.read_bytes() for p in data.iterdir()}, before)
            self.assertEqual(list(Path(directory).iterdir()), [data])
            with patch.object(build_catalog, 'catalog_documents', return_value=self.documents()):
                build_catalog.build_catalog(data)
            for name, expected in zip(build_catalog.OUTPUTS, self.documents()):
                raw = (data / name).read_bytes()
                self.assertEqual(json.loads(raw), expected)
                self.assertTrue(raw.endswith(b'\n'), name)
            self.assertEqual((data / 'lamp.ico').read_bytes(), before['lamp.ico'])

    def test_abrupt_process_exit_at_publication_cannot_split_a_catalog_generation(self):
        child = """
import os, sys
from pathlib import Path
from tools import publish_generation as publisher
base = Path(sys.argv[1])
if os.name == 'nt':
    commit = publisher._windows_replace
    def interrupt(moves):
        def first_move():
            yield moves[0]
            os._exit(73)
        commit(first_move())
    publisher._windows_replace = interrupt
else:
    exchange = publisher._exchange
    def interrupt(left, right):
        exchange(left, right)
        os._exit(73)
    publisher._exchange = interrupt
publisher.publish_generation(base/'staged', base/'data')
"""
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            for folder, content in (('staged', b'new'), ('data', b'old')):
                (base / folder).mkdir()
                for name in build_catalog.OUTPUTS:
                    (base / folder / name).write_bytes(content)
            result = subprocess.run([sys.executable, '-B', '-c', child, directory], cwd=ROOT, timeout=15)
            self.assertEqual(result.returncode, 73)
            contents = {(base / 'data' / name).read_bytes() for name in build_catalog.OUTPUTS}
            self.assertEqual(contents, {b'old'} if os.name == 'nt' else {b'new'})

    def test_forecast_regeneration_matches_the_shipped_engine_and_localizations(self):
        catalog = json.loads((ROOT / 'data/catalog.json').read_bytes())
        rebuilt = build_catalog.forecast_items(catalog['entries'])
        self.assertEqual(rebuilt, json.loads((ROOT / 'data/forecast_items.json').read_bytes()))

    def test_artwork_manifest_and_png_digest_are_checked_before_publication(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            output, index = base / 'web/images', base / 'data/reference_images.json'
            output.mkdir(parents=True)
            index.parent.mkdir()
            (output / 'old.png').write_bytes(b'old')
            index.write_bytes(b'old manifest')
            digest = hashlib.sha256(b'new').hexdigest()
            manifest_data = {'commit': build_reference_images.COMMIT, 'unmapped': {},
                             'coverage': dict(mapped=1, selected=1, unmapped=0, placeholders=0, public_appearances=0),
                             'entries': {'rat': {'url': '/reference-images/new.png', 'sha256': 'wrong'}}}

            def render(upstream, candidate, data_root):
                candidate.mkdir()
                (candidate / 'new.png').write_bytes(b'new')
                return manifest_data

            with patch.object(build_reference_images, 'render', render):
                with self.assertRaisesRegex(ValueError, 'digest'):
                    build_reference_images.build(base, output, base, manifest_path=index)
                self.assertEqual(index.read_bytes(), b'old manifest')
                self.assertEqual([p.name for p in output.iterdir()], ['old.png'])
                manifest_data['entries']['rat']['sha256'] = digest
                build_reference_images.build(base, output, base, manifest_path=index)
            self.assertEqual(json.loads(index.read_bytes()), manifest_data)
            self.assertEqual((output / 'old.png').read_bytes(), b'old')
            self.assertEqual((output / 'new.png').read_bytes(), b'new')


class RulePathTests(unittest.TestCase):
    def test_classes_are_grouped_once_by_full_relative_path_including_nested_classes(self):
        rows = {'parent': {'path': 'a/A.java'}, 'other': {'path': 'b/A.java'}, 'nested': {'path': 'a/A.java'}}
        index = verify_rules.classes_by_path(rows)
        self.assertEqual(index['a/A.java'], [rows['parent'], rows['nested']])
        self.assertEqual(index['b/A.java'], [rows['other']])
        self.assertFalse(index.get('a/Empty.java'))

    def test_indexed_audit_still_rejects_uncovered_literals_bad_ranges_and_unknown_paths(self):
        from tools.build_numeric_rules import parse_file
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            name = 'SPD-classes/src/main/java/com/watabou/Sample.java'
            path = base / name
            path.parent.mkdir(parents=True)
            source = 'class Sample { int n = 1; class Inner { int m = 2; } }'
            path.write_text(source, encoding='utf-8')
            rows, record = parse_file(source, name, 'Sample.java')
            data = {'classes': {row['id']: row for row in rows}, 'entry_coverage': {},
                    'coverage': {'files': [record], 'numeric_literals': 2}}
            target = base / 'data/numeric_rules.json'
            target.parent.mkdir()
            def audit():
                target.write_text(json.dumps(data), encoding='utf-8')
                with patch.object(verify_rules, 'ROOT', base), patch.object(
                        subprocess, 'check_output', side_effect=[verify_rules.COMMIT, '']):
                    return verify_rules.verify(base)
            self.assertEqual(audit()['numeric_literals'], 2)
            rule = rows[-1]['rules'].pop()
            with self.assertRaisesRegex(ValueError, 'Literal missing'):
                audit()
            rows[-1]['rules'].append(dict(rule, source_end=len(source) + 1))
            with self.assertRaisesRegex(ValueError, 'Enclosing source rule'):
                audit()
            rows[-1]['path'] = 'not-indexed.java'
            with self.assertRaisesRegex(ValueError, 'inventory mismatch'):
                audit()
