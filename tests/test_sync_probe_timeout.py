"""Exercise both real 1.5 s discovery timeouts without touching a live server."""

import asyncio
import os
from pathlib import Path
from time import monotonic

from local_ai_fixture import OfflineDiscovery
from playwright.async_api import Browser, async_playwright

FILE = (Path(__file__).resolve().parents[1] / "advo.html").as_uri()


async def check_timeout(browser: Browser, action: str) -> None:
    offline = OfflineDiscovery(stall=True)
    page = await browser.new_page()
    try:
        await offline.install(page)
        await page.goto(FILE)
        await page.fill("#newSubjectInput", "Test subject")
        prompt = page.locator("#promptCopyRow")
        paste = page.locator("#syncJsonImportRow")
        assert not await prompt.is_visible() and not await paste.is_visible()

        start = monotonic()
        if action == "click":
            await page.click("#syncBtn")
        else:
            await page.press("#newSubjectInput", "Enter")

        # The product's timers run normally. Bound both waits together so a
        # stalled or missing cancellation cannot hang the regression runner.
        await asyncio.wait_for(
            asyncio.gather(prompt.wait_for(state="visible"), paste.wait_for(state="visible")),
            timeout=5,
        )
        elapsed = monotonic() - start
        assert elapsed >= 2.9, f"{action}: fallback before both deadlines ({elapsed:.2f}s)"
        offline.check()
        # An aggregate wait alone would miss a too-short first timeout hidden
        # by a too-long second one. Allow for the browser/driver event hop.
        for duration in offline.durations:
            assert 1.3 <= duration <= 2.1, f"{action}: unexpected probe duration {duration:.2f}s"
        assert page.url == FILE
        durations = ", ".join(f"{t:.2f}s" for t in offline.durations)
        print(f"{action}: cancelled after {durations}; fallback visible in {elapsed:.2f}s")
    finally:
        try:
            await asyncio.wait_for(offline.release_stalled(), timeout=3)
        finally:
            await page.close()


async def main() -> None:
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(executable_path=os.getenv("PW_CHROMIUM_PATH"))
        try:
            for action in ("click", "enter"):
                await check_timeout(browser, action)
        finally:
            await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
