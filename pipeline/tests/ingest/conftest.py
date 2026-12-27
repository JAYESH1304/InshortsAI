from collections.abc import Callable
from pathlib import Path

import httpx
import pytest

from inshortsai.config import Settings
from inshortsai.ingest.http import HttpFetcher

FIXTURES = Path(__file__).parent / "fixtures"


def fixture_bytes(name: str) -> bytes:
    return (FIXTURES / name).read_bytes()


@pytest.fixture
def settings() -> Settings:
    return Settings(
        _env_file=None,
        http_user_agent="InshortsAIBot/test",
        ingest_host_delay_seconds=0,
        ingest_max_retries=2,
    )


class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0
        self.sleeps: list[float] = []

    def __call__(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.sleeps.append(seconds)
        self.now += seconds


@pytest.fixture
def make_fetcher(settings) -> Callable[..., tuple[HttpFetcher, list[httpx.Request]]]:
    """HttpFetcher over a mock transport. `routes` maps URL -> response or callable."""

    def build(routes, *, public: bool = True, settings_override: Settings | None = None):
        seen: list[httpx.Request] = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen.append(request)
            target = routes.get(str(request.url))
            if target is None:
                return httpx.Response(404, text="not found")
            return target(request) if callable(target) else target

        clock = FakeClock()
        fetcher = HttpFetcher(
            settings_override or settings,
            client=httpx.Client(transport=httpx.MockTransport(handler)),
            resolver=lambda host: ["93.184.216.34"] if public else ["127.0.0.1"],
            sleep=clock.sleep,
            clock=clock,
        )
        fetcher.test_clock = clock  # type: ignore[attr-defined]
        return fetcher, seen

    return build
