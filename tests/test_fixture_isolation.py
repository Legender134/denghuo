"""Discovery must leave the caller's profile and temporary directories alone."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class FixtureIsolationTests(unittest.TestCase):
    def test_profile_fixtures_are_inert_on_import(self):
        with tempfile.TemporaryDirectory(prefix='denghuo-fixture-import-') as temporary:
            root = Path(temporary)
            env = {**os.environ, 'APPDATA': str(root/'roaming'), 'LOCALAPPDATA': str(root/'local'),
                   'DOT_TEST_RUN': str(root/'evidence'), 'TMPDIR': temporary, 'TEMP': temporary, 'TMP': temporary}
            # Discovery in the parent process may already have imported these modules.
            child = subprocess.run([sys.executable, '-B', '-c', """
import os
from pathlib import Path
before = dict(os.environ)
from tests import test_public_dot, test_global_history, test_global_history_maintenance
if dict(os.environ) != before or list(Path(os.environ['TEMP']).iterdir()):
    raise RuntimeError('Importing fixtures changed the environment or created files')
"""], cwd=Path(__file__).resolve().parents[1], env=env, capture_output=True, text=True)
            self.assertEqual(child.returncode, 0, child.stderr)
