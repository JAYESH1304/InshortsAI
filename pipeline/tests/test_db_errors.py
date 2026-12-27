"""Database error handling that needs no running database."""

import pytest

from inshortsai.config import Settings
from inshortsai.db import DatabaseConfigError, DatabaseConnectionError, connect


def test_missing_database_url_gives_actionable_error(monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    with (
        pytest.raises(DatabaseConfigError, match="DATABASE_URL is not set"),
        connect(Settings(_env_file=None)),
    ):
        pass


def test_unreachable_database_gives_actionable_error():
    with (
        pytest.raises(DatabaseConnectionError, match="supabase status"),
        connect(database_url="postgresql://postgres:x@127.0.0.1:1/postgres"),
    ):
        pass
