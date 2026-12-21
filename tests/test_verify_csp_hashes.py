"""Run directly, like the other entries in run_regression.py."""

import base64
import hashlib
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch

import verify_csp_hashes as verifier


def expected(body):
    digest = hashlib.sha256(body.encode("utf-8")).digest()
    return "sha256-" + base64.b64encode(digest).decode("ascii")


class InlineScriptTests(unittest.TestCase):
    def test_mixed_case(self):
        html = '<ScRiPt TyPe="text/javascript">run()</sCrIpT>'
        self.assertEqual(verifier.compute_hashes(html), [expected("run()")])

    def test_multiple_in_document_order(self):
        html = "<script>one()</script><p>gap</p><script>two()</script>"
        self.assertEqual(verifier.compute_hashes(html), [expected("one()"), expected("two()")])

    def test_quoted_greater_than(self):
        html = "<script data-compare='a > b'>run()</script>"
        self.assertEqual(verifier.compute_hashes(html), [expected("run()")])

    def test_external_scripts_do_not_contribute_bodies(self):
        html = (
            '<script SrC="app.js">ignored()</script><script src=""></script>'
            '<script data-src="not-external">inline()</script>'
        )
        self.assertEqual(verifier.compute_hashes(html), [expected("inline()")])

    def test_commented_out_scripts_are_not_executed(self):
        self.assertEqual(verifier.compute_hashes("<!-- <script>ignored()</script> -->"), [])

    def test_verbatim_text_and_empty_inline_script(self):
        body = "\n  if (a < b && c > d) { log('café &amp;'); }\t\n"
        html = f"<script>{body}</script><script></script>"
        self.assertEqual(verifier.compute_hashes(html), [expected(body), expected("")])

    def test_policy_in_comment_cannot_mask_stale_policy(self):
        actual, old = expected("new()"), expected("old()")
        html = (
            f"""<!-- <meta http-equiv="Content-Security-Policy" content="script-src '{actual}';"> -->"""
            f"""<META content="script-src '{old}';" HTTP-EQUIV='Content-Security-Policy'>"""
            "<script>new()</script>"
        )
        self.assertEqual(verifier.current_csp_hashes(html)[1], [old])
        self.assertNotEqual(verifier.compute_hashes(html), [old])

    def test_final_directive_does_not_need_a_semicolon(self):
        value = expected("run()")
        policy = f"default-src 'none'; SCRIPT-SRC '{value}'"
        html = f'<meta http-equiv="Content-Security-Policy" content="{policy}">'
        self.assertEqual(verifier.current_csp_hashes(html), (policy, [value]))

    def test_ambiguous_policies_fail_closed(self):
        meta = '<meta http-equiv="Content-Security-Policy" content="script-src \'none\';">'
        with self.assertRaises(ValueError):
            verifier.current_csp_hashes(meta + meta)

    def test_directive_name_must_match_exactly(self):
        policy = f"not-script-src '{expected('run()')}'; script-src 'none';"
        html = f'<meta http-equiv="Content-Security-Policy" content="{policy}">'
        self.assertEqual(verifier.current_csp_hashes(html), (policy, []))

    def test_stale_inline_hash_fails_and_prints_correction(self):
        old = expected("old()")
        html = (
            f'<meta http-equiv="Content-Security-Policy" content="script-src \'{old}\';">'
            "<script>new()</script>"
        )
        with tempfile.TemporaryDirectory() as directory:
            page = Path(directory) / "example.html"
            page.write_text(html, encoding="utf-8")
            out = StringIO()
            argv = ["verify_csp_hashes.py", "--print"]
            with patch.object(verifier, "ADVO_HTML", page), patch.object(sys, "argv", argv):
                with redirect_stdout(out), self.assertRaises(SystemExit) as exc:
                    verifier.main()
            self.assertEqual(exc.exception.code, 1)
            self.assertIn("STALE", out.getvalue())
            self.assertIn(f"script-src '{expected('new()')}';", out.getvalue())
            self.assertEqual(page.read_text(encoding="utf-8"), html)


if __name__ == "__main__":
    unittest.main()
