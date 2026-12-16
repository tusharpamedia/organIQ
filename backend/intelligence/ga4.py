"""Organic sessions and applications from the Google Analytics Data API."""

import os
import re
from datetime import timedelta
from urllib.parse import urlparse

import requests
from django.core.cache import cache

from .analytics import latest_sections
from .providers import SourceError, ga4_token

DATA_API = "https://analyticsdata.googleapis.com/v1beta"
# The web stream https://www.foundit.in belongs to this property.
SITE_PROPERTIES = {"foundit.in": "320992239"}
ORGANIC = {
    "filter": {
        "fieldName": "sessionDefaultChannelGroup",
        "stringFilter": {"matchType": "EXACT", "value": "Organic Search"},
    }
}


def property_id(prop):
    configured = os.getenv("GA4_PROPERTY_ID", "").strip()
    if configured.isdigit():
        return configured
    host = urlparse(prop.site).netloc.lower().removeprefix("www.")
    return SITE_PROPERTIES.get(host)


def path_prefixes(section):
    if section.kind == "prefix":
        raw = section.definition.strip()
        path = urlparse(raw).path if "://" in raw else raw
        if not path.startswith("/"):
            path = "/" + path
        return [path if path.endswith("/") else path + "/"]
    if section.kind == "regex" and "career-advice" in section.definition:
        paths = ["/career-advice/", "/amp/career-advice/"]
        if "career-services" in section.definition:
            paths.append("/career-services")
        return paths
    if section.kind == "cohort":
        paths = []
        for line in section.definition.splitlines():
            if not line.strip():
                continue
            path = urlparse(line.strip()).path or line.strip()
            if path.startswith("/"):
                paths.append(path)
        return paths[:20]
    return []


def run_report(property_id, headers, body):
    try:
        response = requests.post(
            f"{DATA_API}/properties/{property_id}:runReport",
            headers=headers,
            json=body,
            timeout=40,
        )
    except requests.RequestException:
        raise SourceError("Google Analytics connection failed.") from None
    if response.status_code == 403 and "analyticsdata.googleapis.com" in response.text:
        raise SourceError(
            "Google Analytics Data API is not enabled for this Cloud project."
        )
    if not response.ok:
        raise SourceError(f"Google Analytics returned HTTP {response.status_code}.")
    try:
        payload = response.json()
    except ValueError:
        raise SourceError("Google Analytics returned an invalid response.") from None
    if not isinstance(payload, dict):
        raise SourceError("Google Analytics returned an unexpected response.")
    return payload


def paired(payload):
    """Read the current and previous totals from a two-range report."""
    current = previous = None
    for row in payload.get("rows") or []:
        label = (row.get("dimensionValues") or [{"value": "current"}])[0]["value"]
        value = int(float(row["metricValues"][0]["value"]))
        if label in ("current", "date_range_0"):
            current = value
        elif label in ("previous", "date_range_1"):
            previous = value
    return current or 0, previous or 0


def change(current, previous):
    if not previous:
        return None
    return round((current - previous) / previous, 4)


def rate(applications, sessions):
    if not sessions:
        return None
    return round(applications / sessions, 4)


def ranges(start, end):
    length = (end - start).days
    prior_end = start - timedelta(days=1)
    prior_start = prior_end - timedelta(days=length)
    return [
        {"startDate": start.isoformat(), "endDate": end.isoformat(), "name": "current"},
        {
            "startDate": prior_start.isoformat(),
            "endDate": prior_end.isoformat(),
            "name": "previous",
        },
    ], prior_start, prior_end


def combine(*expressions):
    kept = [item for item in expressions if item]
    if not kept:
        return None
    if len(kept) == 1:
        return kept[0]
    return {"andGroup": {"expressions": kept}}


def prefix_filter(prefixes):
    expressions = [
        {
            "filter": {
                "fieldName": "landingPagePlusQueryString",
                "stringFilter": {"matchType": "BEGINS_WITH", "value": prefix},
            }
        }
        for prefix in prefixes
    ]
    if len(expressions) == 1:
        return expressions[0]
    return {"orGroup": {"expressions": expressions}}


def event_filter(event):
    return {
        "filter": {
            "fieldName": "eventName",
            "stringFilter": {"matchType": "EXACT", "value": event},
        }
    }


def choose_event(property_id, headers):
    key = f"organiq:ga4-event:{property_id}"
    saved = cache.get(key)
    if saved:
        return saved
    payload = run_report(
        property_id,
        headers,
        {
            "dateRanges": [{"startDate": "28daysAgo", "endDate": "yesterday"}],
            "dimensions": [{"name": "eventName"}],
            "metrics": [{"name": "eventCount"}],
            "dimensionFilter": {
                "filter": {
                    "fieldName": "eventName",
                    "stringFilter": {
                        "matchType": "CONTAINS",
                        "value": "apply",
                        "caseSensitive": False,
                    },
                }
            },
            "orderBys": [{"metric": {"metricName": "eventCount"}, "desc": True}],
            "limit": 25,
        },
    )
    names = [
        row["dimensionValues"][0]["value"]
        for row in payload.get("rows") or []
        if row.get("dimensionValues")
    ]
    chosen = ""
    for name in names:
        lowered = name.lower()
        if "start" in lowered or "testing" in lowered:
            continue
        if re.search(r"job_apply|application|apply", lowered):
            chosen = name
            break
    if chosen:
        cache.set(key, chosen, 86400)
    return chosen


def measure(property_id, headers, dates, event, prefixes=()):
    page_filter = prefix_filter(prefixes) if prefixes else None
    sessions = paired(
        run_report(
            property_id,
            headers,
            {
                "dateRanges": dates,
                "metrics": [{"name": "sessions"}],
                "dimensionFilter": combine(ORGANIC, page_filter),
            },
        )
    )
    applications = (None, None)
    if event:
        applications = paired(
            run_report(
                property_id,
                headers,
                {
                    "dateRanges": dates,
                    "metrics": [{"name": "eventCount"}],
                    "dimensionFilter": combine(
                        ORGANIC, event_filter(event), page_filter
                    ),
                },
            )
        )
    return {
        "sessions": sessions[0],
        "previous_sessions": sessions[1],
        "sessions_change": change(*sessions),
        "applications": applications[0],
        "previous_applications": applications[1],
        "applications_change": change(*applications)
        if applications[0] is not None
        else None,
        "per_session": rate(applications[0], sessions[0])
        if applications[0] is not None
        else None,
    }


def organic_applications(prop, start, end):
    identifier = property_id(prop)
    if not identifier:
        return {
            "connected": False,
            "detail": "No Google Analytics property is configured for this site.",
        }
    signature = f"organiq:ga4:{prop.pk}:{identifier}:{start}:{end}:{prop.generation}"
    saved = cache.get(signature)
    if saved is not None:
        return saved
    headers = ga4_token(prop.credential or "default")
    dates, prior_start, prior_end = ranges(start, end)
    event = choose_event(identifier, headers)
    total = measure(identifier, headers, dates, event)
    sections = []
    for section in latest_sections(prop):
        prefixes = path_prefixes(section)
        if not prefixes:
            continue
        row = measure(identifier, headers, dates, event, prefixes)
        sections.append({"name": section.name, **row})
    payload = {
        "connected": True,
        "property_id": identifier,
        "event": event or None,
        "start": start.isoformat(),
        "end": end.isoformat(),
        "prior_start": prior_start.isoformat(),
        "prior_end": prior_end.isoformat(),
        **total,
        "sections": sections,
        "detail": ""
        if event
        else "No application event containing “apply” was found. Sessions are shown without application counts.",
    }
    cache.set(signature, payload, 900)
    return payload
