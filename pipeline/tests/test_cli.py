import json

import pytest
from typer.testing import CliRunner

from inshortsai import __version__
from inshortsai.cli import app
from inshortsai.config import get_settings

runner = CliRunner()


@pytest.fixture(autouse=True)
def _isolate_env(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    for var in ("GROQ_API_KEY", "LLM_MODEL"):
        monkeypatch.delenv(var, raising=False)
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def test_help_lists_all_jobs():
    result = runner.invoke(app, ["--help"])
    assert result.exit_code == 0
    for cmd in ("ingest", "cluster", "generate", "config", "version"):
        assert cmd in result.output


def test_version():
    result = runner.invoke(app, ["version"])
    assert result.exit_code == 0
    assert result.output.strip() == __version__


def test_config_masks_secrets(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "gsk_super_secret")
    result = runner.invoke(app, ["config"])
    assert result.exit_code == 0
    data = json.loads(result.output)
    assert data["groq_api_key"] == "<set>"
    assert "gsk_super_secret" not in result.output


def test_generate_needs_groq_settings(monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    result = runner.invoke(app, ["generate"])
    assert result.exit_code == 1
    assert "GROQ_API_KEY is not set" in result.output


def test_generate_rejects_bad_cluster_id(monkeypatch):
    result = runner.invoke(app, ["generate", "--cluster", "nope"])
    assert result.exit_code == 1
    assert "UUID" in result.output


def test_bad_cluster_thresholds_are_rejected(monkeypatch):
    monkeypatch.setenv("CLUSTER_MERGE_THRESHOLD", "0.5")
    with pytest.raises(ValueError, match="thresholds"):
        runner.invoke(app, ["cluster"], catch_exceptions=False)


def test_ingest_and_sources_need_a_database(monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    for args in (["ingest"], ["sources", "list"], ["cluster"], ["clusters"]):
        result = runner.invoke(app, args)
        assert result.exit_code == 1
        assert "DATABASE_URL is not set" in result.output


def test_sources_sync_reports_file_problems(tmp_path):
    bad = tmp_path / "bad.toml"
    bad.write_text('[[sources]]\nslug = "x"\nname = "X"\ntype = "rss"\n')
    result = runner.invoke(app, ["sources", "sync", "--file", str(bad)])
    assert result.exit_code == 1
    assert "needs a feed_url" in result.output
