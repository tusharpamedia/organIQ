"""Upstream I/O for workers and operator-only property discovery."""

import json
import math
import os
import re
import time
from pathlib import Path
from urllib.parse import quote

import requests
from django.conf import settings

GSC_BASE = "https://www.googleapis.com/webmasters/v3"
SOS_PATH = "/api/planning/debug/sos/competitor-based"
DIMENSIONS = {
    "totals": ["country", "device"],
    "detail": ["query", "page", "country", "device"],
}


class SourceError(Exception):
    """Contains only a safe, user-facing error classification."""


def fetch(method, url, **kwargs):
    for attempt in range(3):
        try:
            response = requests.request(method, url, allow_redirects=False, **kwargs)
        except requests.RequestException:
            if attempt == 2:
                raise SourceError("Source connection failed or timed out.") from None
            time.sleep(2**attempt)
            continue
        if response.ok and response.status_code < 300:
            try:
                payload = response.json()
            except ValueError:
                raise SourceError("Source returned an invalid JSON response.") from None
            if not isinstance(payload, dict):
                raise SourceError("Unexpected source response shape.")
            return payload
        quota = response.status_code == 403 and any(
            reason in response.text
            for reason in (
                "quotaExceeded",
                "rateLimitExceeded",
                "userRateLimitExceeded",
            )
        )
        transient = quota or response.status_code in (429, 500, 502, 503, 504)
        if transient and attempt < 2:
            delay = (
                int(response.headers.get("Retry-After", "0"))
                if response.headers.get("Retry-After", "").isdigit()
                else 0
            )
            if delay <= 60 and not quota:
                time.sleep(max(2**attempt, delay))
                continue
        if quota or response.status_code == 429:
            raise SourceError("Source quota reached. Retry after the quota window.")
        if url == "https://oauth2.googleapis.com/token" and response.status_code == 400:
            raise SourceError(
                "Google rejected the OAuth refresh. Reauthorise Search Console."
            )
        raise SourceError(f"Source returned HTTP {response.status_code}.")


def load_google_credentials(alias):
    if not re.fullmatch(r"[a-zA-Z0-9_]+", alias):
        raise SourceError("Invalid credential alias.")
    inline = os.getenv(f"GSC_CREDENTIALS_{alias.upper()}_JSON", "").strip()
    location = os.getenv(
        f"GSC_CREDENTIALS_{alias.upper()}",
        "GOOGLE_SEARCH_CONSOLE.json" if alias == "default" else "",
    )
    try:
        data = (
            json.loads(inline)
            if inline
            else json.loads((settings.ROOT / Path(location)).read_text())
        )
        web = data.get("web") or data.get("installed")
        if not web["client_id"] or not web["client_secret"]:
            raise KeyError
    except (KeyError, TypeError, OSError, ValueError):
        raise SourceError(
            "Search Console credentials are missing or incomplete."
        ) from None
    return data, web


def gsc_token(alias):
    data, web = load_google_credentials(alias)
    try:
        refresh = data["token"]["refresh_token"]
    except (KeyError, TypeError):
        raise SourceError(
            "Search Console credentials are missing or incomplete."
        ) from None
    token = fetch(
        "POST",
        "https://oauth2.googleapis.com/token",
        data={
            "grant_type": "refresh_token",
            "client_id": web["client_id"],
            "client_secret": web["client_secret"],
            "refresh_token": refresh,
        },
        timeout=20,
    ).get("access_token")
    if not token:
        raise SourceError("Google did not return an access token.")
    return {"Authorization": f"Bearer {token}"}


def ga4_token(alias):
    """Refresh the Analytics token stored beside the Search Console token."""
    data, web = load_google_credentials(alias)
    refresh = (data.get("GA_Token") or {}).get("refresh_token")
    if not refresh:
        raise SourceError("Google Analytics credentials are missing.")
    try:
        response = requests.post(
            "https://oauth2.googleapis.com/token",
            data={
                "grant_type": "refresh_token",
                "client_id": web["client_id"],
                "client_secret": web["client_secret"],
                "refresh_token": refresh,
            },
            timeout=20,
        )
    except requests.RequestException:
        raise SourceError("Google Analytics connection failed.") from None
    if response.status_code != 200:
        raise SourceError("Google rejected the Analytics refresh token.")
    token = response.json().get("access_token")
    if not token:
        raise SourceError("Google did not return an Analytics access token.")
    return {"Authorization": f"Bearer {token}"}


def sites(headers):
    payload = fetch("GET", GSC_BASE + "/sites", headers=headers, timeout=30)
    return [
        s["siteUrl"]
        for s in payload.get("siteEntry", [])
        if s.get("permissionLevel") != "siteUnverifiedUser"
    ]


def detail_limit():
    return max(1, min(50000, int(os.getenv("GSC_DETAIL_ROWS_PER_DAY", "2000"))))


def report(site, headers, day, search_type, grain, queries=()):
    endpoint = f"{GSC_BASE}/sites/{quote(site, safe='')}/searchAnalytics/query"
    rows = []
    # A filtered seed read must not stop at the top-click cutoff.
    limit = 50000 if grain == "totals" or queries else detail_limit()
    for start in range(0, limit, 25000):
        page_size = min(25000, limit - start)
        body = {
            "startDate": str(day),
            "endDate": str(day),
            "dimensions": DIMENSIONS[grain],
            "type": search_type,
            "aggregationType": "byPage" if grain == "detail" else "byProperty",
            # "all" includes fresh (preliminary) data, not only finalized days.
            "dataState": "all",
            "startRow": start,
            "rowLimit": page_size,
        }
        if queries:
            # Separate filter groups are combined with AND, so one regex keeps
            # every brand and competitor seed in the same request.
            pattern = "^(" + "|".join(re.escape(query) for query in queries) + ")$"
            body["dimensionFilterGroups"] = [
                {
                    "filters": [
                        {
                            "dimension": "query",
                            "operator": "includingRegex",
                            "expression": pattern,
                        }
                    ]
                }
            ]
        payload = fetch("POST", endpoint, json=body, headers=headers, timeout=(10, 100))
        batch = payload.get("rows", [])
        if not isinstance(batch, list) or any(
            not isinstance(r, dict)
            or not isinstance(r.get("keys"), list)
            or len(r["keys"]) != len(DIMENSIONS[grain])
            or not all(isinstance(k, str) for k in r["keys"])
            or any(
                not isinstance(r.get(k), (float, int))
                or not math.isfinite(r[k])
                or r[k] < 0
                for k in ("clicks", "impressions", "position")
            )
            for r in batch
        ):
            raise SourceError("Google returned an incomplete search analytics row.")
        rows.extend(batch)
        if len(batch) < page_size:
            break
    return rows


def market_snapshot(prop):
    base = os.getenv("SOS_BASE_URL", "https://insightx.performacemedia.com").rstrip("/")
    if not base.startswith("https://"):
        raise SourceError("SOS requires an HTTPS service URL.")
    token = os.getenv("SOS_BEARER_TOKEN")
    headers = {"ngrok-skip-browser-warning": "true"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    payload = fetch(
        "POST",
        base + SOS_PATH,
        headers=headers,
        timeout=(10, 160),
        json={
            "brand_name": prop.brand,
            "product_type": prop.category,
            "geos": prop.cities,
            "competitors": prop.competitors,
            "max_competitors": len(prop.competitors) if prop.competitors else 8,
            "use_similar_keywords": False,
            "batch_keywords": False,
            "fast_mode": False,
        },
    )
    if payload.get("status") not in ("ok", "partial"):
        raise SourceError("Planning service reports that market data is unavailable.")
    if not isinstance(payload.get("pan_india"), dict) or not isinstance(
        payload["pan_india"].get("entities"), list
    ):
        raise SourceError("Planning service omitted its national market breakdown.")
    if str(payload.get("brand_name", "")).casefold() != prop.brand.casefold():
        raise SourceError("Market response brand did not match the request.")
    for region in [payload["pan_india"], *(payload.get("by_geo") or [])]:
        if not isinstance(region, dict) or not isinstance(region.get("entities"), list):
            raise SourceError("Incomplete market region.")
        for e in region["entities"]:
            if not isinstance(e, dict) or not isinstance(e.get("name"), str):
                raise SourceError("Incomplete market entity.")
            for k in ("share_pct", "tagged_volume"):
                v = e.get(k)
                if v is not None and (
                    not isinstance(v, (int, float))
                    or not math.isfinite(v)
                    or v < 0
                    or (k == "share_pct" and v > 100)
                ):
                    raise SourceError("Invalid market metric.")
    return payload
