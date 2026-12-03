"""Separate bundled resources from persistent user data."""
import os
from pathlib import Path
import sys

from .fs_safety import assert_unlinked
from .startup_migration import migrate_data, _migration_size


def unlinked(path, stop_at=None):
    return assert_unlinked(path, stop_at)


ROOT = Path(__file__).resolve().parents[1]


def data_directory():
    if getattr(sys, 'frozen', False):
        return Path(os.environ.get('LOCALAPPDATA') or Path.home()/'AppData'/'Local')/'Denghuo'
    return ROOT/'.local'
