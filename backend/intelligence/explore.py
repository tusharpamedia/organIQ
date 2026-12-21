"""Breakdowns behind the daily view: change drivers, query phrases and section health."""

import re
from datetime import timedelta

from django.db.models import Case, IntegerField, Sum, Value, When

from .models import Annotation, Partition, Section

MEASURES = {"c": Sum("clicks"), "i": Sum("impressions"), "p": Sum("position_sum")}
STOPWORDS = frozenset(
    "a an and at by for from in is me near of on or the to with".split()
)
NOISE = 0.05  # A weekly move inside five percent is treated as normal variation.
RANK_MOVE = 1.0  # Average position must move a full place to count as a ranking change.
PHRASES = 8
HIDDEN_KINDS = ("rule", "learning", "proposal")


def blocks(end, days, count):
    """Consecutive windows of the same length, newest first."""
    span = timedelta(days=days)
    return [
        (end - span * (step + 1) + timedelta(days=1), end - span * step)
        for step in range(count)
    ]


def block_index(windows):
    return Case(
        *[
            When(partition__day__range=window, then=Value(index))
            for index, window in enumerate(windows)
        ],
        output_field=IntegerField(),
    )


def split_change(now, before, divisor=1):
    """Split a click change into searches, rankings and click-through rate.

    Only queries reported in both periods can be attributed. For each one the
    change is exactly impressions moved at the average rate plus rate moved at
    the average impressions. Either part counts as a ranking effect when the
    average position moved a full place in the same direction.
    """
    parts = {"demand": 0.0, "rankings": 0.0, "ctr": 0.0}
    matched = 0
    for name, new in now.items():
        old = before.get(name)
        if not old or not new["i"] or not old["i"]:
            continue
        old_i, old_c = old["i"] / divisor, old["c"] / divisor
        old_rate, new_rate = old_c / old_i, new["c"] / new["i"]
        exposure = (new["i"] - old_i) * (old_rate + new_rate) / 2
        rate = (new_rate - old_rate) * (old_i + new["i"]) / 2
        move = new["p"] / new["i"] - old["p"] / old["i"]
        slipped = move >= RANK_MOVE
        climbed = move <= -RANK_MOVE
        for amount, fallback in ((exposure, "demand"), (rate, "ctr")):
            ranking = (slipped and amount < 0) or (climbed and amount > 0)
            parts["rankings" if ranking else fallback] += amount
        matched += 1
    return {**{k: round(v, 1) for k, v in parts.items()}, "matched": matched}


def streak(weekly):
    """Consecutive falls, newest first. Stops at the first gap or rise."""
    count = 0
    for newer, older in zip(weekly, weekly[1:]):
        if newer is None or older is None or newer >= older:
            break
        count += 1
    return count


def verdict(change, base, falls):
    if change is None or not base:
        return "No comparison"
    share = change / base
    if abs(share) < NOISE:
        return "Normal noise"
    if share > 0:
        return "Growing"
    if falls >= 3:
        return f"Sustained decline · {falls} wks"
    return "Early decline" if falls == 2 else "Down this period"


def section_matcher(sections):
    """Return a function naming the first saved section a URL belongs to."""
    rules = []
    for section in sections:
        if section.parent_id:
            continue
        if section.kind == "prefix":
            rules.append((section.name, section.definition, None, None))
        elif section.kind == "regex":
            try:
                rules.append((section.name, None, re.compile(section.definition), None))
            except re.error:
                continue
        else:
            rules.append(
                (section.name, None, None, frozenset(section.definition.splitlines()))
            )

    def match(url):
        for name, prefix, pattern, members in rules:
            if (
                (prefix and url.startswith(prefix))
                or (pattern and pattern.search(url))
                or (members and url in members)
            ):
                return name
        return ""

    return match


def weekly_clicks(points, days, count=6):
    """Sum a daily series into windows of `days`, newest first."""
    values = [point["clicks"] for point in points]
    result = []
    for step in range(count):
        stop = len(values) - step * days
        window = values[max(0, stop - days) : stop]
        if len(window) < days or any(v is None for v in window):
            result.append(None)
        else:
            result.append(sum(window))
    return result


def section_drivers(prop, f, period, prior, comparable, trends, scoped):
    """Per-section click change with its estimated causes."""
    days = (period[1] - period[0]).days + 1
    series = {row["id"]: row["points"] for row in trends}
    rows = []
    for section in Section.objects.filter(pk__in=list(series)):
        scope = {**f, "section": section.pk}
        now = {
            r["keyword"]: r
            for r in scoped(prop, scope, period, True)
            .values("keyword")
            .annotate(**MEASURES)
        }
        clicks = sum(r["c"] for r in now.values())
        change = split = base = None
        if comparable:
            before = {
                r["keyword"]: r
                for r in scoped(prop, scope, prior, True)
                .values("keyword")
                .annotate(**MEASURES)
            }
            base = sum(r["c"] for r in before.values()) / len(prior)
            change = round(clicks - base, 1)
            split = split_change(now, before, len(prior))
        weekly = weekly_clicks(series[section.pk], days)
        falls = streak(weekly)
        rows.append(
            {
                "id": section.pk,
                "name": section.name,
                "clicks": clicks,
                "change": change,
                "base": base,
                "falls": falls,
                "status": verdict(change, base, falls),
                "split": split,
            }
        )
    return sorted(rows, key=lambda r: -abs(r["change"] or 0))


def explain_losses(prop, f, pages, links, prior, scoped):
    """Name the likely cause and the next check for each declining page."""
    if not pages:
        return []
    section_of = section_matcher(Section.objects.filter(prop=prop).order_by("-version"))
    top = {}
    for row in (
        scoped(prop, f, prior, True)
        .filter(page__in=[p["name"] for p in pages])
        .values("page", "keyword")
        .annotate(c=Sum("clicks"))
        .order_by("page", "-c")
    ):
        top.setdefault(row["page"], row["keyword"])
    result = []
    for page in pages:
        query = top.get(page["name"], "")
        position, old_position = page["position"], page["prev_position"]
        seen, old_seen = page["impressions"], page["prev_impressions"]
        rate, old_rate = page["ctr"], page["prev_ctr"]
        slipped = (
            position is not None
            and old_position is not None
            and position - old_position >= RANK_MOVE
        )
        if len(links.get(query, [])) >= 2 and (
            slipped or (rate is not None and old_rate is not None and rate < old_rate)
        ):
            kind = "cannibalisation"
            cause = "Two URLs rank for its top query"
            check = "Decide which URL should own the query, then consolidate."
        elif slipped:
            kind = "rankings"
            cause = f"Rankings: position {old_position:.1f} → {position:.1f}"
            check = "Compare the live page with the results now ranking above it."
        elif old_seen and seen <= 0.9 * old_seen:
            kind = "demand"
            cause = (
                f"Fewer impressions at a steady position ({100 * (seen / old_seen - 1):+.0f}%)"
            )
            check = "Likely fewer searches. Re-check in 7 days before changing the page."
        elif rate is not None and old_rate is not None and rate < old_rate:
            kind = "ctr"
            cause = f"CTR fell, rank steady ({old_rate:.2f}% → {rate:.2f}%)"
            check = "Check the title, description and SERP features for its top query."
        else:
            kind = "mixed"
            cause = "No single cause in Search Console"
            check = "Review the queries this page lost in Keywords."
        result.append(
            {
                "name": page["name"],
                "section": section_of(page["name"]),
                "query": query,
                "delta": page["delta"],
                "clicks": page["clicks"],
                "kind": kind,
                "cause": cause,
                "check": check,
            }
        )
    return result


def explain_gains(prop, pages):
    """Name the likely cause for each page that gained clicks."""
    section_of = section_matcher(Section.objects.filter(prop=prop).order_by("-version"))
    result = []
    for page in pages:
        position, old_position = page["position"], page["prev_position"]
        seen, old_seen = page["impressions"], page["prev_impressions"]
        rate, old_rate = page["ctr"], page["prev_ctr"]
        if (
            position is not None
            and old_position is not None
            and old_position - position >= RANK_MOVE
        ):
            kind, cause = "rankings", "Higher rankings"
        elif old_seen and seen >= 1.1 * old_seen:
            kind, cause = "demand", "More searches"
        elif rate is not None and old_rate is not None and rate > old_rate:
            kind, cause = "ctr", "Higher CTR, same rank"
        elif not old_seen:
            kind, cause = "new", "New in search results"
        else:
            kind, cause = "mixed", "No single cause"
        result.append(
            {
                "name": page["name"],
                "section": section_of(page["name"]),
                "delta": page["delta"],
                "clicks": page["clicks"],
                "kind": kind,
                "cause": cause,
            }
        )
    return result


def is_brand(name, brand):
    """True for the brand name, including spaced spellings such as "found it"."""
    return bool(brand) and brand in name.lower().replace(" ", "")


def is_operator(name):
    return "site:" in name or len(name) > 80


def pick_phrases(rows, brand="", limit=PHRASES):
    """Choose the shared phrases that cover the most impressions.

    Words that appear in more than two of every five queries (for a job site,
    "jobs") say nothing about a group, so they cannot start or end a phrase.
    Longer phrases are preferred because they describe a narrower intent.
    """
    brand = brand.lower().replace(" ", "")
    rows = [
        r
        for r in sorted(rows, key=lambda r: -r["impressions"])[:3000]
        if not is_brand(r["name"], brand) and not is_operator(r["name"])
    ]
    tokens = {r["name"]: r["name"].lower().split() for r in rows}
    counts = {}
    for words in tokens.values():
        for word in set(words):
            counts[word] = counts.get(word, 0) + 1
    common = {w for w, n in counts.items() if n > 0.4 * max(1, len(rows))}
    generic = STOPWORDS | common
    remaining = {r["name"]: r["impressions"] for r in rows}
    chosen = []
    while remaining and len(chosen) < limit:
        weight, members = {}, {}
        for name, impressions in remaining.items():
            words = tokens[name]
            found = set()
            for size in (1, 2, 3):
                for start in range(len(words) - size + 1):
                    gram = words[start : start + size]
                    if gram[0] in generic or gram[-1] in generic:
                        continue
                    phrase = " ".join(gram)
                    if len(phrase) >= 5:
                        found.add((phrase, size))
            for phrase, size in found:
                weight[phrase] = weight.get(phrase, 0) + impressions * (0.4 + 0.6 * size)
                members[phrase] = members.get(phrase, 0) + 1
        # One query is not a group.
        weight = {phrase: w for phrase, w in weight.items() if members[phrase] >= 3}
        if not weight:
            break
        best = max(weight, key=lambda phrase: (weight[phrase], phrase))
        chosen.append(best)
        remaining = {n: i for n, i in remaining.items() if best not in n.lower()}
    return chosen


def phrase_rows(prop, f, phrases, end, days, count, scoped):
    """Clicks, impressions and position for each phrase across recent windows."""
    windows = blocks(end, days, count)
    span = (windows[-1][0], end)
    rows = []
    for phrase in phrases:
        scope = scoped(prop, {**f, "keyword": phrase}, span, True)
        series = {
            r["block"]: r
            for r in scope.annotate(block=block_index(windows))
            .values("block")
            .annotate(**MEASURES)
        }
        urls = {}
        for row in (
            scoped(prop, {**f, "keyword": phrase}, windows[0], True)
            .values("keyword", "page")
            .annotate(i=Sum("impressions"))
            .filter(i__gte=20)
        ):
            urls[row["keyword"]] = urls.get(row["keyword"], 0) + 1

        def at(index, key):
            row = series.get(index)
            if not row or not row["i"]:
                return None
            return row["p"] / row["i"] if key == "position" else row[key]

        rows.append(
            {
                "label": phrase,
                "clicks": [at(i, "c") for i in range(count)],
                "impressions": [at(i, "i") for i in range(count)],
                "position": [at(i, "position") for i in range(count)],
                "queries": len(urls),
                "urls_per_query": round(sum(urls.values()) / len(urls), 1)
                if urls
                else None,
            }
        )
    return rows


def keyword_summary(prop, f, rows, stats, period, scoped, complete):
    """Totals, phrase groups and movers for the Keywords page."""
    seen = sum(r["impressions"] for r in rows)
    clicks = sum(r["clicks"] for r in rows)
    brand = (prop.brand or "").lower().replace(" ", "")
    branded = sum(r["clicks"] for r in rows if is_brand(r["name"], brand))
    days = (period[1] - period[0]).days + 1
    count = 13 if days <= 7 else 4
    windows = blocks(period[1], days, count)
    span = (windows[-1][0], period[1])
    site = {
        r["block"]: r
        for r in scoped(prop, f, span, bool(f.get("section") or f["keyword"] or f["landing"] or f["brand"] != "all"))
        .annotate(block=block_index(windows))
        .values("block")
        .annotate(**MEASURES)
    }
    devices = [
        {
            "device": r["device"],
            "clicks": r["c"],
            "impressions": r["i"],
            "ctr": round(100 * r["c"] / r["i"], 2) if r["i"] else None,
            "position": round(r["p"] / r["i"], 1) if r["i"] else None,
        }
        for r in scoped(prop, f, period, True)
        .values("device")
        .annotate(**MEASURES)
        .order_by("-i")
    ]
    movers = [
        {
            "name": r["name"],
            "impressions": r["impressions"],
            "change": round(r["impressions"] / r["prev_impressions"] - 1, 4),
            "position": r["position"],
        }
        for r in rows
        if (r["prev_impressions"] or 0) >= 50
        and max(r["impressions"], r["prev_impressions"]) >= 200
        and not is_operator(r["name"])
    ]
    movers.sort(key=lambda r: r["change"])
    phrases = pick_phrases(rows, brand) if complete else []
    return {
        "queries": len(rows),
        "previous_queries": stats.get("previous_rows"),
        "page_one": round(
            100 * sum(r["impressions"] for r in rows if (r["position"] or 99) <= 10) / seen,
            2,
        )
        if seen
        else None,
        "previous_page_one": stats.get("previous_page_one"),
        "brand_share": round(100 * branded / clicks, 1) if clicks and brand else None,
        "windows": [[str(a), str(b)] for a, b in windows],
        "site": [
            {
                "clicks": site[i]["c"] if i in site else None,
                "impressions": site[i]["i"] if i in site else None,
            }
            for i in range(count)
        ],
        "phrases": phrase_rows(prop, f, phrases, period[1], days, count, scoped),
        "gaps": [
            {
                "name": r["name"],
                "impressions": r["impressions"],
                "position": r["position"],
                "clicks": r["clicks"],
            }
            for r in sorted(rows, key=lambda r: -r["impressions"])
            if (r["position"] or 0) > 10 and not is_operator(r["name"])
        ][:5],
        "rising": movers[::-1][:4],
        "falling": movers[:4],
        "devices": devices,
    }


def bucket_shares(rows):
    counts = [0, 0, 0, 0]
    for row in rows:
        if not row["i"]:
            continue
        position = row["p"] / row["i"]
        counts[0 if position <= 3 else 1 if position <= 10 else 2 if position <= 20 else 3] += 1
    total = sum(counts)
    return {
        "queries": total,
        "shares": [round(100 * n / total, 1) if total else 0 for n in counts],
    }


SECTION_BLOCKS = 5
HISTORY_BLOCKS = 13  # About 90 days of weekly totals.


def section_view(prop, f, section, scoped, coverage):
    """Ranking distribution, query phrases and page health for one saved section."""
    scope = {**f, "section": section.pk}
    period = (f["start"], f["end"])
    days = (period[1] - period[0]).days + 1
    windows = blocks(period[1], days, SECTION_BLOCKS)
    span = (windows[-1][0], period[1])
    full = [coverage(prop, f, window) == days for window in windows]
    brand = (prop.brand or "").lower().replace(" ", "")
    facts = scoped(prop, scope, span, True).annotate(block=block_index(windows))
    grid = {}
    for row in facts.values("keyword", "block").annotate(**MEASURES):
        if not is_brand(row["keyword"], brand):
            grid.setdefault(row["keyword"], {})[row["block"]] = row
    pages = {}
    totals = [[0, 0, 0] for _ in range(SECTION_BLOCKS)]
    for row in facts.values("page", "block").annotate(**MEASURES):
        pages.setdefault(row["page"], {})[row["block"]] = row["c"]
        for slot, key in enumerate("cip"):
            totals[row["block"]][slot] += row[key]

    def measures(index):
        c, i, p = totals[index]
        if not full[index]:
            return None
        return {
            "clicks": c,
            "impressions": i,
            "ctr": round(100 * c / i, 3) if i else None,
            "position": round(p / i, 3) if i else None,
        }
    pairs = {}
    for row in (
        scoped(prop, scope, period, True)
        .values("keyword", "page")
        .annotate(i=Sum("impressions"))
        .filter(i__gte=20)
    ):
        pairs[row["keyword"]] = pairs.get(row["keyword"], 0) + 1
    last = SECTION_BLOCKS - 1
    current = [cells[0] for cells in grid.values() if 0 in cells]
    earlier = [cells[last] for cells in grid.values() if last in cells]
    names = [{"name": r["keyword"], "impressions": r["i"]} for r in current if r["keyword"]]
    phrases = []
    for phrase in pick_phrases(names, brand, 6) if full[0] else []:
        members = [name for name in grid if phrase in name.lower()]
        cells = [
            [grid[name][index] for name in members if index in grid[name]]
            for index in range(SECTION_BLOCKS)
        ]
        ranked = [name for name in members if name in pairs]
        phrases.append(
            {
                "label": phrase,
                "clicks": [sum(r["c"] for r in rows) if rows else None for rows in cells],
                "impressions": [
                    sum(r["i"] for r in rows) if rows else None for rows in cells
                ],
                "position": [
                    sum(r["p"] for r in rows) / sum(r["i"] for r in rows)
                    if sum(r["i"] for r in rows)
                    else None
                    for rows in cells
                ],
                "queries": len(ranked),
                "urls_per_query": round(sum(pairs[n] for n in ranked) / len(ranked), 1)
                if ranked
                else None,
            }
        )
    weekly = [
        sum(cells.get(index, 0) for cells in pages.values()) if full[index] else None
        for index in range(SECTION_BLOCKS)
    ]
    live = [page for page, cells in pages.items() if 0 in cells]
    long = blocks(period[1], days, HISTORY_BLOCKS)
    stored = set(
        Partition.objects.filter(
            prop=prop,
            search_type=f["search_type"],
            day__range=(long[-1][0], period[1]),
        ).values_list("day", flat=True)
    )
    past = {
        row["block"]: row["c"]
        for row in scoped(prop, scope, (long[-1][0], period[1]), True)
        .annotate(block=block_index(long))
        .values("block")
        .annotate(c=Sum("clicks"))
    }
    return {
        "id": section.pk,
        "name": section.name,
        "kind": section.kind,
        "definition": section.definition
        if section.kind in ("prefix", "regex")
        else f"{len(section.definition.splitlines())} listed URLs",
        "days": days,
        "complete": full[0],
        "start": str(period[0]),
        "end": str(period[1]),
        "metrics": measures(0),
        "previous": measures(1),
        "weekly": weekly,
        # Longer look back, newest first. A window with a missing day has no total.
        "history": [
            {
                "start": str(window[0]),
                "end": str(window[1]),
                "clicks": past.get(index, 0)
                if all(window[0] + timedelta(days=n) in stored for n in range(days))
                else None,
            }
            for index, window in enumerate(long)
        ],
        "falls": streak(weekly),
        "pages": len(live),
        "buckets": {
            "now": bucket_shares(current),
            "before": bucket_shares(earlier) if full[last] else None,
            "before_window": [str(windows[last][0]), str(windows[last][1])],
            "brand_excluded": bool(brand),
        },
        "phrases": phrases,
        "health": {
            "new_pages": sum(1 for page in live if set(pages[page]) == {0})
            if all(full)
            else None,
            "competing": sum(1 for n in pairs.values() if n >= 2),
            "with_clicks": sum(1 for page in live if pages[page][0]),
            "lost_clicks": sum(
                1
                for cells in pages.values()
                if cells.get(1) and not cells.get(0)
            )
            if full[1]
            else None,
        },
        "notes": list(
            Annotation.objects.filter(prop=prop, section__name=section.name)
            .exclude(kind__in=("rule", "learning"))
            .order_by("-day")
            .values("id", "title", "day", "kind", "outcome")[:6]
        ),
    }
