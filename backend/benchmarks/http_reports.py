"""Time authenticated, same-origin HTTP reads against the local dashboard."""

import argparse
import math
import statistics
import time
from pathlib import Path

import requests

p = argparse.ArgumentParser()
p.add_argument("--login-file", type=Path, required=True)
p.add_argument("--property", type=int, required=True)
p.add_argument("--samples", type=int, default=10)
p.add_argument("--port", type=int, default=3000)
p.add_argument("--status-only", action="store_true")
p.add_argument(
    "--smoke",
    action="store_true",
    help="Check frontend assets, docs and filtered reports.",
)
args = p.parse_args()
base = f"http://127.0.0.1:{args.port}/api/"
session = requests.Session()
session.trust_env = False
session.headers["Origin"] = base.split("/api/")[0]


def get(path, **params):
    r = session.get(base + path, params=params, timeout=120)
    r.raise_for_status()
    return r.json()


csrf = get("session/")["csrf"]
fields = dict(line.split(": ", 1) for line in args.login_file.read_text().splitlines())
auth = session.post(
    base + "login/",
    json={"username": fields["Username"], "password": fields["Password"]},
    headers={"X-CSRFToken": csrf},
    timeout=30,
    allow_redirects=False,
)
auth.raise_for_status()
prefix = f"properties/{args.property}/"
s = get(prefix + "status/")
print("Status:", s, flush=True)
if args.smoke:
    import re
    from urllib.parse import urljoin

    origin = session.headers["Origin"]
    html = session.get(origin, timeout=20)
    html.raise_for_status()
    for src in re.findall(r'<script[^>]+src="([^"]+)"', html.text):
        if src.startswith("/_next/"):
            session.get(urljoin(origin, src), timeout=20).raise_for_status()
    for path in ("docs/", "schema/"):
        session.get(base + path, timeout=30).raise_for_status()
    first = get(
        prefix + "reports/keywords/", limit=1, offset=0, country="ind", device="mobile"
    )
    second = get(
        prefix + "reports/keywords/", limit=1, offset=1, country="ind", device="mobile"
    )
    assert first["count"] == second["count"]
    if first["count"] > 1:
        assert first["rows"][0]["name"] != second["rows"][0]["name"]
    scenarios = get(prefix + "reports/forecast/", lift=2, ranks=3)
    assert "ctr_gain" in scenarios and "rank_gain" in scenarios
    actions = get(
        prefix + "reports/opportunities/", effort="Low", category="Keyword", limit=3
    )
    assert all(
        a["effort"] == "Low" and a["category"] == "Keyword" for a in actions["rows"]
    )
    invalid = session.get(
        base + prefix + "reports/overview/",
        params={"device": "unsupported"},
        timeout=25,
    )
    assert invalid.status_code == 400
    print(
        "Frontend assets, Swagger, schema, country/device filters, pagination, opportunity filters, scenarios and invalid-input handling passed.",
        flush=True,
    )
elif not args.status_only:
    for module in [
        "overview",
        "keywords",
        "pages",
        "market",
        "opportunities",
        "forecast",
        "alerts",
    ]:
        durations = []
        for _ in range(args.samples + 1):
            start = time.perf_counter()
            r = get(prefix + "reports/" + module + "/")
            durations.append(1000 * (time.perf_counter() - start))
        warm = sorted(durations[1:])
        print(
            f"{module}: HTTP 200, {r['coverage']}/{r['days']} days; first {durations[0]:.1f} ms, "
            f"warm median {statistics.median(warm):.1f} ms, p95 {warm[math.ceil(0.95 * len(warm)) - 1]:.1f} ms",
            flush=True,
        )
session.post(
    base + "logout/", headers={"X-CSRFToken": auth.json()["csrf"]}, timeout=30
).raise_for_status()
