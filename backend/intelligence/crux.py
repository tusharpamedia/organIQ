"""Core Web Vitals for real Chrome users, from the Chrome UX Report API.

The report covers a whole origin or one URL, never a folder, so each saved
section is represented by its most-clicked pages.
"""

import os
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from urllib.parse import urlparse

import requests
from django.core.cache import cache
from django.db.models import Sum

from .analytics import default_filters, latest_sections, scoped
from .providers import SourceError

CRUX = "https://chromeuxreport.googleapis.com/v1/records"
# Short name, API name, and the upper bounds of "good" and "needs improvement".
METRICS = (
    ("lcp", "largest_contentful_paint", 2500, 4000),
    ("inp", "interaction_to_next_paint", 200, 500),
    ("cls", "cumulative_layout_shift", 0.1, 0.25),
)
DEVICES = (("phone", "PHONE"), ("desktop", "DESKTOP"))
PAGES_PER_SECTION = 3
MAX_PAGES = 30
MISSING = "CRUX_API_KEY is not set on the server, so Chrome UX Report is not connected."


def api_key():
    return os.getenv("CRUX_API_KEY", "").strip()


def call(method, body):
    """One Chrome UX Report record, or None when Chrome has too little data."""
    for attempt in range(2):
        try:
            response = requests.post(
                f"{CRUX}:{method}",
                params={"key": api_key()},
                json={**body, "metrics": [name for _, name, _, _ in METRICS]},
                timeout=20,
            )
        except requests.RequestException:
            if attempt:
                # The request URL carries the key, so the cause is not chained.
                raise SourceError("Chrome UX Report connection failed.") from None
            time.sleep(1)
            continue
        if response.status_code in (429, 500, 502, 503, 504) and not attempt:
            time.sleep(1)
            continue
        break
    if response.status_code == 404:
        return None
    if response.status_code == 429:
        raise SourceError("Chrome UX Report quota reached. Try again in a minute.")
    if response.status_code == 403 and "SERVICE_DISABLED" in response.text:
        raise SourceError(
            "Chrome UX Report API is not enabled for the key's Cloud project."
        )
    if response.status_code in (400, 403) and (
        "API key" in response.text or "API_KEY" in response.text
    ):
        raise SourceError(
            "Google rejected CRUX_API_KEY. Check the key and that it may call the Chrome UX Report API."
        )
    if not response.ok:
        raise SourceError(f"Chrome UX Report returned HTTP {response.status_code}.")
    try:
        record = response.json()["record"]
    except (ValueError, KeyError, TypeError):
        raise SourceError("Chrome UX Report returned an invalid response.") from None
    if not isinstance(record, dict) or not isinstance(record.get("metrics"), dict):
        raise SourceError("Chrome UX Report returned an unexpected response.")
    return record


def number(value):
    """Layout shift arrives as a string, and gaps as null or "NaN"."""
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return result if result == result else None


def rating(value, good, poor):
    if value <= good:
        return "good"
    return "needs" if value <= poor else "poor"


def as_day(value):
    try:
        return date(value["year"], value["month"], value["day"]).isoformat()
    except (KeyError, TypeError, ValueError):
        return None


def summary(record):
    """75th-percentile values, ratings and the overall assessment."""
    if not record:
        return None
    metrics = {}
    for short, name, good, poor in METRICS:
        data = record["metrics"].get(name) or {}
        p75 = number((data.get("percentiles") or {}).get("p75"))
        if p75 is None:
            continue
        bins = data.get("histogram") or []
        metrics[short] = {
            "p75": p75,
            "rating": rating(p75, good, poor),
            # The first bin is the share of page loads inside the "good" bound.
            "good": number(bins[0].get("density")) if bins else None,
        }
    if not metrics:
        return None
    # Google assesses a page on the metrics it has; loading must be one of them.
    passes = (
        all(m["rating"] == "good" for m in metrics.values())
        if "lcp" in metrics
        else None
    )
    period = record.get("collectionPeriod") or {}
    return {
        "metrics": metrics,
        "passes": passes,
        "start": as_day(period.get("firstDate")),
        "end": as_day(period.get("lastDate")),
    }


def trend(record):
    """Weekly 75th-percentile values, oldest first."""
    if not record:
        return None
    weeks = [as_day(p.get("lastDate")) for p in record.get("collectionPeriods") or []]
    out = {"weeks": weeks}
    for short, name, _, _ in METRICS:
        series = (record["metrics"].get(name) or {}).get("percentilesTimeseries") or {}
        values = [number(v) for v in series.get("p75s") or []]
        out[short] = values if len(values) == len(weeks) else [None] * len(weeks)
    return out if weeks else None


def site_origin(prop, pages):
    parsed = urlparse(prop.site)
    if parsed.scheme in ("http", "https") and parsed.netloc:
        return f"{parsed.scheme}://{parsed.netloc}"
    # A domain property has no single origin; use the one its top page is on.
    for page in pages:
        parsed = urlparse(page)
        if parsed.scheme and parsed.netloc:
            return f"{parsed.scheme}://{parsed.netloc}"
    return "https://" + prop.site.removeprefix("sc-domain:").strip("/")


def top_pages(prop, sections):
    """Each section's most-clicked pages in the latest stored week."""
    filters = default_filters(prop)
    period = (filters["start"], filters["end"])
    chosen, total = [], 0
    for section in sections:
        rows = []
        if total < MAX_PAGES:
            rows = list(
                scoped(prop, {**filters, "section": section.pk}, period, True)
                .exclude(page="")
                .values("page")
                .annotate(c=Sum("clicks"), i=Sum("impressions"))
                .order_by("-c", "-i", "page")[: min(PAGES_PER_SECTION, MAX_PAGES - total)]
            )
        total += len(rows)
        chosen.append((section, [(row["page"], row["c"]) for row in rows]))
    return chosen


def web_vitals(prop):
    if not api_key():
        return {"connected": False, "detail": MISSING}
    sections = latest_sections(prop)
    signature = "organiq:crux:{}:{}".format(
        prop.pk, "-".join(str(s.pk) for s in sections)
    )
    saved = cache.get(signature)
    if saved is not None:
        return saved
    chosen = top_pages(prop, sections)
    urls = [page for _, pages in chosen for page, _ in pages]
    origin = site_origin(prop, urls)
    jobs = {}
    with ThreadPoolExecutor(max_workers=8) as pool:
        for device, form in DEVICES:
            target = {"origin": origin, "formFactor": form}
            jobs["now", device] = pool.submit(call, "queryRecord", target)
            jobs["history", device] = pool.submit(call, "queryHistoryRecord", target)
            for url in urls:
                jobs[url, device] = pool.submit(
                    call, "queryRecord", {"url": url, "formFactor": form}
                )
        # Reading every result here surfaces the first failure as a SourceError.
        records = {key: job.result() for key, job in jobs.items()}
    devices = {}
    for device, _ in DEVICES:
        current = summary(records["now", device])
        if current:
            current["history"] = trend(records["history", device])
        devices[device] = current
    measured = [d for d in devices.values() if d]
    payload = {
        "connected": True,
        "origin": origin,
        "start": measured[0]["start"] if measured else None,
        "end": measured[0]["end"] if measured else None,
        "devices": devices,
        "sections": [
            {
                "id": section.pk,
                "name": section.name,
                "pages": [
                    {
                        "url": page,
                        "clicks": clicks,
                        **{
                            device: summary(records[page, device])
                            for device, _ in DEVICES
                        },
                    }
                    for page, clicks in pages
                ],
            }
            for section, pages in chosen
        ],
        "detail": ""
        if measured
        else "Chrome has too few visits to this site to report Core Web Vitals.",
    }
    # Google republishes the 28-day figures once a day.
    cache.set(signature, payload, 6 * 3600)
    return payload
