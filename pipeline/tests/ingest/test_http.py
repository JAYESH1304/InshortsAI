import httpx
import pytest

from inshortsai.config import Settings
from inshortsai.ingest.http import FetchError, is_public_address

URL = "https://site.example/page"


def test_sends_user_agent_and_returns_final_url(make_fetcher):
    routes = {
        "https://site.example/old": httpx.Response(301, headers={"location": URL}),
        URL: httpx.Response(200, html="<p>hi</p>"),
    }
    fetcher, seen = make_fetcher(routes)
    resp = fetcher.get("https://site.example/old")
    assert resp.status == 200
    assert resp.url == URL
    assert resp.content_type == "text/html"
    assert resp.text() == "<p>hi</p>"
    assert seen[0].headers["user-agent"] == "InshortsAIBot/test"


def test_retries_temporary_failures_then_succeeds(make_fetcher):
    calls = iter([httpx.Response(503), httpx.Response(429, headers={"retry-after": "3"}),
                  httpx.Response(200, text="ok")])  # fmt: skip
    fetcher, seen = make_fetcher({URL: lambda r: next(calls)})
    assert fetcher.get(URL).content == b"ok"
    assert len(seen) == 3
    assert fetcher.test_clock.sleeps == [2.0, 3.0]  # backoff, then Retry-After


def test_permanent_errors_are_not_retried(make_fetcher):
    fetcher, seen = make_fetcher({URL: httpx.Response(403)})
    with pytest.raises(FetchError) as info:
        fetcher.get(URL)
    assert info.value.kind == "http_status"
    assert info.value.status == 403
    assert len(seen) == 1


def test_gives_up_after_max_retries(make_fetcher):
    fetcher, seen = make_fetcher({URL: httpx.Response(502)})
    with pytest.raises(FetchError, match="HTTP 502"):
        fetcher.get(URL)
    assert len(seen) == 3  # first try + 2 retries


def test_long_retry_after_is_not_waited_for(make_fetcher):
    fetcher, seen = make_fetcher({URL: httpx.Response(429, headers={"retry-after": "3600"})})
    with pytest.raises(FetchError):
        fetcher.get(URL)
    assert len(seen) == 1


def test_timeouts_become_fetch_errors(make_fetcher):
    def boom(request):
        raise httpx.ReadTimeout("slow", request=request)

    fetcher, seen = make_fetcher({URL: boom})
    with pytest.raises(FetchError) as info:
        fetcher.get(URL, retries=0)
    assert info.value.kind == "timeout"


def test_responses_are_size_capped(make_fetcher, settings):
    small = settings.model_copy(update={"ingest_max_page_bytes": 10_000})
    fetcher, _ = make_fetcher(
        {URL: httpx.Response(200, content=b"x" * 20_000)}, settings_override=small
    )
    with pytest.raises(FetchError) as info:
        fetcher.get(URL)
    assert info.value.kind == "too_large"


def test_not_modified_is_returned_not_raised(make_fetcher):
    fetcher, seen = make_fetcher({URL: httpx.Response(304)})
    resp = fetcher.get(URL, headers={"If-None-Match": '"abc"'})
    assert resp.not_modified
    assert seen[0].headers["if-none-match"] == '"abc"'


def test_private_addresses_are_refused(make_fetcher):
    fetcher, seen = make_fetcher({URL: httpx.Response(200)}, public=False)
    with pytest.raises(FetchError) as info:
        fetcher.get(URL)
    assert info.value.kind == "blocked_host"
    assert seen == []  # never sent


def test_redirects_to_private_hosts_are_refused(make_fetcher):
    fetcher, _ = make_fetcher(
        {URL: httpx.Response(302, headers={"location": "http://metadata.internal/latest"})}
    )
    fetcher._host_checks["metadata.internal"] = False  # resolves to a private address
    with pytest.raises(FetchError) as info:
        fetcher.get(URL)
    assert info.value.kind == "blocked_host"


@pytest.mark.parametrize(
    ("address", "public"),
    [("93.184.216.34", True), ("127.0.0.1", False), ("10.1.2.3", False), ("192.168.0.1", False),
     ("169.254.169.254", False), ("::1", False), ("fd00::1", False), ("2606:4700::1111", True)],
)  # fmt: skip
def test_public_address_check(address, public):
    assert is_public_address(address) is public


def test_robots_txt_is_respected_and_cached(make_fetcher):
    robots = (
        "User-agent: *\nDisallow: /private/\n\nUser-agent: InshortsAIBot\nDisallow: /no-bots/\n"
    )
    fetcher, seen = make_fetcher(
        {"https://site.example/robots.txt": httpx.Response(200, text=robots)}
    )
    assert fetcher.robots_allows("https://site.example/news/a")
    assert not fetcher.robots_allows("https://site.example/no-bots/a")
    assert fetcher.robots_allows("https://site.example/private/a")  # our group overrides *
    assert len(seen) == 1  # fetched once per host


def test_missing_robots_allows_and_broken_robots_disallows(make_fetcher):
    fetcher, _ = make_fetcher({"https://b.example/robots.txt": httpx.Response(500)})
    assert fetcher.robots_allows("https://a.example/x")  # 404 -> allowed
    assert not fetcher.robots_allows("https://b.example/x")  # 5xx -> not this run


def test_same_host_requests_are_spaced_out(make_fetcher, settings):
    polite = settings.model_copy(update={"ingest_host_delay_seconds": 1.5})
    fetcher, _ = make_fetcher(
        {URL: httpx.Response(200), "https://other.example/": httpx.Response(200)},
        settings_override=polite,
    )
    fetcher.get(URL)
    fetcher.get("https://other.example/")  # different host: no wait
    fetcher.get(URL)
    assert fetcher.test_clock.sleeps == [1.5]


def test_invalid_url_is_rejected(make_fetcher):
    fetcher, _ = make_fetcher({})
    with pytest.raises(FetchError) as info:
        fetcher.get("file:///etc/passwd")
    assert info.value.kind == "invalid_url"


def test_settings_defaults_are_sane():
    s = Settings(_env_file=None)
    assert s.http_user_agent.startswith("InshortsAIBot/")
    assert s.ingest_lookback_hours == 72
