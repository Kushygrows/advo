import asyncio
import os
from pathlib import Path

from local_ai_fixture import OfflineDiscovery
from playwright.async_api import async_playwright

FILE = (Path(__file__).resolve().parents[1] / "advo.html").as_uri()


async def main() -> None:
    offline = OfflineDiscovery()
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.getenv("PW_CHROMIUM_PATH"))
        page = await browser.new_page(viewport={"width": 1280, "height": 900})
        await offline.install(page)

        await page.goto(FILE)
        await page.wait_for_timeout(400)

        # Empty field: Enter should do nothing (no accidental sync on empty).
        await page.click("#newSubjectInput")
        await page.keyboard.press("Enter")
        await page.wait_for_timeout(300)
        prompt_row_visible_empty = await page.locator("#promptCopyRow").is_visible()
        print("prompt row visible after Enter on EMPTY field:", prompt_row_visible_empty)
        assert not offline.requests, "Empty Enter must not initiate network discovery"
        assert prompt_row_visible_empty is False, "Enter on an empty subject field should not trigger Sync"

        # Real subject + Enter should behave exactly like clicking Sync.
        await page.fill("#newSubjectInput", "Cannabis")
        await page.press("#newSubjectInput", "Enter")
        await page.wait_for_timeout(600)
        prompt_row_visible = await page.locator("#promptCopyRow").is_visible()
        paste_row_visible = await page.locator("#syncJsonImportRow").is_visible()
        print(
            "prompt row visible after Enter:", prompt_row_visible, "| paste row visible:", paste_row_visible
        )
        assert prompt_row_visible and paste_row_visible, (
            "Enter should trigger the same fallback flow as clicking Sync"
        )

        # No page reload / navigation happened (would indicate a stray form submit).
        assert page.url.startswith("file://"), f"unexpected navigation: {page.url}"
        # Field value should still be there (page didn't reload/reset).
        val = await page.input_value("#newSubjectInput")
        assert val == "Cannabis"

        print("Test PASSED: Enter in subject field triggers Sync, empty field is a no-op, no navigation")

        offline.check()
        await browser.close()
        print("ALL SUBJECT-ENTER TESTS PASSED")


if __name__ == "__main__":
    asyncio.run(main())
