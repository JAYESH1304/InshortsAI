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


@pytest.mark.parametrize(
    "url",
    [
        "postgresql://postgres.ref:Xy@SECRETPART@aws-1-eu-west-1.pooler.supabase.com:5432/postgres",
        "postgresql://postgres.ref:Xy/SECRETPART@aws-1-eu-west-1.pooler.supabase.com:5432/postgres",
        "postgresql://postgres.ref:Xy#SECRETPART@aws-1-eu-west-1.pooler.supabase.com:5432/postgres",
        "postgresql://postgres.ref:Xy?SECRETPART@aws-1-eu-west-1.pooler.supabase.com:5432/postgres",
    ],
)
def test_password_with_url_characters_is_explained_without_leaking_it(url):
    with (
        pytest.raises(DatabaseConfigError, match="letters and digits") as err,
        connect(database_url=url),
    ):
        pass
    assert "SECRETPART" not in str(err.value) and "Xy" not in str(err.value)


def test_encoded_password_passes_the_syntax_check():
    from inshortsai.db.connection import _check_url_syntax

    _check_url_syntax("postgresql://postgres.ref:pa%40ss@host.example:5432/postgres")
    _check_url_syntax("postgresql://postgres:postgres@127.0.0.1:54322/postgres")
    _check_url_syntax("host=127.0.0.1 port=54322 user=postgres")


def test_template_brackets_around_the_password_are_explained():
    with (
        pytest.raises(DatabaseConfigError, match="square brackets") as err,
        connect(database_url="postgresql://postgres.ref:[SECRETPART]@host.example:5432/postgres"),
    ):
        pass
    assert "SECRETPART" not in str(err.value)
