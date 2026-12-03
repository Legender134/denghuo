"""Display formatting shared by desktop and floor references."""
from datetime import datetime, timezone


def plan_updated_text(stamp):
    """Workspace timestamps may predate Windows local-time support."""
    try:
        return datetime.fromtimestamp(stamp, timezone.utc).astimezone().strftime('%Y-%m-%d %H:%M')
    except (ValueError, OSError, OverflowError):
        return '时间超出本机显示范围'
