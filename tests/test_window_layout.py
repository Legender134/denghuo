from contextlib import contextmanager
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from companion.window_layout import DEFAULT, LEGACY_KEYS, WindowLayout, validate


class WindowLayoutTests(unittest.TestCase):
    def test_compact_manual_reader_geometry_survives_restart(self):
        value = {**DEFAULT, 'width': 280, 'height': 200, 'reader_auto': False, 'page': 'lookup'}
        layout = WindowLayout(self.config)
        layout.update(value); self.assertTrue(layout.flush(5)); self.assertTrue(layout.close())
        reopened = WindowLayout(self.config); self.addCleanup(reopened.close)
        self.assertEqual((reopened.values['width'], reopened.values['height']), (280, 200))
        self.assertFalse(reopened.values['reader_auto'])

    def test_previous_reader_size_is_not_silently_migrated_to_auto(self):
        value = {key: val for key, val in DEFAULT.items() if key != 'reader_auto'}
        value.update(width=620, height=700, page='lookup')
        original = json.dumps(value).encode()
        self.path.write_bytes(original)
        layout = WindowLayout(self.config); self.addCleanup(layout.close)
        self.assertEqual((layout.values['width'], layout.values['height']), (620, 700))
        self.assertFalse(layout.values['reader_auto'])
        self.assertEqual(self.path.read_bytes(), original)

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(prefix='lamp-window-layout-')
        self.addCleanup(self.directory.cleanup)
        self.config = Path(self.directory.name)/'settings.json'
        self.path = self.config.with_name('companion-window.json')

    def test_layout_and_collapsed_page_survive_restart_without_touching_preferences(self):
        self.config.write_bytes(b'personal settings unchanged')
        layout = WindowLayout(self.config)
        values = {**DEFAULT, 'width': 650, 'height': 720, 'x': -300, 'y': 80, 'game_x': 45, 'collapsed': True, 'page': 'alchemy'}
        layout.update(values); self.assertTrue(layout.flush(5)); self.assertTrue(layout.close())
        reopened = WindowLayout(self.config); self.addCleanup(reopened.close)
        self.assertEqual(reopened.values, values)
        self.assertEqual(self.config.read_bytes(), b'personal settings unchanged')

    def test_other_process_cannot_read_or_publish_during_a_reset(self):
        from companion import window_layout
        layout = WindowLayout(self.config)
        self.addCleanup(layout.close)
        original = b'externally edited layout'
        self.path.write_bytes(original)
        publish = window_layout.atomic_json
        observations = []
        child = """
import json, sys
from companion.window_layout import DEFAULT, WindowLayout
layout = WindowLayout(sys.argv[1])
read_error = layout.error
layout.update({**DEFAULT, 'width': 444}, reset=True)
assert layout.flush(4) and layout.close()
print(json.dumps([read_error, layout.error]))
"""
        def contested(path, value):
            result = subprocess.run([sys.executable, '-B', '-c', child, str(self.config)],
                                    cwd=Path(__file__).resolve().parents[1], capture_output=True, timeout=8)
            observations.append((result.returncode, result.stdout, path.read_bytes()))
            publish(path, value)
        with patch.object(window_layout, 'atomic_json', contested):
            layout.update({**DEFAULT, 'width':555}, reset=True)
            self.assertTrue(layout.flush(10))
        self.assertFalse(layout.error)
        (status, output, during), = observations
        self.assertEqual(status, 0)
        for message in json.loads(output):
            self.assertIn('另一窗口', message)
        self.assertEqual(during, original)
        kept, = self.path.parent.glob('companion-window.before-reset-*.json')
        self.assertEqual(kept.read_bytes(), original)
        self.assertEqual(json.loads(self.path.read_bytes())['width'], 555)

    def test_external_changes_are_preserved_until_explicit_layout_reset(self):
        self.path.write_text(json.dumps(DEFAULT), encoding='utf8')
        layout = WindowLayout(self.config)
        original = b'{externally damaged layout'
        self.path.write_bytes(original)
        layout.update({**DEFAULT, 'width': 700}); self.assertTrue(layout.flush(5)); self.assertTrue(layout.close())
        self.assertEqual(self.path.read_bytes(), original); self.assertTrue(layout.error)
        reset = WindowLayout(self.config); reset.update(DEFAULT, reset=True); self.assertTrue(reset.flush(5)); self.assertTrue(reset.close())
        self.assertEqual(json.loads(self.path.read_bytes()), DEFAULT)
        preserved = list(self.path.parent.glob('companion-window.before-reset-*.json'))
        self.assertEqual(len(preserved), 1); self.assertEqual(preserved[0].read_bytes(), original)

    def test_oversized_layout_is_read_with_a_limit_and_preserved_in_full_on_reset(self):
        original = bytes(range(256)) * 8193
        self.path.write_bytes(original)
        opened = Path.open
        reads = []
        @contextmanager
        def bounded(path, *args, **kwargs):
            with opened(path, *args, **kwargs) as stream:
                class Reader:
                    def read(inner, size=-1):
                        self.assertGreater(size, 0)
                        self.assertLessEqual(size, 65536)
                        reads.append(size)
                        return stream.read(size)
                yield Reader()
        def checked_open(path, *args, **kwargs):
            if path == self.path and args == ('rb',):
                return bounded(path, *args, **kwargs)
            return opened(path, *args, **kwargs)
        with patch.object(Path, 'open', checked_open):
            layout = WindowLayout(self.config)
            self.addCleanup(layout.close)
            self.assertEqual(reads, [8193])
            self.assertIn('过大', layout.error)
            layout.update(DEFAULT)
            self.assertTrue(layout.flush(5))
            self.assertEqual(reads, [8193, 8193])
            layout.update(DEFAULT, reset=True)
            self.assertTrue(layout.flush(5))
            self.assertFalse(layout.error)
        self.assertIn(65536, reads)
        preserved, = self.path.parent.glob('companion-window.before-reset-*.json')
        self.assertIn(hashlib.sha256(original).hexdigest()[:12], preserved.name)
        self.assertEqual(preserved.read_bytes(), original)
        self.assertEqual(json.loads(self.path.read_bytes()), DEFAULT)

    def test_startup_alone_does_not_create_or_replace_geometry(self):
        layout = WindowLayout(self.config); layout.close(); self.assertFalse(self.path.exists())

    def test_bad_dimensions_and_pages_cannot_publish_partial_layout(self):
        for patch in ({'width': True}, {'height': 0}, {'page': 'unknown'}, {'collapsed': 1}, {'x': '20'}, {'x': 20},
                      {'brief_width': 0}, {'brief_height': True}, {'brief_auto': 1}, {'text_scale': 120}):
            with self.subTest(patch=patch), self.assertRaises(ValueError): validate({**DEFAULT, **patch})

    def test_legacy_custom_size_position_and_page_are_preserved(self):
        legacy = {key: DEFAULT[key] for key in LEGACY_KEYS}
        legacy.update(width=620, height=700, x=-310, y=100, page='lookup', collapsed=True)
        original = json.dumps(legacy).encode('utf-8')
        self.path.write_bytes(original)
        layout = WindowLayout(self.config); self.addCleanup(layout.close)
        self.assertEqual({key: layout.values[key] for key in LEGACY_KEYS}, legacy)
        self.assertEqual((layout.values['brief_width'], layout.values['brief_height']), (620, 700))
        self.assertFalse(layout.values['brief_auto'])
        self.assertEqual(self.path.read_bytes(), original)

    def test_brief_and_reader_sizes_and_scale_survive_independently(self):
        values = {**DEFAULT, 'width': 720, 'height': 800, 'brief_width': 330,
                  'brief_height': 210, 'brief_auto': False, 'text_scale': 130, 'page': 'overview'}
        layout = WindowLayout(self.config)
        layout.update(values); self.assertTrue(layout.flush(5)); self.assertTrue(layout.close())
        reopened = WindowLayout(self.config); self.addCleanup(reopened.close)
        self.assertEqual(reopened.values, values)
