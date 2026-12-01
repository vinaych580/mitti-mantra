"""Phase 3.4: security headers, CSP reports, admin-only internals."""
from __future__ import annotations

import json
import logging
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend import security
from backend.main import app

ROOT = Path(__file__).resolve().parents[1]
client = TestClient(app)


def test_api_responses_carry_the_strict_policy():
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.headers["content-security-policy"] == security.API_CSP
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["x-frame-options"] == "DENY"
    assert "camera=(self)" in r.headers["permissions-policy"]
    assert "content-security-policy-report-only" not in r.headers


def test_pages_get_the_report_only_policy_not_an_enforced_one():
    r = client.get("/openapi.json")
    assert "content-security-policy" not in r.headers
    assert r.headers["content-security-policy-report-only"] == security.PAGE_CSP
    assert "frame-ancestors 'none'" in security.PAGE_CSP
    assert security.CSP_REPORT_PATH in security.PAGE_CSP


def test_vercel_static_headers_match_the_module():
    cfg = json.loads((ROOT / "vercel.json").read_text(encoding="utf-8"))
    rules = [h for h in cfg["headers"] if h["source"] == "/((?!api/).*)"]
    assert len(rules) == 1
    assert {h["key"]: h["value"] for h in rules[0]["headers"]} == security.static_headers()


def test_every_external_script_host_in_the_pages_is_allowed():
    import re
    allowed = re.search(r"script-src ([^;]+)", security.PAGE_CSP).group(1).split()
    for page in (ROOT / "frontend").glob("*.html"):
        for src in re.findall(r'<script[^>]+src="(https://[^/"]+)', page.read_text(encoding="utf-8")):
            assert src in allowed, f"{page.name}: {src} not in script-src"


# Code an enforced page policy would block: script-src has no 'unsafe-inline',
# so inline <script> blocks, on*= handler attributes (also when JS builds them
# into innerHTML) and javascript: URLs must stay out of the frontend.
_INLINE_HANDLER = r"""[\s"'`]on[a-z]+\s*=\s*["'\\]"""


def _frontend_sources():
    front = ROOT / "frontend"
    for path in sorted([*front.glob("*.html"), *front.glob("*.js"), *front.glob("Data/*.js")]):
        if path.name != "sw.js":
            yield path, path.read_text(encoding="utf-8")


def test_pages_have_no_inline_scripts():
    import re
    for path, text in _frontend_sources():
        if path.suffix != ".html":
            continue
        for m in re.finditer(r"<script\b([^>]*)>(.*?)</script>", text, re.S):
            attrs, body = m.group(1), m.group(2)
            if "src=" in attrs or re.search(r'type="(application/(ld\+)?json|speculationrules)"', attrs):
                continue
            # The language-hold snippet, allowed by its hash (security.BOOT_SNIPPET).
            if not attrs.strip() and body == security.BOOT_SNIPPET:
                continue
            pytest.fail(f"{path.name}: inline <script{attrs}> (move it to a file)")


def test_every_page_with_the_language_boot_carries_the_hashed_snippet():
    snippet = f"<script>{security.BOOT_SNIPPET}</script>"
    for page in (ROOT / "frontend").glob("*.html"):
        text = page.read_text(encoding="utf-8")
        if "i18n-boot.js" in text:
            assert snippet in text, f"{page.name}: inline boot snippet missing or edited (hash mismatch)"
            assert '<script async src="i18n-boot.js"></script>' in text, page.name
    assert security.BOOT_SNIPPET_HASH in security.PAGE_CSP


def test_frontend_has_no_inline_event_handlers_or_js_urls():
    import re
    for path, text in _frontend_sources():
        for n, line in enumerate(text.splitlines(), 1):
            assert not re.search(_INLINE_HANDLER, line), f"{path.name}:{n}: inline handler: {line.strip()[:120]}"
            assert not re.search(r"""["'`]\s*javascript:""", line, re.I), f"{path.name}:{n}: javascript: URL"


def test_csp_report_is_logged_without_query_strings(caplog):
    report = {"csp-report": {"document-uri": "https://x.test/dashboard?phone=99999",
                             "violated-directive": "script-src-elem",
                             "effective-directive": "script-src-elem",
                             "blocked-uri": "inline", "line-number": 12}}
    with caplog.at_level(logging.WARNING, logger="csp"):
        r = client.post("/api/v1/csp-report", content=json.dumps(report),
                        headers={"content-type": "application/csp-report"})
    assert r.status_code == 204
    line = " ".join(m.getMessage() for m in caplog.records)
    assert "script-src-elem" in line and "https://x.test/dashboard" in line
    assert "99999" not in line


@pytest.mark.parametrize("body", [b"not json", b"[1, 2]", b"{}", b"x" * 9000])
def test_csp_report_never_fails(body):
    assert client.post("/api/v1/csp-report", content=body).status_code == 204


def test_cache_stats_needs_the_admin_key(monkeypatch):
    monkeypatch.delenv("ADMIN_API_KEY", raising=False)
    assert client.get("/api/_cache/stats").status_code == 503
    monkeypatch.setenv("ADMIN_API_KEY", "k")
    assert client.get("/api/_cache/stats").status_code == 401
    assert client.get("/api/_cache/stats", headers={"x-admin-key": "nope"}).status_code == 401
    assert client.get("/api/_cache/stats", headers={"x-admin-key": "k"}).status_code == 200


def test_district_list_is_cached_at_the_edge():
    """Only rebuilt on deploy; the 30 s API default re-ran the function per visitor."""
    from fastapi.testclient import TestClient
    from backend.main import app
    from utils import store
    if not store.available():
        import pytest
        pytest.skip("district store not built here")
    r = TestClient(app).get("/api/v1/districts")
    assert r.status_code == 200
    assert "s-maxage=86400" in r.headers["cache-control"]
    other = TestClient(app).get("/api/regions")
    assert other.headers["cache-control"] == "private, max-age=30"


def test_speculation_rule_hashes_match_what_site_ui_injects():
    # The page CSP allows site-ui.js's inline speculation rules by hash
    # (security.SPECULATION_HASHES). If the rules there change, so must the hash.
    js = (ROOT / "frontend" / "site-ui.js").read_text(encoding="utf-8")
    for piece in ("href_matches: '/*'", "href_matches: '/api/*'", "href_matches: '/docs*'",
                  """selector_matches: '[target="_blank"], [download], [rel~="nofollow"]'""",
                  "eagerness: fineHover ? 'moderate' : 'conservative'"):
        assert piece in js, f"site-ui.js speculation rules changed ({piece}): update security._speculation_rules"
    assert security.SPECULATION_HASHES in security.PAGE_CSP
