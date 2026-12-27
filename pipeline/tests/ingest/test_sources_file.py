from pathlib import Path

import pytest

from inshortsai.ingest.sources import SourcesFileError, load_sources_file

REPO_SOURCES = Path(__file__).parents[2] / "sources.toml"


def write(tmp_path, text: str) -> Path:
    p = tmp_path / "sources.toml"
    p.write_text(text)
    return p


def test_repository_sources_file_is_valid():
    sources = load_sources_file(REPO_SOURCES)
    assert len(sources) >= 10
    assert all(s.feed_url and s.feed_url.startswith("https://") for s in sources)
    arxiv = next(s for s in sources if s.slug == "arxiv-cs-ai")
    assert arxiv.active is False
    assert arxiv.options.extract is False


def test_valid_minimal_file(tmp_path):
    (s,) = load_sources_file(
        write(
            tmp_path,
            '[[sources]]\nslug="a-b"\nname="A"\ntype="rss"\nfeed_url="https://a.example/f"\n',
        )
    )
    assert s.active is True
    assert s.options.model_dump(exclude_defaults=True) == {}


def test_problems_are_all_reported(tmp_path):
    text = """
[[sources]]
slug = "Bad Slug"
name = "A"
type = "rss"
feed_url = "https://a.example/f"

[[sources]]
slug = "no-feed"
name = "B"
type = "blog"

[[sources]]
slug = "typo"
name = "C"
type = "rss"
feed_url = "ftp://c.example/f"
colour = "red"

[[sources]]
slug = "dup"
name = "D"
type = "rss"
feed_url = "https://d.example/f"

[[sources]]
slug = "dup"
name = "E"
type = "rss"
feed_url = "https://d.example/f"
"""
    with pytest.raises(SourcesFileError) as info:
        load_sources_file(write(tmp_path, text))
    message = str(info.value)
    assert "source Bad Slug: slug" in message
    assert "needs a feed_url" in message
    assert "must be an http(s) URL" in message
    assert "colour" in message
    assert "duplicate slug: dup" in message
    assert "duplicate feed_url: https://d.example/f" in message


def test_missing_and_invalid_files(tmp_path):
    with pytest.raises(SourcesFileError, match="not found"):
        load_sources_file(tmp_path / "nope.toml")
    with pytest.raises(SourcesFileError, match="invalid TOML"):
        load_sources_file(write(tmp_path, "[[sources]\n"))
    with pytest.raises(SourcesFileError, match="at least one"):
        load_sources_file(write(tmp_path, "title = 'x'\n"))
