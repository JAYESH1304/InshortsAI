import uuid
from datetime import UTC, datetime

import pytest
from pydantic import ValidationError

from inshortsai.cluster.embeddings import MAX_BODY_CHARS, article_embedding_text, to_pgvector
from inshortsai.cluster.runner import url_keys
from inshortsai.cluster.similarity import Thresholds, decide, title_similarity, title_tokens
from inshortsai.cluster.store import PendingArticle
from inshortsai.config import Settings

T = Thresholds(merge=0.88, title_assist=0.84, title_min=0.45, uncertain=0.80)


def test_title_tokens_drop_stopwords_case_and_possessives():
    assert title_tokens("OpenAI's new GPT-5.1 model is here") == {
        "openai",
        "gpt",
        "5.1",
        "model",
        "here",
    }
    assert title_tokens("The Verge’s take") == {"verge", "take"}


def test_title_similarity():
    assert title_similarity("OpenAI launches GPT-6", "GPT-6 launches at OpenAI") == 1.0
    assert title_similarity("Apple buys a startup", "Nvidia earnings beat") == 0.0
    assert title_similarity("", "Anything") == 0.0
    assert title_similarity("the and of", "the") == 0.0  # only stopwords
    mid = title_similarity("Anthropic releases Claude 5", "Anthropic Claude 5 pricing explained")
    assert 0.4 < mid < 1.0


@pytest.mark.parametrize(
    ("semantic", "title_sim", "expected"),
    [
        (0.95, 0.0, ("merge", "semantic")),  # meaning alone is enough
        (0.88, 0.0, ("merge", "semantic")),  # boundary is inclusive
        (0.86, 0.50, ("merge", "semantic+title")),  # close, and headlines agree
        (0.86, 0.30, ("uncertain", "below merge threshold")),  # close, headlines differ
        (0.83, 0.90, ("uncertain", "below merge threshold")),  # titles alone never merge
        (0.80, 0.0, ("uncertain", "below merge threshold")),
        (0.79, 1.0, ("new", "no close cluster")),
    ],
)
def test_decide(semantic, title_sim, expected):
    assert decide(semantic, title_sim, T) == expected


def test_embedding_text_prefers_body_and_caps_length():
    body = "word " * 2000
    text = article_embedding_text("  Title  ", "excerpt", body)
    assert text.startswith("Title\n\nword")
    assert len(text) <= len("Title\n\n") + MAX_BODY_CHARS
    assert article_embedding_text("Title", "Excerpt", None) == "Title\n\nExcerpt"
    assert article_embedding_text("Title", None, None) == "Title"


def test_to_pgvector():
    assert to_pgvector([0.5, -0.25, 1]) == "[0.500000,-0.250000,1.000000]"


def _article(**kw):
    base = dict(
        id=uuid.uuid4(),
        source_id=uuid.uuid4(),
        source_type="rss",
        url="https://news.example/a?utm_source=x",
        canonical_url="https://news.example/a",
        title="t",
        excerpt=None,
        extracted_text=None,
        content_hash=None,
        seen_at=datetime(2026, 12, 20, tzinfo=UTC),
        has_embedding=False,
        metadata={},
    )
    return PendingArticle(**{**base, **kw})


def test_url_keys_include_page_canonical_and_final_url():
    a = _article(
        metadata={
            "page_canonical_url": "https://Lab.example/post/?utm_medium=feed",
            "final_url": "https://news.example/a/",
            "feed_entry_id": "not-a-url",
        }
    )
    keys = url_keys(a)
    assert "https://news.example/a" in keys
    assert "https://lab.example/post" in keys
    assert "https://Lab.example/post/?utm_medium=feed" in keys  # raw form too
    assert all(k.startswith("https://") for k in keys)


def test_url_keys_ignore_non_http_metadata():
    a = _article(metadata={"page_canonical_url": "javascript:alert(1)"})
    assert url_keys(a) == ["https://news.example/a"]


def test_thresholds_must_be_ordered(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("CLUSTER_UNCERTAIN_THRESHOLD", "0.9")
    with pytest.raises(ValidationError, match="UNCERTAIN"):
        Settings()


def test_cluster_defaults_are_calibrated(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    s = Settings()
    assert s.cluster_uncertain_threshold < s.cluster_title_assist_threshold
    assert s.cluster_title_assist_threshold < s.cluster_merge_threshold
    assert s.embedding_device == "cpu"
