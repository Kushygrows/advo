"""Keep offline Sync tests independent of developer machines and network state."""

import re
from dataclasses import dataclass, field
from time import monotonic

from playwright.async_api import ConsoleMessage, Page, Request, Route

PROBES = (
    "http://localhost:11434/api/tags",
    "http://localhost:1234/v1/models",
)


@dataclass
class OfflineDiscovery:
    stall: bool = False
    requests: list[str] = field(default_factory=list)
    failures: list[tuple[str, str | None]] = field(default_factory=list)
    started: dict[str, float] = field(default_factory=dict)
    durations: list[float] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)

    async def install(self, page: Page) -> None:
        page.on("pageerror", lambda error: self.errors.append(f"pageerror: {error}"))
        page.on("console", self._console)
        page.on("requestfailed", self._failed)
        await page.route(re.compile(r"^https?://"), self._intercept)

    def _console(self, message: ConsoleMessage) -> None:
        if message.type != "error":
            return
        if (
            not self.stall
            and message.location.get("url") in PROBES
            and message.text == "Failed to load resource: net::ERR_CONNECTION_REFUSED"
        ):
            return
        self.errors.append(f"console.error: {message.text}")

    def _failed(self, request: Request) -> None:
        if request.url in PROBES:
            self.failures.append((request.url, request.failure))
            self.durations.append(monotonic() - self.started[request.url])

    async def _intercept(self, route: Route) -> None:
        request = route.request
        if request.url not in PROBES or request.method != "GET" or request.post_data_buffer is not None:
            self.errors.append("Unexpected network request during offline discovery")
            await route.abort("blockedbyclient")
            return
        self.requests.append(request.url)
        self.started[request.url] = monotonic()
        if not self.stall:
            await route.abort("connectionrefused")
        # In the stall case, leave the route unanswered. Only the application's
        # AbortController should cancel it and advance to the next candidate.

    def check(self) -> None:
        assert not self.errors, self.errors
        assert self.requests == list(PROBES), self.requests
        code = "net::ERR_ABORTED" if self.stall else "net::ERR_CONNECTION_REFUSED"
        assert self.failures == [(url, code) for url in PROBES], self.failures
