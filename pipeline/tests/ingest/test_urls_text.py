import pytest

from inshortsai.ingest.text import content_hash, normalize_text, single_line, strip_html, truncate
from inshortsai.ingest.urls import absolute_url, canonicalize_url, is_http_url


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("https://Example.com/a/b/", "https://example.com/a/b"),
        ("http://www.example.com/a", "https://example.com/a"),
        ("https://example.com:443/a#section", "https://example.com/a"),
        ("https://example.com:8443/a", "https://example.com:8443/a"),
        ("https://example.com", "https://example.com/"),
        ("https://example.com//a//b", "https://example.com/a/b"),
        ("https://user:pw@example.com/a", "https://example.com/a"),
        (
            "https://example.com/a?utm_source=x&b=2&a=1&fbclid=z&UTM_Campaign=y",
            "https://example.com/a?a=1&b=2",
        ),
        ("https://example.com/watch?v=abc&si=share", "https://example.com/watch?v=abc"),
        ("https://example.com/search?q=", "https://example.com/search?q="),
        ("https://EXAMPLE.com./a", "https://example.com/a"),
    ],
)
def test_canonicalize_url(raw, expected):
    assert canonicalize_url(raw) == expected


def test_canonicalize_is_idempotent():
    url = "https://www.example.com/a/?utm_medium=rss&id=3#x"
    once = canonicalize_url(url)
    assert canonicalize_url(once) == once


@pytest.mark.parametrize("bad", ["ftp://example.com/a", "javascript:alert(1)", "/relative", ""])
def test_canonicalize_rejects_non_http(bad):
    with pytest.raises(ValueError):
        canonicalize_url(bad)


def test_url_helpers():
    assert is_http_url("https://example.com/x")
    assert not is_http_url("mailto:a@example.com")
    assert (
        absolute_url("/img.png", "https://example.com/blog/post") == "https://example.com/img.png"
    )
    assert absolute_url("javascript:alert(1)", "https://example.com/") is None
    assert absolute_url(None, "https://example.com/") is None


def test_strip_html_keeps_paragraphs_and_drops_scripts():
    html = "<p>One &amp; two</p><script>evil()</script><p>Three<br>four</p>"
    assert strip_html(html) == "One & two\n\nThree\nfour"
    assert strip_html("Plain &amp; simple") == "Plain & simple"
    assert strip_html(None) == ""


def test_normalize_text_and_single_line():
    assert normalize_text("  a\u00a0 b \n\n\n\n c  ") == "a b\n\nc"
    assert single_line("<b>Bold</b>\n title ") == "Bold title"
    assert single_line("x" * 50, 10).endswith("…")


def test_truncate_on_word_boundary():
    assert truncate("short", 10) == "short"
    out = truncate("The quick brown fox jumps over the lazy dog", 20)
    assert out == "The quick brown fox…"
    assert len(out) <= 20


def test_content_hash_ignores_case_and_whitespace():
    assert content_hash("Hello   World\n") == content_hash("hello world")
    assert content_hash("Hello World") != content_hash("Hello World!")
    assert len(content_hash("x")) == 64


def test_canonical_for_redirects():
    from inshortsai.ingest.runner import canonical_for

    feed = "https://news.example.com/a/story?utm_source=rss"
    # Same-site redirect (e.g. a moved slug): the final page wins.
    assert canonical_for(feed, "https://news.example.com/2026/story-final") == (
        "https://news.example.com/2026/story-final"
    )
    # Detours keep the feed's link, so different articles never collide.
    assert canonical_for(feed, "https://consent.example.org/?continue=x") == (
        "https://news.example.com/a/story"
    )
    assert canonical_for(feed, "https://news.example.com/") == "https://news.example.com/a/story"
