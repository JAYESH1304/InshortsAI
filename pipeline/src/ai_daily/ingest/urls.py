"""URL canonicalization: one stable key per article, whatever link variant a feed uses.

The canonical URL is a deduplication key (articles.canonical_url is unique), not a
URL we fetch. The original link is kept in articles.url.
"""

from urllib.parse import parse_qsl, urlencode, urljoin, urlsplit, urlunsplit

# Query parameters that only track the click and never change the page.
TRACKING_PARAMS = frozenset(
    {
        "fbclid", "gclid", "dclid", "gbraid", "wbraid", "msclkid", "yclid", "twclid",
        "mc_cid", "mc_eid", "_hsenc", "_hsmi", "hsctatracking", "mkt_tok", "oly_enc_id",
        "oly_anon_id", "vero_id", "igshid", "si", "ref", "ref_src", "ref_url", "referrer",
        "source", "cmpid", "ncid", "sr_share", "spm", "smid", "taid", "guccounter",
        "output", "amp",
    }
)  # fmt: skip
TRACKING_PREFIXES = ("utm_", "pk_", "mtm_", "_ga", "itm_")

DEFAULT_PORTS = {"http": 80, "https": 443}


def is_http_url(url: str | None) -> bool:
    if not url:
        return False
    try:
        parts = urlsplit(url.strip())
    except ValueError:
        return False
    return parts.scheme in ("http", "https") and bool(parts.hostname)


def absolute_url(url: str | None, base: str | None) -> str | None:
    """Resolve a possibly relative link against `base`; None unless the result is http(s)."""
    if not url:
        return None
    resolved = urljoin(base or "", url.strip())
    return resolved if is_http_url(resolved) else None


def _is_tracking(name: str) -> bool:
    lowered = name.lower()
    return lowered in TRACKING_PARAMS or lowered.startswith(TRACKING_PREFIXES)


def canonicalize_url(url: str) -> str:
    """Normalize a URL for deduplication.

    - https scheme, lowercase host without "www.", default ports and credentials dropped
    - fragment removed, tracking parameters removed, remaining parameters sorted
    - duplicate and trailing slashes in the path removed (except the root "/")
    """
    if not is_http_url(url):
        raise ValueError(f"Not an http(s) URL: {url!r}")
    parts = urlsplit(url.strip())

    host = (parts.hostname or "").lower().rstrip(".")
    if host.startswith("www."):
        host = host[4:]
    port = parts.port
    netloc = host if port is None or port == DEFAULT_PORTS.get(parts.scheme) else f"{host}:{port}"

    path = parts.path or "/"
    while "//" in path:
        path = path.replace("//", "/")
    if len(path) > 1:
        path = path.rstrip("/")

    query = sorted(
        (k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if not _is_tracking(k)
    )
    return urlunsplit(("https", netloc, path, urlencode(query), ""))
