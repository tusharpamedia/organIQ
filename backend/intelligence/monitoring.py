from datetime import datetime, timedelta
import requests
from zoneinfo import ZoneInfo

from django.db import transaction
from django.db.models import Count, Max, Q, Sum

from .analytics import (
    MEASURES,
    comparison_windows,
    coverage,
    window_days,
    measured,
    overview_data,
    scoped,
)
from .models import (
    AlertEvent,
    AlertRule,
    Annotation,
    AuditEntry,
    CaseReview,
    DailyBrief,
    Fact,
    Partition,
    Refresh,
    Section,
)


def pacific_today():
    return datetime.now(ZoneInfo("America/Los_Angeles")).date()


def audit(prop, user, event, **details):
    AuditEntry.objects.create(prop=prop, actor=user, event=event, details=details)


def quality(prop, f):
    parts = Partition.objects.filter(prop=prop, search_type=f["search_type"])
    latest = parts.aggregate(day=Max("day"))["day"]
    selected = parts.filter(day__range=(f["start"], f["end"]))
    days = set(selected.values_list("day", flat=True))
    missing = [
        d.isoformat()
        for i in range((f["end"] - f["start"]).days + 1)
        if (d := f["start"] + timedelta(days=i)) not in days
    ]
    totals = {
        r["detail"]: r["n"]
        for r in Fact.objects.filter(partition__in=selected)
        .values("detail")
        .annotate(n=Sum("clicks"))
    }
    expected = pacific_today() - timedelta(days=1)
    return {
        "source": "Google Search Console",
        "latest": latest,
        "expected": expected,
        # Google can take part of the day to publish yesterday's fresh data.
        "stale": not latest or latest < expected - timedelta(days=1),
        "missing": missing,
        "preliminary": sorted(
            d.isoformat()
            for d in selected.filter(preliminary=True).values_list("day", flat=True)
        ),
        "capped": selected.filter(truncated=True).count(),
        "property_clicks": totals.get(False),
        "detail_clicks": totals.get(True),
        "runs": list(
            Refresh.objects.filter(prop=prop)
            .order_by("-created")
            .values(
                "status",
                "created",
                "touched",
                "message",
                "backfill_start",
                "backfill_end",
            )[:12]
        ),
    }


def section_totals(prop, f, section, metric="clicks"):
    scope = {**f, "section": section.pk}
    period = (f["start"], f["end"])
    windows = comparison_windows(f)
    days = (period[1] - period[0]).days + 1
    current = overview_data(
        scoped(prop, scope, period, True), coverage(prop, f, period)
    )
    comparable = (
        f["comparison"] != "none"
        and coverage(prop, f, period) == days
        and coverage(prop, f, windows) == window_days(windows)
    )
    old = (
        overview_data(scoped(prop, scope, windows, True), days) if comparable else None
    )
    change = None
    if old and current[metric] is not None and old[metric] is not None:
        divisor = len(windows) if metric in ("clicks", "impressions") else 1
        change = round(current[metric] - old[metric] / divisor, 3)
    return {
        "id": section.pk,
        "name": section.name,
        "version": section.version,
        **current,
        "change": change,
    }


def annotation_rows(prop, f):
    entries = Annotation.objects.filter(prop=prop, day__range=(f["start"], f["end"]))
    if f.get("section"):
        entries = entries.filter(
            Q(section_id=f["section"])
            | Q(control_id=f["section"])
            | Q(section__isnull=True)
        )
    return list(
        entries.order_by("day", "pk").values(
            "id", "day", "title", "kind", "section_id", "control_id", "note", "outcome"
        )
    )


def launch_metrics(prop, note, end):
    from .analytics import default_filters

    f = default_filters(prop, (prop.search_types or ["web"])[0])
    last = min(end or f["end"], f["end"])
    if last < note.day:
        return {"through": last, "groups": []}
    days = (last - note.day).days + 1
    previous = (note.day - timedelta(days=days), note.day - timedelta(days=1))
    current = (note.day, last)
    groups = []
    for section in [note.section, note.control]:
        if not section:
            continue
        row = {
            "name": section.name,
            "version": section.version,
            "members": len(section.definition.splitlines()),
        }
        for name, window in [("before", previous), ("after", current)]:
            count = coverage(prop, f, window)
            values = (
                scoped(prop, {**f, "section": section.pk}, window, True)
                .filter(impressions__gt=0)
                .aggregate(
                    clicks=Sum("clicks"),
                    queries=Count("keyword", distinct=True),
                    visible_pages=Count("page", distinct=True),
                )
            )
            row[name] = {
                "start": window[0],
                "end": window[1],
                "days": days,
                "complete": count,
                **{k: (v or 0) if count else None for k, v in values.items()},
            }
        groups.append(row)
    return {"through": last, "groups": groups}


def evaluate_rule(prop, rule, day, f):
    """Evaluate consecutive complete days against the mean of four prior matching weekdays."""
    span = timedelta(days=rule.persistence - 1)
    first = day - span
    days = [first + timedelta(days=i) for i in range(rule.persistence)]
    required = {d - timedelta(weeks=w) for d in days for w in range(5)}
    present = set(
        Partition.objects.filter(
            prop=prop, search_type=f["search_type"], day__in=required
        ).values_list("day", flat=True)
    )
    if required - present:
        return None
    query = scoped(
        prop,
        {**f, "section": rule.section_id},
        (min(required), day),
        bool(rule.section_id),
    )
    daily = {
        row["partition__day"]: measured(row)
        for row in query.values("partition__day").annotate(**MEASURES)
    }
    evidence = []
    for d in days:
        current = daily.get(d)
        history = [daily.get(d - timedelta(weeks=w)) for w in range(1, 5)]
        if not current or any(not row for row in history):
            return None
        key = rule.metric
        values = [row[key] for row in history]
        if current[key] is None or None in values:
            return None
        baseline = sum(values) / 4
        loss = current[key] - baseline if key == "position" else baseline - current[key]
        volume = sum(row["impressions"] for row in history) / 4
        if (
            baseline <= 0
            or volume < rule.min_volume
            or loss <= 0
            or loss < rule.absolute
            or 100 * loss / baseline < rule.relative
        ):
            return None
        evidence.append(
            {
                "day": str(d),
                "value": current[key],
                "baseline": round(baseline, 3),
                "loss": round(loss, 3),
                "baseline_impressions": volume,
            }
        )
    with transaction.atomic():
        AlertRule.objects.select_for_update().get(pk=rule.pk)
        event = (
            AlertEvent.objects.filter(
                rule=rule, first_day__lte=day, last_day__gte=first - timedelta(days=1)
            )
            .order_by("-last_day")
            .first()
        )
        if event:
            if day >= event.last_day:
                event.last_day, event.evidence = day, evidence
                if (
                    event.status == "snoozed"
                    and event.snooze_until
                    and event.snooze_until <= pacific_today()
                ):
                    event.status = "open"
                event.save(update_fields=["last_day", "evidence", "status"])
        else:
            event = AlertEvent.objects.create(
                prop=prop, rule=rule, first_day=first, last_day=day, evidence=evidence
            )
            audit(prop, None, "alert.opened", alert=event.pk, rule=rule.pk, day=day)
        return event


def generate_daily(prop):
    from .analytics import default_filters

    f = default_filters(prop, (prop.search_types or ["web"])[0])
    # Alerts and the brief use finalized days only: fresh days are still
    # incomplete and would read as drops against the weekday baseline.
    day = Partition.objects.filter(
        prop=prop, search_type=f["search_type"], preliminary=False
    ).aggregate(day=Max("day"))["day"]
    as_of = pacific_today()
    stale = not day or day < as_of - timedelta(days=3)
    if day and not stale:
        for rule in AlertRule.objects.filter(prop=prop, enabled=True):
            evaluate_rule(prop, rule, day, f)
    active = AlertEvent.objects.filter(prop=prop).filter(
        Q(status="open") | Q(status="snoozed", snooze_until__lte=as_of)
    )
    issues = list(
        active.order_by("-last_day").values(
            "id", "rule__name", "rule__severity", "rule__metric", "owner", "evidence"
        )
    )
    issues.sort(
        key=lambda row: {"high": 0, "medium": 1, "low": 2}[row["rule__severity"]]
    )
    launches = list(
        Annotation.objects.filter(
            prop=prop, kind="initiative", outcome="", day__lte=as_of
        ).values("id", "title", "day", "section_id")
    )
    false_alarms = list(
        AlertEvent.objects.filter(prop=prop, status="dismissed")
        .order_by("-last_day")
        .values("rule__name", "reason")[:5]
    )
    daily = {}
    if day:
        rows = (
            scoped(prop, f, (day - timedelta(weeks=4), day), False)
            .values("partition__day")
            .annotate(**MEASURES)
        )
        daily = {r["partition__day"]: measured(r) for r in rows}
    previous = [daily.get(day - timedelta(weeks=w)) for w in range(1, 5)] if day else []
    data = {
        "source": "Google Search Console",
        "data_through": day,
        "stale": stale,
        "metrics": daily.get(day),
        "baseline_clicks": sum(r["clicks"] for r in previous) / 4
        if previous and all(previous)
        else None,
        "alerts": issues,
        "initiatives": launches,
        "false_positives": false_alarms,
        "next_actions": (
            ["Check source freshness before interpreting movement."] if stale else []
        )
        + [
            f"Investigate {r['rule__name']} with {r['owner'] or 'an available analyst'}."
            for r in issues[:3]
        ]
        + [f"Review launch outcomes for {a['title']}." for a in launches[:3]],
    }
    return DailyBrief.objects.update_or_create(
        prop=prop,
        day=datetime.now(ZoneInfo("Asia/Kolkata")).date(),
        defaults={"content": data},
    )[0]


PLAYBOOKS = {
    "clicks": (
        "Click decline",
        "Compare demand and CTR, then inspect the pages and queries with the largest losses.",
        "Changing search demand or a shift in query mix could explain the movement.",
    ),
    "ctr": (
        "CTR decline",
        "Compare result titles and search features for queries with similar positions.",
        "Result presentation or a shift in device mix could explain a CTR change.",
    ),
    "position": (
        "Ranking change",
        "Review affected query and URL pairs and verify their search results.",
        "Competition or a shift in which queries earned impressions could affect average position.",
    ),
    "launch": (
        "Section launch",
        "Compare the frozen launch cohort with the control and inspect deployment annotations.",
        "Launch timing and differences between cohorts are competing explanations.",
    ),
    "discovery": (
        "Discovery or indexation",
        "Check a sample of affected URLs in URL Inspection and compare sitemap submissions.",
        "A discovery delay or low demand can both produce limited impressions.",
    ),
}


def investigate(case):
    from .analytics import cached_report, default_filters
    from .insights import ask_sonnet, InsightError
    from datetime import date
    from types import SimpleNamespace
    from django.conf import settings

    f = default_filters(case.prop) | case.filters
    for k in ("start", "end"):
        f[k] = date.fromisoformat(f[k])
    report = cached_report(case.prop, f, "overview")
    periods = (f["start"], f["end"])
    windows = comparison_windows(f)
    metric = {"position": "position", "ctr": "ctr", "discovery": "impressions"}.get(
        case.playbook, "clicks"
    )
    divisor = len(windows) if metric in ("clicks", "impressions") else 1
    groups = {}

    def ranked_rows(rows):
        direction = -1 if metric == "position" else 1
        return sorted(
            rows,
            key=lambda r: (
                r["change"] is None,
                direction * r["change"]
                if r["change"] is not None
                else -(r["clicks"] or 0),
                r["name"],
            ),
        )[:5]

    for field in ("page", "keyword", "device"):
        detail = field != "device" or report["detail"]
        current = scoped(case.prop, f, periods, detail)
        prior = scoped(case.prop, f, windows, detail)
        history = (
            {
                r[field]: measured(r)[metric]
                for r in prior.values(field).annotate(**MEASURES)
            }
            if report["comparable"]
            else {}
        )
        rows = []
        for r in current.values(field).annotate(**MEASURES):
            values = measured(r)
            old = history.get(r[field])
            change = (
                round(values[metric] - old / divisor, 3)
                if values[metric] is not None and old is not None
                else None
            )
            rows.append({"name": r[field], **values, "change": change})
        groups[field] = ranked_rows(rows)
    if not case.section_id:
        sections = {}
        for sec in Section.objects.filter(prop=case.prop).order_by("name", "-version"):
            sections.setdefault(sec.name, sec)
        mentioned = [
            s for s in sections.values() if s.name.lower() in case.question.lower()
        ]
        groups["section"] = ranked_rows(
            [
                section_totals(case.prop, f, s, metric)
                for s in mentioned or sections.values()
            ]
        )
    notes = annotation_rows(case.prop, f)
    if case.playbook == "launch":
        launches = list(
            Annotation.objects.filter(
                prop=case.prop, kind="initiative", id__in=[a["id"] for a in notes]
            ).select_related("section", "control")
        )
    else:
        launches = []
    reviews = CaseReview.objects.filter(
        prop=case.prop, case__playbook=case.playbook, case__section_id=case.section_id
    ).order_by("case_id", "-pk")
    # Only the newest human verdict for a case can supply a confirmed cause.
    lessons = {}
    for r in reviews:
        if r.case_id not in lessons:
            lessons[r.case_id] = {
                "case": r.case_id,
                "verdict": r.verdict,
                "cause": r.cause if r.verdict == "confirmed" else "",
                "outcome": r.outcome,
            }
    play = PLAYBOOKS[case.playbook]
    missing = []
    if not report["comparable"]:
        missing.append("A complete comparison window is unavailable.")
    if report["truncated"]:
        missing.append("Reported page and query rows are capped.")
    if not notes:
        missing.append("No matching release or sitemap annotation was recorded.")
    if case.playbook == "discovery":
        missing.append("GSC performance data does not establish index coverage.")
    answer = {
        "source": "Google Search Console",
        "start": report["start"],
        "end": report["end"],
        "windows": report.get("comparison_windows", []),
        "filters": case.filters,
        "metrics": report["metrics"],
        "changes": report["changes"],
        "coverage": [report["coverage"], report["days"]],
        "groups": groups,
        "group_metric": metric,
        "annotations": notes,
        "reviewed_cases": list(lessons.values())[:8],
        "confidence": "Limited" if missing else "Moderate",
        "hypothesis": play[2],
        "next_check": play[1],
        "missing": missing,
    }
    answer["launches"] = [
        {"title": n.title, **launch_metrics(case.prop, n, f["end"])} for n in launches
    ]
    # The submitted question and retrieved context are sent only on explicit Ask Sonnet requests.
    if case.filters.get("ask_sonnet") and settings.ANTHROPIC_API and report["coverage"]:
        facts = {
            k: {"measurement": f"{k}: {v}; signed change: {report['changes'][k]}"}
            for k, v in report["metrics"].items()
            if v is not None
        }
        if facts:
            evidence = {
                "start": report["start"],
                "end": report["end"],
                "comparison_period": report.get("comparison_windows", [])
                if report["comparable"]
                else [],
                "detail": report["detail"],
                "truncated": report["truncated"],
                "facts": facts,
            }
            context = {
                "question": case.question,
                "playbook": play[0],
                "groups": groups,
                "annotations": notes,
                "reviewed_cases": answer["reviewed_cases"],
                "missing_evidence": missing,
            }
            try:
                findings, usage = ask_sonnet(
                    SimpleNamespace(evidence=evidence, model=settings.INSIGHT_MODEL),
                    context=context,
                )
                answer.update(
                    findings=findings, usage=usage, model=settings.INSIGHT_MODEL
                )
            except (
                InsightError,
                ValueError,
                KeyError,
                TypeError,
                requests.RequestException,
            ):
                answer["missing"].append(
                    "Sonnet was unavailable. Calculated evidence and playbook checks are shown."
                )
    return answer
