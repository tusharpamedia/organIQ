"""Deterministic reports. Ratios and positions are recomputed from additive totals."""

import hashlib
import json
import logging
import statistics
import threading
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from django.core.cache import cache
from django.db import close_old_connections
from django.db.models import Max, Q, Sum

from . import explore
from .models import (
    Annotation,
    Fact,
    Market,
    Partition,
    PreparedReport,
    Property,
    Section,
)

log = logging.getLogger(__name__)

CACHE = "organiq:v3:"

MEASURES = {"c": Sum("clicks"), "i": Sum("impressions"), "p": Sum("position_sum")}
METHOD = (
    "Score (0–100) = 40 × recoverable fraction of peer CTR + 35 × min(impressions / 1,000, 1) "
    "+ 25 × proximity to page one. Proximity is 1 at position 10 and falls linearly to 0 at a distance of 20. "
    "Peers are other queries or pages in the same position band (1–3, 4–10, 11–20, 21+), "
    "with at least 100 combined impressions. A missing benchmark earns no CTR-gap points."
)


def default_filters(prop, search_type=None):
    search_type = search_type or (prop.search_types or ["web"])[0]
    cache_key = f"organiq:last-day:{prop.pk}:{prop.generation}:{search_type}"
    last = cache.get(cache_key)
    if last is None:
        last = Partition.objects.filter(prop=prop, search_type=search_type).aggregate(
            last=Max("day")
        )["last"]
        if last:
            cache.set(cache_key, last, 900)
    last = last or datetime.now(ZoneInfo("America/Los_Angeles")).date() - timedelta(
        days=1
    )
    return {
        "start": last - timedelta(days=6),
        "end": last,
        "comparison": "previous",
        "search_type": search_type,
        "brand": "all",
        "country": "",
        "device": "",
        "keyword": "",
        "landing": "",
        "offset": 0,
        "limit": 25,
        "priority": "",
        "effort": "",
        "category": "",
        "impact": "",
        "play": "",
        "lift": 1.0,
        "ranks": 0,
    }


def metrics(c, i, p):
    if c is None:
        return {"clicks": None, "impressions": None, "ctr": None, "position": None}
    return {
        "clicks": c,
        "impressions": i,
        "ctr": round(100 * c / i, 3) if i else None,
        "position": round(p / i, 3) if i else None,
    }


def measured(row):
    return metrics(row["c"], row["i"], row["p"])


def band(position):
    if position <= 3:
        return 0
    if position <= 10:
        return 1
    if position <= 20:
        return 2
    return 3


def as_date(value):
    if isinstance(value, str):
        return datetime.fromisoformat(value).date()
    return value


def range_pair(f):
    start, end = as_date(f["start"]), as_date(f["end"])
    length = (end - start).days + 1
    shift = timedelta(days=364 if f["comparison"] == "year" else length)
    return (start, end), (start - shift, end - shift)


def comparison_windows(f):
    period, prior = range_pair(f)
    if f["comparison"] == "custom":
        return [(as_date(f["compare_start"]), as_date(f["compare_end"]))]
    if f["comparison"] != "weekday":
        return [prior]
    stride = timedelta(weeks=((period[1] - period[0]).days // 7 + 1))
    return [(period[0] - stride * i, period[1] - stride * i) for i in range(1, 5)]


def window_days(windows):
    return sum((end - start).days + 1 for start, end in windows)


def latest_sections(prop):
    chosen = {}
    for section in Section.objects.filter(prop=prop).order_by("name", "-version"):
        chosen.setdefault(section.name, section)
    return list(chosen.values())


def baseline_view(prop, f, comparison, detail):
    """One comparison for the same dates, without changing the selected filter."""
    probe = {**f, "comparison": comparison}
    period, _ = range_pair(probe)
    prior = comparison_windows(probe)
    days = (period[1] - period[0]).days + 1
    covered = coverage(prop, probe, period)
    baseline_days = coverage(prop, probe, prior)
    comparable = covered == days and baseline_days == window_days(prior)
    total = overview_data(scoped(prop, probe, period, detail), covered)
    baseline = (
        overview_data(scoped(prop, probe, prior, detail), baseline_days)
        if comparable
        else None
    )
    if baseline and len(prior) > 1:
        for key in ("clicks", "impressions"):
            baseline[key] /= len(prior)
    changes = {
        k: round(total[k] - baseline[k], 3)
        if baseline and total[k] is not None and baseline[k] is not None
        else None
        for k in total
    }
    return {
        "comparison": comparison,
        "label": (
            "vs previous period"
            if comparison == "previous"
            else "vs 4-week weekday average"
        ),
        "comparable": comparable,
        "windows": [[str(a), str(b)] for a, b in prior],
        "changes": changes,
    }


TREND_DAYS = 96  # 90 charted days plus six that seed the seven-day average


def section_trends(prop, f, end):
    """Daily clicks for each saved section over the 96 days ending on end."""
    start = end - timedelta(days=TREND_DAYS - 1)
    trends = []
    for section in latest_sections(prop):
        rows = (
            scoped(prop, {**f, "section": section.pk}, (start, end), True)
            .values("partition__day")
            .annotate(c=Sum("clicks"))
        )
        by_day = {row["partition__day"]: row["c"] for row in rows}
        trends.append(
            {
                "id": section.pk,
                "name": section.name,
                "points": [
                    {
                        "date": (start + timedelta(days=step)).isoformat(),
                        "clicks": by_day.get(start + timedelta(days=step)),
                    }
                    for step in range(TREND_DAYS)
                ],
            }
        )
    return trends


def date_predicate(periods, field):
    windows = periods if isinstance(periods, list) else [periods]
    result = Q()
    for window in windows:
        result |= Q(**{field + "__range": window})
    return result


def section_predicate(section):
    result = Q()
    while section:
        if section.kind == "prefix":
            result &= Q(page__startswith=section.definition)
        elif section.kind == "regex":
            result &= Q(page__regex=section.definition)
        else:
            result &= Q(page__in=section.definition.splitlines())
        section = section.parent
    return result


def scoped(prop, f, period, detail):
    qs = Fact.objects.filter(
        date_predicate(period, "partition__day"),
        partition__prop=prop,
        partition__search_type=f["search_type"],
        detail=detail,
    )
    if f.get("section"):
        section = Section.objects.get(prop=prop, pk=f["section"])
        qs = qs.filter(section_predicate(section))
    for key in ("country", "device"):
        if f[key]:
            qs = qs.filter(**{key: f[key]})
    if f["keyword"]:
        qs = qs.filter(keyword__icontains=f["keyword"])
    if f["landing"]:
        qs = qs.filter(page__icontains=f["landing"])
    if f["brand"] != "all":
        if not prop.brand:
            return qs.none()
        qs = (
            qs.filter(keyword__icontains=prop.brand)
            if f["brand"] == "branded"
            else qs.exclude(keyword__icontains=prop.brand)
        )
    return qs


def paged(rows, f):
    return {"count": len(rows), "rows": rows[f["offset"] : f["offset"] + f["limit"]]}


def coverage(prop, f, period):
    return Partition.objects.filter(
        date_predicate(period, "day"), prop=prop, search_type=f["search_type"]
    ).count()


def overview_data(qs, days):
    data = qs.aggregate(**MEASURES)
    return measured(data) if data["c"] is not None or days == 0 else metrics(0, 0, 0)


def market_data(prop, f):
    records = list(Market.objects.filter(prop=prop).order_by("-captured")[:2])
    record = records[0] if records else None
    if not record:
        return {"captured": None, "regions": [], "period": None, "matches": []}
    payload = record.payload
    regions = []
    for r in [payload["pan_india"], *(payload.get("by_geo") or [])]:
        entities = [
            {
                k: e.get(k)
                for k in (
                    "name",
                    "tagged_volume",
                    "share_pct",
                    "keyword_used",
                    "is_brand",
                )
            }
            for e in r.get("entities", [])
        ]
        regions.append(
            {
                "name": r.get("city") or "India",
                "entities": entities,
                "quality": r.get("data_quality"),
                "total": r.get("total_search_volume"),
            }
        )
    matches = []
    if (
        f["country"] in ("", "ind")
        and f["search_type"] == "web"
        and not f["device"]
        and not f.get("section")
        and not f["landing"]
        and not payload.get("use_similar_keywords")
    ):
        observed = scoped(prop, {**f, "country": "ind"}, (f["start"], f["end"]), True)
        seeds = {
            e["keyword_used"].lower()
            for e in regions[0]["entities"]
            if isinstance(e["keyword_used"], str)
        }
        from django.db.models.functions import Lower

        observed_rows = {
            r["seed"]: r
            for r in observed.annotate(seed=Lower("keyword"))
            .filter(seed__in=seeds)
            .values("seed")
            .annotate(**MEASURES)
        }
        for e in regions[0]["entities"]:
            seed = e["keyword_used"]
            if not seed or not isinstance(seed, str) or e["tagged_volume"] is None:
                continue
            if f["keyword"].casefold() not in seed.casefold():
                continue
            if f["brand"] != "all" and (
                not prop.brand
                or (prop.brand.casefold() in seed.casefold())
                != (f["brand"] == "branded")
            ):
                continue
            row = observed_rows.get(seed.lower(), {"c": None, "i": None, "p": None})
            matches.append(
                {"keyword": seed, "demand": e["tagged_volume"], **measured(row)}
            )
    changes = []
    earlier = None
    if len(records) == 2:
        old = records[1].payload
        compatible = all(
            old.get(k) == payload.get(k)
            for k in (
                "brand_name",
                "product_type",
                "data_period",
                "methodology",
                "use_similar_keywords",
                "volume_method",
            )
        )
        old_entities = {
            e.get("name"): e for e in old.get("pan_india", {}).get("entities", [])
        }
        new_names = {e["name"] for e in regions[0]["entities"]}
        if compatible and new_names == set(old_entities):
            earlier = records[1].captured
            for e in regions[0]["entities"]:
                e["previous_share"] = old_entities[e["name"]].get("share_pct")
                e["previous_volume"] = old_entities[e["name"]].get("tagged_volume")
        if compatible and payload.get("data_period") and new_names == set(old_entities):
            for e in regions[0]["entities"]:
                previous = old_entities[e["name"]]
                a, b = previous.get("tagged_volume"), e["tagged_volume"]
                if (
                    a
                    and b is not None
                    and previous.get("keyword_used") == e["keyword_used"]
                    and abs(b - a) >= 0.15 * a
                ):
                    changes.append(
                        {
                            "title": "Market demand estimate changed",
                            "evidence": f"{e['name']}: estimated volume moved from {a:,} to {b:,} between comparable snapshots.",
                            "action": "Check whether your Indian search visibility moved in the same direction.",
                        }
                    )
    return {
        "changes": changes,
        "captured": record.captured,
        "previous_captured": earlier,
        "seed": payload.get("search_seed_used"),
        "regions": regions,
        "period": payload.get("data_period"),
        "status": payload.get("status"),
        "matches": matches,
        "category": prop.category,
    }


def intentions(term):
    words = set(term.lower().split())
    for label, tokens in [
        ("Transactional", {"buy", "price", "order", "coupon"}),
        ("Commercial", {"best", "vs", "review", "reviews"}),
        ("Informational", {"how", "why", "when", "what", "guide"}),
    ]:
        if words & tokens:
            return label
    return "Unclassified"


def ranked(current, previous, field, comparable, divisor=1, stats=None):
    now = {r[field]: r for r in current.values(field).annotate(**MEASURES)}
    before = (
        {r[field]: r for r in previous.values(field).annotate(**MEASURES)}
        if comparable
        else {}
    )
    if stats is not None:
        seen = sum(r["i"] for r in before.values())
        stats.update(
            previous_rows=len(before),
            previous_page_one=round(
                100
                * sum(r["i"] for r in before.values() if r["i"] and r["p"] / r["i"] <= 10)
                / seen,
                2,
            )
            if seen
            else None,
        )
    peers = [[0, 0] for _ in range(4)]
    for r in now.values():
        if r["i"]:
            bucket = peers[band(r["p"] / r["i"])]
            bucket[0] += r["c"]
            bucket[1] += r["i"]
    rows = []
    for name, r in now.items():
        m = measured(r)
        old = measured(before[name]) if name in before else None
        if old and divisor > 1:
            old["clicks"] /= divisor
            old["impressions"] /= divisor
        pos = m["position"]
        delta = m["clicks"] - old["clicks"] if old else None
        move = (
            round(old["position"] - pos, 2) if old and pos and old["position"] else None
        )
        peer = None
        if pos:
            pc, pi = peers[band(pos)]
            if pi - r["i"] >= 100:
                peer = 100 * (pc - r["c"]) / (pi - r["i"])
        gap = max(0, (peer or 0) - (m["ctr"] or 0))
        gain = round(r["i"] * gap / 100) if peer is not None else None
        score = round(
            40 * (gap / peer if peer else 0)
            + 35 * min(r["i"] / 1000, 1)
            + 25 * max(0, 1 - abs((pos or 100) - 10) / 20)
        )
        rows.append(
            {
                "name": name,
                **m,
                "delta": delta,
                "rank_change": move,
                "peer_ctr": round(peer, 2) if peer is not None else None,
                "gain": gain,
                "score": score,
                "intent": intentions(name) if field == "keyword" else None,
                "baseline": old["clicks"] if old else None,
                "prev_impressions": old["impressions"] if old else None,
                "prev_ctr": old["ctr"] if old else None,
                "prev_position": old["position"] if old else None,
            }
        )
    return sorted(rows, key=lambda r: (-r["score"], -r["impressions"], r["name"]))


PLAYS = {
    "Improve the search snippet": "Lift CTR",
    "Bring a near-page-one result into contention": "Page 2 to page 1",
    "Investigate a traffic decline": "Protect",
    "Review competing landing pages": "Consolidate",
    "Review a market seed with limited observed visibility": "Market demand",
}
FACT_KEYS = (
    "clicks",
    "impressions",
    "ctr",
    "position",
    "peer_ctr",
    "delta",
    "prev_position",
    "prev_ctr",
    "prev_impressions",
)


def actions(keywords, pages, links, mkt):
    result = []

    def add(
        title,
        evidence,
        action,
        cat,
        effort,
        confidence,
        gain,
        score,
        term="",
        page="",
        row=None,
    ):
        result.append(
            {
                "play": PLAYS[title],
                "facts": {k: row.get(k) for k in FACT_KEYS} if row else None,
                "title": title,
                "evidence": evidence,
                "action": action,
                "category": cat,
                "effort": effort,
                "confidence": confidence,
                "impact": gain,
                "score": score,
                "priority": "High"
                if score >= 70
                else "Medium"
                if score >= 40
                else "Low",
                "keyword": term,
                "page": page,
            }
        )

    for group, kind in ((keywords, "Keyword"), (pages, "Content")):
        for r in group:
            name = r["name"]
            term, page = (
                (name, links.get(name, [""])[0]) if kind == "Keyword" else ("", name)
            )
            if r["gain"] and r["impressions"] >= 100:
                add(
                    "Improve the search snippet",
                    f"{r['impressions']:,} impressions at {r['ctr']}% CTR. Position-band peers achieved {r['peer_ctr']}%.",
                    "Review the result title and description against the search intent, then measure CTR.",
                    kind,
                    "Low",
                    "Medium",
                    r["gain"],
                    r["score"],
                    term,
                    page,
                    r,
                )
            elif r["position"] and 10 < r["position"] <= 20 and r["impressions"] >= 50:
                add(
                    "Bring a near-page-one result into contention",
                    f"Average position {r['position']:.1f} across {r['impressions']:,} impressions.",
                    "Compare competing pages, improve the answer and add relevant internal links.",
                    kind,
                    "Medium",
                    "Medium",
                    None,
                    r["score"],
                    term,
                    page,
                    r,
                )
            if (
                r["delta"] is not None
                and r["delta"] <= -10
                and -r["delta"] >= 0.2 * r["baseline"]
            ):
                add(
                    "Investigate a traffic decline",
                    f"{-r['delta']:,} fewer observed clicks than the comparison period.",
                    "Check changes in demand, ranking, and page availability before refreshing the content.",
                    kind,
                    "Medium",
                    "Medium",
                    None,
                    min(95, 40 + abs(r["delta"])),
                    term,
                    page,
                    r,
                )
    for term, urls in links.items():
        if len(urls) >= 2:
            add(
                "Review competing landing pages",
                f"At least two pages each recorded 20 or more impressions for this query. Second page: {urls[1]}",
                "Compare intent and internal links before considering consolidation.",
                "Overlap",
                "Medium",
                "Low",
                None,
                50,
                term,
                urls[0],
            )
    for match in mkt.get("matches", []):
        if match["demand"] > 0 and (
            match["impressions"] is None
            or (match["position"] is not None and match["position"] > 10)
        ):
            add(
                "Review a market seed with limited observed visibility",
                f"{match['demand']:,} estimated searches in India in the provider snapshot. "
                + (
                    "No exact query row reported."
                    if match["impressions"] is None
                    else f"Observed position {match['position']:.1f}."
                ),
                "Inspect the Indian results and evaluate whether a dedicated page fits the search intent.",
                "Market",
                "High",
                "Low",
                None,
                50,
                match["keyword"],
            )
    return sorted(
        result,
        key=lambda r: (
            -r["score"],
            -(r["impact"] or 0),
            r["title"],
            r["keyword"],
            r["page"],
        ),
    )


def alerts_for(trend, comparisons, selected):
    alerts = []
    values = [p["clicks"] for p in trend]
    if len(values) >= 15 and all(v is not None for v in values[-15:]):
        history = values[-15:-1]
        mean = statistics.mean(history)
        threshold = max(5, 3 * statistics.pstdev(history))
        if abs(values[-1] - mean) > threshold:
            alerts.append(
                {
                    "title": "Daily clicks outside the recent range",
                    "evidence": f"Latest day: {values[-1]} clicks; 14-day mean: {mean:.1f}.",
                    "action": "Inspect queries and devices for the source of the change.",
                }
            )
    if comparisons:
        for key, label, threshold in [
            ("position", "Average position changed", 2),
            ("ctr", "Click-through rate changed", 1),
        ]:
            if comparisons[key] is not None and abs(comparisons[key]) >= threshold:
                alerts.append(
                    {
                        "title": label,
                        "evidence": f"Period difference: {comparisons[key]:+.2f} "
                        + ("positions." if key == "position" else "percentage points."),
                        "action": "Review the keyword and landing-page breakdown to identify contributing results.",
                    }
                )
    alerts.extend(
        a
        for a in selected
        if a["title"] == "Investigate a traffic decline" or a["category"] == "Market"
    )
    return alerts


def build_report(prop, f, module):
    period, _ = range_pair(f)
    prior = comparison_windows(f)
    days = (period[1] - period[0]).days + 1
    n = coverage(prop, f, period)
    b = coverage(prop, f, prior) if f["comparison"] != "none" else 0
    comparable = (
        n == days
        and b == window_days(prior)
        and f["comparison"] != "none"
    )
    detail = bool(
        f.get("section") or f["keyword"] or f["landing"] or f["brand"] != "all"
    )
    now = scoped(prop, f, period, detail)
    previous = scoped(prop, f, prior, detail)
    total = overview_data(now, n)
    baseline = overview_data(previous, b) if comparable else None
    if baseline and len(prior) > 1:
        for key in ("clicks", "impressions"):
            baseline[key] /= len(prior)
    diffs = {
        k: round(total[k] - baseline[k], 3)
        if baseline and total[k] is not None and baseline[k] is not None
        else None
        for k in total
    }
    result = {
        "start": str(period[0]),
        "end": str(period[1]),
        "prior_start": str(prior[-1][0]),
        "comparison_windows": [[str(a), str(b)] for a, b in prior]
        if f["comparison"] != "none"
        else [],
        "prior_end": str(prior[0][1]),
        "days": days,
        "coverage": n,
        "baseline_coverage": b,
        "comparable": comparable,
        "detail": detail,
        "metrics": total,
        "changes": diffs,
        "method": METHOD,
    }
    parts = Partition.objects.filter(
        prop=prop, search_type=f["search_type"], day__range=period
    )
    flags = dict(parts.values_list("day", "preliminary"))
    covered = set(flags)
    daily = {
        r["partition__day"]: measured(r)
        for r in now.values("partition__day").annotate(**MEASURES)
    }
    trend = []
    for step in range(days):
        day = period[0] + timedelta(days=step)
        fallback = metrics(0, 0, 0) if day in covered else metrics(None, None, None)
        trend.append(
            {
                "date": day.isoformat(),
                **daily.get(day, fallback),
                "preliminary": flags.get(day, False),
            }
        )
    result.update(
        trend=trend,
        truncated=parts.filter(truncated=True).exists(),
        preliminary_days=sorted(d.isoformat() for d, p in flags.items() if p),
    )
    current_detail = scoped(prop, f, period, True)
    previous_detail = scoped(prop, f, prior, True)
    mkt = (
        market_data(prop, f)
        if module in ("market", "opportunities", "alerts", "overview")
        else {}
    )
    if module == "market":
        return {**result, "market": mkt}
    stats = {}
    keywords = (
        ranked(
            current_detail, previous_detail, "keyword", comparable, len(prior), stats
        )
        if module != "pages"
        else []
    )
    pages = (
        ranked(current_detail, previous_detail, "page", comparable, len(prior))
        if module not in ("keywords", "forecast")
        else []
    )
    if module == "keywords":
        shared = {**f, "offset": 0, "limit": 0}
        summary = cache.get_or_set(
            CACHE + "kw:" + report_signature(prop, shared, "keywords"),
            lambda: explore.keyword_summary(
                prop, f, keywords, stats, period, scoped, n == days
            ),
            900,
        )
        return {**result, **paged(keywords, f), "summary": summary}
    if module == "pages":
        return {**result, **paged(pages, f)}
    if module == "forecast":
        ctr = total["ctr"]
        delta = (
            round(total["impressions"] * min(f["lift"], 100 - ctr) / 100)
            if ctr is not None
            else None
        )
        buckets = [[0, 0] for _ in range(4)]
        for r in keywords:
            if r["position"]:
                bucket = buckets[band(r["position"])]
                bucket[0] += r["clicks"]
                bucket[1] += r["impressions"]
        gains = []
        for r in keywords:
            if not r["position"]:
                continue
            target = band(max(1, r["position"] - f["ranks"]))
            c, i = buckets[target]
            if target != band(r["position"]) and i >= 100:
                gains.append(max(0, r["impressions"] * c / i - r["clicks"]))
        weekly = [r["clicks"] for r in trend[-28:]]
        projection = None
        if len(weekly) == 28 and all(v is not None for v in weekly) and sum(weekly) > 0:
            projection = round(sum(weekly) / 4)
        return {
            **result,
            "ctr_gain": delta,
            "rank_gain": round(sum(gains)) if gains or (not f["ranks"] and n) else None,
            "rank_eligible": len(gains),
            "weekly_projection": projection,
        }
    grouped = (
        current_detail.values("keyword", "page")
        .annotate(i=Sum("impressions"))
        .filter(i__gte=20)
        .order_by("keyword", "-i", "page")
    )
    links = {}
    for r in grouped.iterator():
        urls = links.setdefault(r["keyword"], [])
        if len(urls) < 2:
            urls.append(r["page"])
    selected = actions(keywords, pages, links, mkt if n and n == days else {})
    alerts = alerts_for(trend, diffs, selected) + mkt.get("changes", [])
    for row in keywords:
        if (
            row["rank_change"] is not None
            and abs(row["rank_change"]) >= 3
            and row["impressions"] >= 100
        ):
            alerts.append(
                {
                    "title": "Keyword ranking changed",
                    "keyword": row["name"],
                    "evidence": f"Average position moved {abs(row['rank_change']):.1f} places "
                    + ("up" if row["rank_change"] > 0 else "down")
                    + f" to {row['position']:.1f}.",
                    "action": "Inspect the landing page and compare the current search results.",
                }
            )
        if (
            row["delta"] is not None
            and row["delta"] >= 20
            and row["delta"] >= max(10, row["baseline"] or 0)
        ):
            alerts.append(
                {
                    "title": "Growing search query",
                    "keyword": row["name"],
                    "evidence": f"{row['clicks']:,} observed clicks, up {row['delta']:,} against the comparison period.",
                    "action": "Check that the landing page answers this growing query and remains easy to find.",
                }
            )
    if module == "alerts":
        return {**result, **paged(alerts, f)}
    if module == "opportunities":
        plays = {}
        for a in selected:
            plays[a["play"]] = plays.get(a["play"], 0) + 1
        curve = [[0, 0] for _ in range(10)]
        for r in keywords:
            if r["position"] and r["position"] < 10.5 and r["impressions"]:
                slot = curve[max(1, round(r["position"])) - 1]
                slot[0] += r["clicks"]
                slot[1] += r["impressions"]
        rates = [round(100 * c / i, 2) if i >= 100 else None for c, i in curve]
        outliers = sorted(
            (
                {
                    "name": r["name"],
                    "position": r["position"],
                    "ctr": r["ctr"],
                    "expected": rates[max(1, round(r["position"])) - 1],
                    "impressions": r["impressions"],
                }
                for r in keywords
                if r["position"]
                and r["position"] < 10.5
                and r["impressions"] >= 300
                and rates[max(1, round(r["position"])) - 1]
                and r["ctr"] < 0.6 * rates[max(1, round(r["position"])) - 1]
            ),
            key=lambda r: -r["impressions"] * (r["expected"] - r["ctr"]),
        )[:6]
        extra = {
            "summary": {
                "total": len(selected),
                "plays": plays,
                "sized": sum(1 for a in selected if a["impact"]),
                "impact": sum(a["impact"] or 0 for a in selected),
                "quick": sum(
                    1 for a in selected if a["effort"] == "Low" and a["impact"]
                ),
                "quick_impact": sum(
                    a["impact"] or 0 for a in selected if a["effort"] == "Low"
                ),
                "high": sum(1 for a in selected if a["priority"] == "High"),
            },
            "ctr_curve": rates,
            "outliers": outliers,
        }
        selected = [
            a
            for a in selected
            if all(
                not f[k] or f[k] == a[k]
                for k in ("priority", "effort", "category", "play")
            )
            and (
                not f["impact"]
                or (a["impact"] is not None and a["impact"] >= int(f["impact"]))
            )
        ]
        return {**result, **paged(selected, f), **extra}
    gaps = sum(r["gain"] or 0 for r in keywords)
    trends = section_trends(prop, f, period[1])
    declining = sorted(
        (p for p in pages if (p["delta"] or 0) < 0), key=lambda r: r["delta"]
    )[:5]
    return {
        **result,
        "drivers": explore.section_drivers(
            prop, f, period, prior, comparable, trends, scoped
        ),
        "losses": explore.explain_losses(prop, f, declining, links, prior, scoped),
        "gains": explore.explain_gains(
            prop,
            sorted(
                (p for p in pages if (p["delta"] or 0) > 0), key=lambda r: -r["delta"]
            )[:5],
        ),
        "actions": selected[:4],
        "alert_count": len(alerts),
        "action_count": len(selected),
        "baselines": [
            baseline_view(prop, f, kind, detail)
            for kind in ("previous", "weekday")
        ],
        "section_trends": trends,
        "trend_markers": [
            {
                "id": row["id"],
                "day": row["day"].isoformat(),
                "title": row["title"],
                "kind": row["kind"],
            }
            for row in Annotation.objects.filter(
                prop=prop,
                day__range=(period[1] - timedelta(days=89), period[1]),
            )
            .exclude(kind__in=explore.HIDDEN_KINDS)
            .order_by("day")
            .values("id", "day", "title", "kind")
        ],
        "estimated_clicks": gaps
        if any(r["peer_ctr"] is not None for r in keywords)
        else None,
        "top_pages": sorted(
            (p for p in pages if p["clicks"]), key=lambda r: -r["clicks"]
        )[:5],
        "declining_pages": declining,
    }


REPORT_MODULES = (
    "overview",
    "keywords",
    "pages",
    "market",
    "opportunities",
    "forecast",
    "alerts",
)


def report_signature(prop, f, module):
    signature = json.dumps(
        [prop.pk, prop.generation, module, f], default=str, sort_keys=True
    )
    return hashlib.sha256(signature.encode()).hexdigest()


def cached_report(prop, f, module, stale=False):
    """The report for these filters, from the cache, the saved copy, or a build.

    With stale on, a saved default report that predates the latest data is
    returned as it is, marked stale, while a background thread prepares the
    current one. A dashboard request then never waits for a full build.
    """
    signature = report_signature(prop, f, module)
    key = CACHE + signature
    report = cache.get(key)
    if report is not None:
        return report
    if f == default_filters(prop):
        saved = (
            PreparedReport.objects.filter(prop=prop, module=module)
            .values_list("signature", "payload")
            .first()
        )
        if saved and saved[0] == signature:
            cache.set(key, saved[1], 900)
            return saved[1]
        if saved and stale:
            prepare_in_background(prop.pk)
            return {**saved[1], "stale": True}
    report = build_report(prop, f, module)
    cache.set(key, report, 900)
    return report


def prepare_in_background(prop_id):
    """Prepare the default reports off the request, one run at a time."""
    lock = f"organiq:preparing:{prop_id}"
    if not cache.add(lock, 1, 3600):
        return

    def work():
        close_old_connections()
        try:
            prepare_reports(Property.objects.get(pk=prop_id))
        except Exception:
            log.exception("Preparing reports failed for property %s", prop_id)
        finally:
            cache.delete(lock)
            close_old_connections()

    threading.Thread(target=work, daemon=True).start()


def prepare_reports(prop):
    """Save the default reports. Runs again if the data moved while it worked."""
    for _ in range(3):
        built = prop.generation
        prepare_once(prop)
        prop.refresh_from_db(fields=["generation"])
        if prop.generation == built:
            break


def prepare_once(prop):
    f = default_filters(prop)
    for module in REPORT_MODULES:
        signature = report_signature(prop, f, module)
        payload = build_report(prop, f, module)
        PreparedReport.objects.update_or_create(
            prop=prop,
            module=module,
            defaults={"signature": signature, "payload": payload},
        )
        cache.set(CACHE + signature, payload, 900)
    for section in latest_sections(prop):
        scope = {**f, "section": section.pk}
        PreparedReport.objects.update_or_create(
            prop=prop,
            module=f"section-{section.pk}",
            defaults={
                "signature": report_signature(prop, scope, "section"),
                "payload": explore.section_view(prop, scope, section, scoped, coverage),
            },
        )
