"""Polite, defensive HTTP for ingestion.

- Identifies itself with HTTP_USER_AGENT and respects robots.txt for article pages.
- Waits INGEST_HOST_DELAY_SECONDS between requests to the same host.
- Caps response size and time; retries only temporary failures (timeouts, 429, 5xx).
- Refuses non-public addresses (localhost, private networks, cloud metadata), including
  on redirects, because article URLs come from third-party feeds.
"""

import ipaddress
import socket
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from email.utils import parsedate_to_datetime
from urllib.parse import urlsplit
from urllib.robotparser import RobotFileParser

import httpx

from inshortsai.config import Settings
from inshortsai.ingest.urls import is_http_url
from inshortsai.log import get_logger

log = get_logger(__name__)

Resolver = Callable[[str], list[str]]

RETRYABLE_STATUS = frozenset({408, 425, 429, 500, 502, 503, 504})
MAX_RETRY_AFTER_SECONDS = 30.0


class FetchError(Exception):
    """A request failed. `kind` is a short machine-readable reason."""

    def __init__(
        self, kind: str, message: str, status: int | None = None, retry_after: float | None = None
    ) -> None:
        super().__init__(message)
        self.kind = kind
        self.status = status
        self.retry_after = retry_after

    def __str__(self) -> str:
        return f"{self.kind}: {self.args[0]}"


class BlockedHostError(httpx.RequestError):
    """Raised from the request hook when a URL points at a non-public address."""


@dataclass
class Response:
    url: str  # final URL after redirects
    status: int
    headers: httpx.Headers
    content: bytes = b""

    @property
    def not_modified(self) -> bool:
        return self.status == 304

    @property
    def content_type(self) -> str:
        return self.headers.get("content-type", "").split(";")[0].strip().lower()

    def text(self) -> str:
        encoding = httpx.Response(200, headers=self.headers).charset_encoding or "utf-8"
        return self.content.decode(encoding, errors="replace")


def system_resolver(host: str) -> list[str]:
    infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
    return list({str(info[4][0]) for info in infos})


def is_public_address(address: str) -> bool:
    ip = ipaddress.ip_address(address.split("%")[0])
    return ip.is_global and not ip.is_multicast


@dataclass
class HttpFetcher:
    settings: Settings
    client: httpx.Client | None = None
    resolver: Resolver = system_resolver
    sleep: Callable[[float], None] = time.sleep
    clock: Callable[[], float] = time.monotonic
    _last_request: dict[str, float] = field(default_factory=dict)
    _robots: dict[str, RobotFileParser | None] = field(default_factory=dict)
    _host_checks: dict[str, bool] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if self.client is None:
            self.client = httpx.Client()
        self.client.follow_redirects = True
        self.client.max_redirects = 5
        self.client.timeout = httpx.Timeout(self.settings.ingest_request_timeout_seconds)
        self.client.headers["User-Agent"] = self.settings.http_user_agent
        self.client.event_hooks = {"request": [self._guard_request], "response": []}

    def close(self) -> None:
        if self.client is not None:
            self.client.close()

    # -- safety ---------------------------------------------------------------

    def _host_is_public(self, host: str) -> bool:
        if host not in self._host_checks:
            try:
                addresses = self.resolver(host)
                ok = bool(addresses) and all(is_public_address(a) for a in addresses)
            except (OSError, ValueError):
                ok = False
            self._host_checks[host] = ok
        return self._host_checks[host]

    def _guard_request(self, request: httpx.Request) -> None:
        # Runs for the first request and for every redirect hop.
        host = request.url.host
        if request.url.scheme not in ("http", "https") or not self._host_is_public(host):
            raise BlockedHostError(f"Refusing non-public or unresolvable host: {host}")

    # -- politeness -----------------------------------------------------------

    def _wait_for_host(self, host: str) -> None:
        delay = self.settings.ingest_host_delay_seconds
        last = self._last_request.get(host)
        if last is not None and delay > 0:
            remaining = delay - (self.clock() - last)
            if remaining > 0:
                self.sleep(remaining)
        self._last_request[host] = self.clock()

    def robots_allows(self, url: str) -> bool:
        """robots.txt check for our user agent. Missing robots.txt (4xx) allows everything;
        an unreachable or erroring robots.txt disallows the host for this run."""
        parts = urlsplit(url)
        origin = f"{parts.scheme}://{parts.netloc}"
        if origin not in self._robots:
            parser: RobotFileParser | None = RobotFileParser()
            assert parser is not None
            try:
                resp = self.get(f"{origin}/robots.txt", retries=0, max_bytes=500_000)
                parser.parse(resp.text().splitlines())
            except FetchError as exc:
                if exc.status is not None and 400 <= exc.status < 500:
                    parser.allow_all = True
                else:
                    log.warning("robots_unavailable", origin=origin, error=str(exc))
                    parser = None
            self._robots[origin] = parser
        parser = self._robots[origin]
        return parser is not None and parser.can_fetch(self.settings.http_user_agent, url)

    # -- requests -------------------------------------------------------------

    def get(
        self,
        url: str,
        *,
        headers: dict[str, str] | None = None,
        retries: int | None = None,
        max_bytes: int | None = None,
    ) -> Response:
        """GET with retries for temporary failures. Returns 2xx and 304 responses;
        raises FetchError for everything else."""
        if not is_http_url(url):
            raise FetchError("invalid_url", f"Not an http(s) URL: {url}")
        retries = self.settings.ingest_max_retries if retries is None else retries
        max_bytes = max_bytes or self.settings.ingest_max_page_bytes
        attempt = 0
        while True:
            try:
                return self._get_once(url, headers or {}, max_bytes)
            except FetchError as exc:
                retry_after = exc.retry_after
                if attempt >= retries or not _is_retryable(exc):
                    raise
                if retry_after is not None and retry_after > MAX_RETRY_AFTER_SECONDS:
                    raise
                attempt += 1
                backoff = retry_after if retry_after is not None else 2.0 * attempt
                log.info("http_retry", url=url, attempt=attempt, wait_s=backoff, error=str(exc))
                self.sleep(backoff)

    def _get_once(self, url: str, headers: dict[str, str], max_bytes: int) -> Response:
        assert self.client is not None
        self._wait_for_host(urlsplit(url).hostname or "")
        try:
            with self.client.stream("GET", url, headers=headers) as r:
                if r.status_code == 304:
                    return Response(str(r.url), 304, r.headers)
                if r.status_code >= 400:
                    raise FetchError(
                        "http_status",
                        f"HTTP {r.status_code} for {url}",
                        r.status_code,
                        _retry_after_seconds(r.headers.get("retry-after")),
                    )
                declared = r.headers.get("content-length")
                if declared and declared.isdigit() and int(declared) > max_bytes:
                    raise FetchError("too_large", f"{declared} bytes exceeds {max_bytes} for {url}")
                chunks: list[bytes] = []
                size = 0
                for chunk in r.iter_bytes():
                    size += len(chunk)
                    if size > max_bytes:
                        raise FetchError("too_large", f"More than {max_bytes} bytes from {url}")
                    chunks.append(chunk)
                return Response(str(r.url), r.status_code, r.headers, b"".join(chunks))
        except BlockedHostError as exc:
            raise FetchError("blocked_host", str(exc)) from exc
        except httpx.TimeoutException as exc:
            raise FetchError("timeout", f"Timed out fetching {url}") from exc
        except httpx.TooManyRedirects as exc:
            raise FetchError("redirects", f"Too many redirects for {url}") from exc
        except httpx.RequestError as exc:
            raise FetchError("network", f"{type(exc).__name__} for {url}: {exc}") from exc


def _is_retryable(exc: FetchError) -> bool:
    if exc.kind in ("timeout", "network"):
        return True
    return exc.kind == "http_status" and exc.status in RETRYABLE_STATUS


def _retry_after_seconds(value: str | None) -> float | None:
    if not value:
        return None
    if value.strip().isdigit():
        return float(value.strip())
    try:
        when = parsedate_to_datetime(value)
    except (TypeError, ValueError):
        return None
    return max(0.0, when.timestamp() - time.time())
