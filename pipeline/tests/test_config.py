import pytest

from inshortsai.config import Settings


@pytest.fixture(autouse=True)
def _isolate_env(monkeypatch, tmp_path):
    # Don't let a developer's real .env or shell env leak into tests.
    monkeypatch.chdir(tmp_path)
    for var in ("DATABASE_URL", "GROQ_API_KEY", "HF_TOKEN", "LLM_MODEL", "LOG_FORMAT"):
        monkeypatch.delenv(var, raising=False)


def test_defaults_load_without_any_env():
    s = Settings()
    assert s.database_url is None
    assert s.embedding_provider == "huggingface"
    assert s.log_format == "console"


def test_reads_environment_variables(monkeypatch):
    monkeypatch.setenv("LLM_MODEL", "some-model")
    monkeypatch.setenv("LOG_FORMAT", "json")
    monkeypatch.setenv("EMBEDDING_DIM", "768")
    s = Settings()
    assert s.llm_model == "some-model"
    assert s.log_format == "json"
    assert s.embedding_dim == 768


def test_reads_dotenv_file(tmp_path):
    (tmp_path / ".env").write_text("LLM_MODEL=from-dotenv\n")
    assert Settings().llm_model == "from-dotenv"


def test_public_summary_masks_secrets(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "gsk_super_secret")
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@host/db")
    summary = Settings().public_summary()
    assert summary["groq_api_key"] == "<set>"
    assert summary["database_url"] == "<set>"
    assert summary["hf_token"] == "<unset>"
    assert "gsk_super_secret" not in str(summary)
    assert "u:p@host" not in str(summary)


def test_rejects_invalid_values(monkeypatch):
    monkeypatch.setenv("LOG_FORMAT", "xml")
    with pytest.raises(ValueError):
        Settings()
