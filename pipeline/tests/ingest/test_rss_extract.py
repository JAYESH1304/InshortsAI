from datetime import UTC, datetime

import pytest

from inshortsai.ingest.connectors import ConnectorError, SourceRecord, get_connector
from inshortsai.ingest.connectors.rss import RssConnector, parse_feed
from inshortsai.ingest.extract import extract_article

from .conftest import fixture_bytes


def test_rss_feed_is_parsed_and_normalized():
    result = parse_feed(fixture_bytes("feed.rss.xml"), "https://lab.example.com/feed.xml")
    assert [i.title for i in result.items] == [
        "Example Lab releases Model Z",
        "A post with the full text in the feed",
        "An old post",
    ]  # the entry without a link is dropped
    first, second, _ = result.items
    assert first.url == "https://lab.example.com/blog/model-z?utm_source=rss&utm_medium=feed"
    assert first.published_at == datetime(2026, 12, 18, 8, 0, tzinfo=UTC)  # +0200 -> UTC
    assert first.author == "Jane Example"
    assert first.summary == "Model Z is faster.\n\nRead more."
    assert first.image_url == "https://lab.example.com/images/model-z.png"
    assert first.entry_id and first.entry_id.endswith("lab-model-z")
    assert first.language == "en"
    # Relative links resolve against the feed; content:encoded is kept separately.
    assert second.url == "https://lab.example.com/blog/full-text-post"
    assert second.summary == "Short teaser."
    assert second.content.startswith("This post carries its whole body in the feed.")


def test_atom_feed_is_parsed():
    result = parse_feed(fixture_bytes("feed.atom.xml"), "https://news.example.org/atom")
    (item,) = result.items
    assert item.title == "Atom entry & more"
    assert item.url == "https://news.example.org/2026/atom-entry"
    assert item.author == "Sam Sample"
    assert item.image_url == "https://news.example.org/img/a.jpg"
    assert item.published_at == datetime(2026, 12, 19, 12, 0, tzinfo=UTC)


def test_html_page_is_not_a_feed():
    with pytest.raises(ConnectorError, match="Not a readable RSS/Atom feed"):
        parse_feed(b"<html><body>Hello</body></html>", "https://example.com/")


def test_connector_registry():
    assert get_connector("rss") is not None
    assert isinstance(get_connector("blog"), RssConnector)
    assert isinstance(get_connector("arxiv"), RssConnector)
    assert get_connector("newsletter") is None


def test_rss_connector_requires_feed_url(make_fetcher):
    fetcher, _ = make_fetcher({})
    source = SourceRecord(
        id="00000000-0000-0000-0000-000000000000", slug="x", name="X", source_type="rss",
        feed_url=None, homepage_url=None, config={},
    )  # fmt: skip
    with pytest.raises(ConnectorError, match="no feed_url"):
        get_connector("rss").fetch(source, fetcher)


def test_article_extraction_keeps_the_article_and_drops_boilerplate():
    html = fixture_bytes("article.html").decode()
    out = extract_article(html, "https://lab.example.com/blog/model-z")
    assert out.error is None
    assert out.text is not None
    assert out.text.startswith("Example Lab released Model Z on Friday")
    assert "Independent researchers have not yet reproduced" in out.text
    assert "\n\n" in out.text  # paragraphs kept apart
    for boilerplate in ("Careers", "Cookie settings", "Subscribe"):
        assert boilerplate not in out.text
    assert out.title == "Example Lab releases Model Z"
    assert out.author == "Jane Example"
    assert out.image_url == "https://lab.example.com/images/hero.png"
    assert out.canonical_url == "https://lab.example.com/blog/model-z"
    assert out.published_at == datetime(2026, 12, 18, tzinfo=UTC)


def test_extraction_reports_pages_without_real_content():
    out = extract_article(
        "<html><body><p>Please enable cookies.</p></body></html>", "https://x.example/"
    )
    assert out.text is None
    assert out.error in ("too_short", "no_main_content")
