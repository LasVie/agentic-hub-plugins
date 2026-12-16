"""Exercise request boundaries against a live, project-isolated LumaLop service."""

import json
from pathlib import Path
import sys
from urllib.error import HTTPError
from urllib.parse import urljoin, urlsplit
from urllib.request import ProxyHandler, Request, build_opener


def main():
    registry = json.loads(Path(sys.argv[1]).read_text())
    state = registry["running"]
    assert len(state) == 1 and state[0]["app_id"] == registry["app"]
    base = state[0]["url"]
    assert urlsplit(base).hostname == "127.0.0.1"
    opener = build_opener(ProxyHandler({}))
    checks = {}
    cases = [
        ("missing host credential", "/_workswarm/status", None, {}, 401),
        (
            "missing measured evidence",
            "/api/assist",
            {
                "documentId": "demo",
                "revision": 0,
                "event": "ask",
                "evidence": [],
                "candidates": [],
            },
            {},
            400,
        ),
        (
            "invalid photo type",
            "/api/vision",
            b"unsupported",
            {"Content-Type": "text/plain"},
            415,
        ),
        (
            "cross-origin editing",
            "/api/assist",
            {},
            {"Origin": "https://example.invalid"},
            403,
        ),
        (
            "model connection unavailable for unknown resource",
            "/api/ai/route",
            {"id": "unset-local-test"},
            {},
            400,
        ),
        (
            "unknown doc cancellation",
            "/api/assist/cancel",
            {"documentId": "not-running", "revision": 1},
            {},
            200,
        ),
        ("runtime readiness", "/api/generator/status", None, {}, 200),
    ]
    for name, path, data, headers, expected in cases:
        if isinstance(data, dict):
            data = json.dumps(data, ensure_ascii=False).encode()
            headers = {"Content-Type": "application/json", **headers}
        req = Request(urljoin(base, path), data=data, headers=headers)
        try:
            with opener.open(req, timeout=10) as response:
                status = response.status
                body = json.load(response)
        except HTTPError as error:
            status = error.code
            body = json.load(error)
        assert status == expected, (name, status, body)
        if name == "unknown doc cancellation":
            assert body["cancelled"] is False
        if "error" in body:
            assert any("\u4e00" <= c <= "\u9fff" for c in body["error"])
        checks[name] = {"status": status, "body": body}
    print(json.dumps(checks, ensure_ascii=False, indent=2))
    if len(sys.argv) > 2:
        with Path(sys.argv[2]).open("x", encoding="utf-8") as output:
            json.dump(checks, output, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    main()
