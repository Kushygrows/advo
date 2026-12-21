"""
Verifies that the sha256 hashes in advo.html's Content-Security-Policy
script-src directive actually match the current content of its two inline
<script> blocks.

Why this exists: the CSP was tightened from `script-src 'unsafe-inline'`
to exact per-script sha256 hashes (2026-08-20 security audit). That's a
real security improvement, but it comes with a sharp edge -- if either
inline <script> block's content ever changes and the CSP hash isn't
recomputed to match, the browser silently refuses to run the script at
all. No error dialog, no console message a typical user would ever see --
the app just doesn't work. This script exists specifically so that never
ships unnoticed: run it after any edit to advo.html, and it's wired into
tests/run_regression.py and CI so a stale hash fails the build instead of
failing silently in front of a user.

Usage:
    python3 tests/verify_csp_hashes.py            # verify, exit 1 if stale
    python3 tests/verify_csp_hashes.py --print     # also print the correct
                                                    # CSP content= value to
                                                    # paste in if it's stale
"""

import base64
import hashlib
import pathlib
import sys
from html.parser import HTMLParser

ADVO_HTML = pathlib.Path(__file__).resolve().parent.parent / "advo.html"


class PageScripts(HTMLParser):
    """Read the page's single CSP and verbatim inline bodies in document order."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self.policies: list[str] = []
        self.blocks: list[str] = []
        self._parts: list[str] | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        # HTMLParser lowercases attribute names but not their values or script data.
        if tag == "script":
            self._parts = None if any(name == "src" for name, _ in attrs) else []
        elif tag == "meta":
            # HTML keeps the first occurrence of a duplicate attribute.
            fields = dict(reversed(attrs))
            if (fields.get("http-equiv") or "").lower() == "content-security-policy":
                self.policies.append(fields.get("content") or "")

    def handle_data(self, data: str) -> None:
        if self._parts is not None:
            self._parts.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "script" and self._parts is not None:
            self.blocks.append("".join(self._parts))
            self._parts = None

    @classmethod
    def parse(cls, html: str) -> "PageScripts":
        page = cls()
        page.feed(html)
        page.close()
        return page


def compute_hashes(html: str) -> list[str]:
    hashes = []
    for body in PageScripts.parse(html).blocks:
        digest = hashlib.sha256(body.encode("utf-8")).digest()
        hashes.append("sha256-" + base64.b64encode(digest).decode("ascii"))
    return hashes


def current_csp_hashes(html: str) -> tuple[str | None, list[str]]:
    policies = PageScripts.parse(html).policies
    if not policies:
        return None, []
    if len(policies) != 1:
        raise ValueError("Expected one Content-Security-Policy meta tag in advo.html")

    policy = policies[0]
    for directive in policy.split(";"):
        tokens = directive.split()
        if tokens and tokens[0].lower() == "script-src":
            return policy, [
                token[1:-1] for token in tokens[1:] if token.startswith("'sha256-") and token.endswith("'")
            ]
    return policy, []


def main():
    html = ADVO_HTML.read_text(encoding="utf-8")
    actual = compute_hashes(html)
    try:
        csp, declared = current_csp_hashes(html)
    except ValueError as exc:
        print(f"ERROR: {exc}")
        sys.exit(1)

    if csp is None:
        print("ERROR: no Content-Security-Policy meta tag found in advo.html")
        sys.exit(1)

    if set(actual) != set(declared):
        print("CSP script-src hashes are STALE -- do not ship this as-is.")
        print(
            f"  {len(declared)} hash(es) declared in the CSP tag, {len(actual)} inline <script> block(s) found."
        )
        print("  Declared:", declared)
        print("  Actual:  ", actual)
        if "--print" in sys.argv:
            new_script_src = "script-src " + " ".join(f"'{h}'" for h in actual) + ";"
            print("\nCorrect script-src directive:")
            print(" ", new_script_src)
        sys.exit(1)

    print(f"CSP script-src hashes OK -- {len(actual)} inline <script> block(s), all match.")


if __name__ == "__main__":
    main()
