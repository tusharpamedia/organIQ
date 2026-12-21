"""organIQ's daily text, and the review that decides what a client sees.

Once a day, after the data run, organIQ writes a verdict and a few signals
from stored Search Console data, and keeps the report they were written from.
Together they are that morning's version. Each text waits in the review queue
until a team member approves it, or a rule the team switched on approves it.

A client is shown one version at a time: the newest one whose verdict is
approved. Its text, its numbers and its date all come from that version, so
they always describe the same days. Until today's verdict is approved the
client keeps the version before it.
"""

from datetime import date, timedelta
from statistics import median
from zoneinfo import ZoneInfo

from django.conf import settings
from django.db import transaction
from django.db.models import Max
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from .models import (
    Annotation,
    AutoApprove,
    CaseReview,
    ClientQuestion,
    Edition,
    Partition,
    ReviewItem,
)

IST = ZoneInfo("Asia/Kolkata")
VERDICT = "today.verdict"
SIGNAL = "today.signal."
# Families of text a rule can approve. Anything else is always reviewed.
FAMILIES = {
    "noise": "Normal-noise weeks",
    "demand": "Demand-only changes",
    "brain": "Matches a saved Brain learning",
    "crawl": "Crawl and indexing signals",
    "competitor": "Competitor signals",
}
ALWAYS = "review"
NOISE = 3.0  # A week within this percentage of the last one is normal noise.
ELIGIBLE_WEEKS = 4  # Reviewed weeks, approved unchanged, before a rule can go on.
KEEP_DAYS = 35  # How long a version's stored report is kept.
WEEKS = 13
MINUS = "\u2212"
CAUSES = {
    "demand": ("fewer searches", "more searches"),
    "rankings": ("lower rankings", "higher rankings"),
    "ctr": ("a lower CTR at the same rank", "a higher CTR at the same rank"),
}
# Words that tie a team note to one cause.
WORDS = {
    "demand": ("demand", "fewer searches", "more searches", "season", "holiday"),
    "rankings": ("ranking", "position", "google update", "core update", "duplicate"),
    "ctr": ("ctr", "click-through", "title", "snippet", "description"),
}
ORDER = {"Risk": 0, "Opportunity": 1, "Demand": 2}


def today_ist(now=None):
    return (now or timezone.now()).astimezone(IST).date()


def signed(value):
    return ("+" if value > 0 else MINUS if value < 0 else "") + f"{abs(value):,.0f}"


def short(day):
    return f"{day.day} {day:%b}"


def said(text):
    """The cause a team note points to, when it names exactly one."""
    text = text.lower()
    found = [key for key, words in WORDS.items() if any(w in text for w in words)]
    return found[0] if len(found) == 1 else None


def team_note(prop, section, cause, today):
    """The newest team conclusion about this section that names a cause.

    Returns ("brain" or "conflict", day, text), or None when the team has
    written nothing decisive in the last 60 days.
    """
    since = today - timedelta(days=60)
    notes = [
        (row["day"], (row["title"] + ". " + row["note"]).strip())
        for row in Annotation.objects.filter(
            prop=prop,
            section_id=section,
            kind__in=("learning", "rule", "note"),
            day__range=(since, today),
        ).values("day", "title", "note")
    ] + [
        (row["created"].date(), row["cause"])
        for row in CaseReview.objects.filter(
            prop=prop, case__section_id=section, created__date__gte=since
        )
        .exclude(cause="")
        .values("created", "cause")
        if row["created"].date() <= today
    ]
    for day, text in sorted(notes, key=lambda note: note[0], reverse=True):
        named = said(text)
        if named:
            return ("brain" if named == cause else "conflict", day, text)
    return None


def verdict_draft(prop, report, recs, today):
    """Today's verdict and next step, with the family that decides its review."""
    from .analytics import as_date

    days = report["days"]
    clicks = report["metrics"]["clicks"]
    change = report["changes"]["clicks"] if report.get("comparable") else None
    content = {
        "start": str(report["start"]),
        "end": str(report["end"]),
        "days": days,
        "cause": None,
        "section": None,
    }
    if clicks is None or change is None or not clicks - change:
        return {
            "slot": VERDICT,
            "family": ALWAYS,
            "reason": "Low confidence: the comparison period is incomplete",
            "content": {
                **content,
                "verdict": "A complete comparison period is not stored for these "
                "dates, so there is no verdict on this week yet.",
                "next": "Check data health before reading this week's movement.",
            },
        }
    base = clicks - change
    pct = 100 * change / base
    direction = -1 if change < 0 else 1
    moved = [d for d in report.get("drivers") or [] if d.get("change")]
    lead = max(
        (d for d in moved if d["change"] * direction > 0),
        key=lambda d: abs(d["change"]),
        default=None,
    )
    counter = max(
        (d for d in moved if d["change"] * direction < 0),
        key=lambda d: abs(d["change"]),
        default=None,
    )
    cause, weight = None, 0
    if lead and lead.get("split") and lead["split"].get("matched"):
        parts = {key: lead["split"][key] * direction for key in CAUSES}
        top = max(parts, key=parts.get)
        if parts[top] > 0:
            cause = top
            weight = parts[top] / sum(v for v in parts.values() if v > 0)
    content.update(
        pct=round(pct, 1),
        cause=cause,
        section=lead["id"] if lead else None,
        section_name=lead["name"] if lead else None,
    )
    if abs(pct) < NOISE:
        content["verdict"] = (
            f"Clicks are level with the previous {days} days "
            f"(**{signed(change)}**, {pct:+.1f}%), inside the normal week-to-week range."
            + (f" {lead['name']} moved most ({signed(lead['change'])})." if lead else "")
        )
        content["next"] = "No action is needed on this week's numbers."
        return {
            "slot": VERDICT,
            "family": "noise",
            "reason": "Normal-noise week",
            "content": content,
        }
    falling = change < 0
    text = (
        f"Clicks {'fell' if falling else 'rose'} **{abs(pct):.1f}%** "
        f"against the previous {days} days"
    )
    if lead:
        text += f", mostly on **{lead['name']}** ({signed(lead['change'])})"
        if cause:
            text += f" from {CAUSES[cause][0 if falling else 1]}"
    if counter:
        text += (
            f"; {counter['name']} {'added' if counter['change'] > 0 else 'lost'} "
            f"{abs(counter['change']):,.0f} clicks"
        )
    content["verdict"] = text + "."
    name = lead["name"] if lead else "the site"
    steps = {
        ("demand", True): f"Fewer people searched, so hold changes to {name} and re-check in 7 days.",
        ("demand", False): f"More people are searching: keep the top {name} pages fresh while demand is up.",
        ("rankings", True): f"Compare the {name} pages that lost rank with the results now above them.",
        ("rankings", False): f"Note what changed on {name} before the gain, so it can be repeated.",
        ("ctr", True): f"Rank held but fewer searchers clicked: review titles and descriptions on {name}.",
        ("ctr", False): f"More searchers click at the same rank on {name}: keep the current titles.",
    }
    step = steps.get((cause, falling), "Open the section pages to see which queries moved.")
    due = sorted(
        (as_date(r["live"]) + timedelta(days=28), r["title"])
        for r in recs
        if r.get("state") == "measuring" and r.get("live")
    )
    upcoming = [d for d in due if today <= d[0] <= today + timedelta(days=14)]
    if upcoming:
        step += f" The verdict on “{upcoming[0][1]}” is due **{short(upcoming[0][0])}**."
    content["next"] = step
    label = CAUSES[cause][0 if falling else 1] if cause else "no single cause"
    note = team_note(prop, lead["id"], cause, today) if lead and cause else None
    if report.get("coverage", days) < days:
        family, reason, quoted = ALWAYS, "Low confidence: some days are not stored", ""
    elif note and note[0] == "conflict":
        family, reason = ALWAYS, "Conflicts with a team note"
        quoted = f"{short(note[1])}: {note[2]}"
    elif note:
        family, reason, quoted = "brain", f"Matches a Brain learning ({short(note[1])})", ""
    elif cause == "demand" and weight >= 0.6:
        family, reason, quoted = "demand", "Demand-only change", ""
    else:
        seen = (
            cause
            and ReviewItem.objects.filter(
                prop=prop,
                slot=VERDICT,
                status__in=("approved", "auto"),
                day__range=(today - timedelta(days=28), today - timedelta(days=1)),
                content__cause=cause,
                content__section=lead["id"],
            ).exists()
        )
        family, quoted = ALWAYS, ""
        reason = (
            f"Site-side cause, approved before: {label}"
            if seen
            else f"New cause: {label} on {name}"
        )
    return {
        "slot": VERDICT,
        "family": family,
        "reason": reason[:200],
        "note": quoted,
        "content": content,
    }


def weekly(points, stored):
    """Weekly click totals, oldest first. A week with a day not stored has none."""
    from .analytics import as_date

    values = [
        (p["clicks"] or 0) if as_date(p["date"]) in stored else None for p in points
    ]
    totals = []
    for week in range(WEEKS):
        chunk = values[len(values) - 7 * (week + 1) : len(values) - 7 * week]
        whole = len(chunk) == 7 and all(v is not None for v in chunk)
        totals.append(sum(chunk) if whole else None)
    return totals[::-1]


def streak(totals):
    """How many weeks in a row the total moved the same way, ending now."""
    run, direction = 0, 0
    for later, earlier in zip(totals[::-1], totals[-2::-1]):
        if later is None or earlier is None or later == earlier:
            break
        step = 1 if later > earlier else -1
        if direction and step != direction:
            break
        direction, run = step, run + 1
    return run * direction


def signal_drafts(prop, report, f, today):
    """Early signs in each saved section, strongest first."""
    from .analytics import as_date

    end = as_date(report["end"])
    stored = set(
        Partition.objects.filter(
            prop=prop,
            search_type=f["search_type"],
            day__range=(end - timedelta(days=7 * WEEKS), end),
        ).values_list("day", flat=True)
    )
    drivers = {d["id"]: d for d in report.get("drivers") or []}
    found = []

    def add(key, section, tag, source, headline, detail, spark, impact, sure, family):
        found.append(
            {
                "slot": f"{SIGNAL}{key}-{section}",
                "family": family,
                "content": {
                    "tag": tag,
                    "source": source,
                    "headline": headline,
                    "detail": detail,
                    "spark": spark,
                    "spark_note": f"weekly clicks, {len(spark)} weeks",
                    "impact": impact,
                    "confidence": sure,
                    "section": section,
                },
            }
        )

    for trend in report.get("section_trends") or []:
        totals = weekly(trend["points"], stored)
        known = [v for v in totals if v is not None]
        if len(known) < 5 or totals[-1] is None:
            continue
        name, now, peak = trend["name"], totals[-1], max(known)
        spark = [v for v in totals if v is not None]
        if peak >= 350 and now < 0.2 * peak:
            top = max(i for i, v in enumerate(totals) if v == peak)
            first = next(
                (i for i in range(top + 1, WEEKS) if (totals[i] or 0) < 0.5 * peak),
                WEEKS - 1,
            )
            began = end - timedelta(days=7 * (WEEKS - first) - 1)
            add(
                "collapse",
                trend["id"],
                "Risk",
                "Indexing · Search Console",
                f"{name} clicks have all but stopped: **{now:,.0f}** this week, "
                f"down from **{peak:,.0f}** at the peak",
                f"The fall began in the week of {short(began)}. Check index status first.",
                spark,
                "Now",
                3,
                "crawl",
            )
            continue
        run = streak(totals)
        start = totals[-1 - abs(run)] if run else None
        move = 100 * (now - start) / start if start else 0
        if run <= -3 and move <= -10:
            add(
                "falling",
                trend["id"],
                "Risk",
                "Trend · Search Console",
                f"{name} has lost clicks **{-run} weeks** in a row: **{MINUS}{-move:.0f}%**",
                "A steady slide like this is rarely one bad week.",
                spark,
                "Now",
                3 if run <= -4 else 2,
                ALWAYS,
            )
        elif run >= 3 and move >= 10:
            add(
                "rising",
                trend["id"],
                "Opportunity",
                "Trend · Search Console",
                f"{name} clicks have risen **{run} weeks** in a row: **+{move:.0f}%**",
                "Find the pages leading it while the trend holds.",
                spark,
                "Now",
                3 if run >= 4 else 2,
                ALWAYS,
            )
        split = (drivers.get(trend["id"]) or {}).get("split")
        if not split or not split.get("matched"):
            continue
        # One cause behind at least half of this week's movement in the section.
        total = sum(abs(split[key]) for key in CAUSES)
        key = max(CAUSES, key=lambda cause: abs(split[cause]))
        value = split[key]
        if not total or abs(value) < 0.5 * total or abs(value) < max(50, 0.02 * now):
            continue
        size, up = f"{abs(value):,.0f}", value > 0
        sure = 3 if abs(value) >= 0.75 * total and split["matched"] >= 100 else 2
        if key == "demand":
            tag, source, family = "Demand", "Demand · Search Console", "demand"
            headline = (
                f"{'More' if up else 'Fewer'} people searched for {name}: "
                f"demand {'added' if up else 'took'} **{size}** clicks"
            )
            detail = "Rankings and CTR moved less, so this is mostly the market, not the pages."
        elif key == "rankings":
            tag, source, family = "Opportunity" if up else "Risk", "Rankings · Search Console", ALWAYS
            headline = (
                f"Higher rankings added **{size}** clicks on {name} this week"
                if up
                else f"Lower rankings cost {name} **{size}** clicks this week"
            )
            detail = (
                "Pages moved up for queries they already ranked for."
                if up
                else "Pages slipped for queries they already ranked for. Compare them with the results now above."
            )
        else:
            tag, source, family = "Opportunity" if up else "Risk", "CTR · Search Console", ALWAYS
            headline = (
                f"More searchers click {name} at the same rank: **+{size}** clicks"
                if up
                else f"Fewer searchers click {name} at the same rank: **{size}** clicks lost"
            )
            detail = (
                "Titles and snippets are doing more with the same positions."
                if up
                else "Check titles, descriptions and what else Google shows on those results."
            )
        add(key, trend["id"], tag, source, headline, detail, spark, "Now", sure, family)
    found.sort(key=lambda d: (ORDER[d["content"]["tag"]], -d["content"]["confidence"]))
    drafts = found[:4]
    seen = set(
        ReviewItem.objects.filter(
            prop=prop,
            slot__in=[d["slot"] for d in drafts],
            status__in=("approved", "auto"),
            day__lt=today,
        ).values_list("slot", flat=True)
    )
    for draft in drafts:
        if draft["slot"] not in seen:
            draft["family"], draft["reason"] = ALWAYS, "New pattern, first time seen"
        else:
            draft["reason"] = {
                "crawl": "Crawl and indexing signal",
                "demand": "Demand-only change",
            }.get(draft["family"], "Site-side trend")
    return drafts


def write_daily(prop, f=None, now=None, recs=None):
    """Write today's version and queue its text. A decided verdict fixes it."""
    from .analytics import build_report, cached_report, default_filters
    from .monitoring import recommendation_rows

    now = now or timezone.now()
    today = today_ist(now)
    decided = ReviewItem.objects.filter(prop=prop, day=today, slot=VERDICT).exclude(
        status="waiting"
    )
    if decided.exists() and Edition.objects.filter(prop=prop, day=today).exists():
        # The team has ruled on today's version: newer data waits for tomorrow's.
        return list(
            ReviewItem.objects.filter(prop=prop, day=today).values_list("pk", flat=True)
        )
    base = default_filters(prop)
    report = (
        cached_report(prop, base, "overview")
        if f is None
        else build_report(prop, f, "overview")
    )
    recs = recommendation_rows(prop) if recs is None else recs
    drafts = [
        verdict_draft(prop, report, recs, today),
        *signal_drafts(prop, report, f or base, today),
    ]
    fresh = len(report.get("preliminary_days") or [])
    if fresh:
        # Google revises its latest days, so the reviewer is told they are in here.
        drafts[0]["reason"] += (
            f" · the latest {fresh} {'day is' if fresh == 1 else 'days are'} preliminary"
        )
    window = f or base
    on = set(
        AutoApprove.objects.filter(prop=prop, enabled=True).values_list(
            "family", flat=True
        )
    )
    with transaction.atomic():
        current = []
        for draft in drafts:
            item = ReviewItem.objects.filter(
                prop=prop, day=today, slot=draft["slot"]
            ).first()
            if item and item.status != "waiting":
                current.append(item.pk)
                continue
            auto = draft["family"] in on
            item = item or ReviewItem(prop=prop, day=today, slot=draft["slot"])
            item.family, item.reason = draft["family"], draft["reason"]
            item.note, item.content = draft.get("note", ""), draft["content"]
            item.status, item.decided = ("auto", now) if auto else ("waiting", None)
            item.written, item.edited = now, False
            item.save()
            current.append(item.pk)
        ReviewItem.objects.filter(prop=prop, day=today, status="waiting").exclude(
            pk__in=current
        ).delete()
        Edition.objects.update_or_create(
            prop=prop,
            day=today,
            defaults={
                "start": window["start"],
                "end": window["end"],
                "report": report,
                "written": now,
            },
        )
        Edition.objects.filter(
            prop=prop, day__lt=today - timedelta(days=KEEP_DAYS)
        ).delete()
    return current


def shown(item, client=False):
    """What a screen needs to draw one piece of text."""
    row = {
        "id": item.pk,
        "kind": "verdict" if item.slot == VERDICT else "signal",
        "day": item.day,
        "content": item.content,
    }
    if client:
        return row
    return {
        **row,
        "slot": item.slot,
        "family": item.family,
        "reason": item.reason,
        "note": item.note,
        "status": item.status,
        "edited": item.edited,
        "written": item.written,
        "decided": item.decided,
        "decided_by": item.decided_by.get_username() if item.decided_by else None,
    }


LIVE = ("approved", "auto")


def published(prop):
    """The verdict of the version a client is shown: the newest approved one."""
    return (
        ReviewItem.objects.filter(prop=prop, slot=VERDICT, status__in=LIVE)
        .order_by("-day")
        .first()
    )


def window_of(verdict):
    """The first and last day a version's text and numbers are about."""
    if not verdict or not verdict.content.get("end"):
        return None
    return tuple(
        date.fromisoformat(str(verdict.content[key])[:10]) for key in ("start", "end")
    )


def client_report(prop):
    """The overview report a client is shown: the published version's own."""
    verdict = published(prop)
    if not verdict:
        return None
    return (
        Edition.objects.filter(prop=prop, day=verdict.day)
        .values_list("report", flat=True)
        .first()
    )


def limit_to_published(prop, f, chosen=()):
    """Keep a client's dates inside the version it is shown."""
    window = window_of(published(prop))
    if not window:
        return f
    start, end = window
    if "start" not in chosen and "end" not in chosen:
        return {**f, "start": start, "end": end}
    if f["end"] <= end:
        return f
    return {**f, "start": min(f["start"], end - timedelta(days=6)), "end": end}


def client_view(prop):
    """One version: the newest approved verdict and the signals approved with it."""
    verdict = published(prop)
    latest = ReviewItem.objects.filter(prop=prop).aggregate(day=Max("day"))["day"]
    rows = []
    if verdict:
        rows = [
            shown(item, True)
            for item in ReviewItem.objects.filter(
                prop=prop, day=verdict.day, slot__startswith=SIGNAL, status__in=LIVE
            ).order_by("pk")
        ]
        rows.sort(key=lambda row: ORDER.get(row["content"].get("tag"), 9))
    window = window_of(verdict)
    return {
        "agency": settings.AGENCY_NAME,
        "day": verdict.day if verdict else None,
        "start": window[0] if window else None,
        "end": window[1] if window else None,
        "verdict": shown(verdict, True) if verdict else None,
        "signals": rows,
        # A newer version exists that the client cannot see yet.
        "pending": bool(latest) and (not verdict or latest > verdict.day),
    }


def rule_rows(prop):
    """Each auto-approve family: whether it is on, and whether it may be."""
    on = dict(AutoApprove.objects.filter(prop=prop).values_list("family", "enabled"))
    weeks = {}
    for family, day, status, edited in ReviewItem.objects.filter(
        prop=prop,
        day__gte=today_ist() - timedelta(weeks=12),
        decided_by__isnull=False,
        status__in=("approved", "team"),
    ).values_list("family", "day", "status", "edited"):
        monday = day - timedelta(days=day.weekday())
        clean = status == "approved" and not edited
        weeks.setdefault(family, {})
        weeks[family][monday] = weeks[family].get(monday, True) and clean
    rows = []
    for family, label in FAMILIES.items():
        reviewed = weeks.get(family, {})
        recent = [reviewed[week] for week in sorted(reviewed)][-ELIGIBLE_WEEKS:]
        eligible = family == "brain" or (
            len(recent) == ELIGIBLE_WEEKS and all(recent)
        )
        if family == "brain":
            detail = "Uses your team's own conclusion"
        elif not reviewed:
            detail = "No reviewed weeks yet, not eligible"
        else:
            detail = (
                f"Approved unchanged {sum(reviewed.values())} of {len(reviewed)} weeks"
                + ("" if eligible else ", not eligible yet")
            )
        rows.append(
            {
                "family": family,
                "label": label,
                "detail": detail,
                "enabled": bool(on.get(family)),
                "eligible": eligible,
            }
        )
    return rows


def question_rows(prop, client=False):
    rows = list(
        ClientQuestion.objects.filter(prop=prop)
        .order_by("-created")
        .values("id", "text", "reply", "replied", "replied_by", "created", "actor__username")[:20]
    )
    if client:
        # A client sees the agency's reply, not which team member wrote it.
        for row in rows:
            del row["replied_by"], row["actor__username"]
    return rows


def team_view(prop):
    """The latest written text with its review state, and what the client sees."""
    latest = ReviewItem.objects.filter(prop=prop).aggregate(day=Max("day"))["day"]
    items = list(
        ReviewItem.objects.filter(prop=prop, day=latest).select_related("decided_by")
        if latest
        else []
    )
    items.sort(key=lambda item: (item.slot != VERDICT, item.pk))
    month = today_ist().replace(day=1)
    waits = [
        (decided - written).total_seconds() / 60
        for decided, written in ReviewItem.objects.filter(
            prop=prop, day__gte=month, decided_by__isnull=False
        ).values_list("decided", "written")
        if decided and decided >= written
    ]
    client = client_view(prop)
    window = window_of(next((i for i in items if i.slot == VERDICT), None))
    return {
        "day": latest,
        "start": window[0] if window else None,
        "end": window[1] if window else None,
        "today": today_ist(),
        "written": max((item.written for item in items), default=None),
        "items": [shown(item) for item in items],
        "client": client,
        "client_day": client["day"],
        "client_name": prop.client.name,
        "agency": settings.AGENCY_NAME,
        "rules": rule_rows(prop),
        "median_minutes": round(median(waits)) if waits else None,
        "questions": question_rows(prop),
    }


def decide(prop, user, data):
    """Approve a piece of text for the client, keep it for the team, or reopen it."""
    if not data.get("id"):
        raise ValidationError("Choose the text to review.")
    with transaction.atomic():
        item = get_object_or_404(
            ReviewItem.objects.select_for_update(), prop=prop, pk=data["id"]
        )
        action = data["action"]
        if action == "reopen":
            item.status, item.decided, item.decided_by = "waiting", None, None
        else:
            fields = ("verdict", "next") if item.slot == VERDICT else ("headline", "detail")
            changed = {
                key: value.strip()
                for key, value in (data.get("content") or {}).items()
                if key in fields and value.strip() != item.content.get(key)
            }
            if any(not value for value in changed.values()):
                raise ValidationError("The text cannot be empty.")
            if changed:
                item.content = {**item.content, **changed}
                item.edited = True
            item.status = "approved" if action == "approve" else "team"
            item.decided, item.decided_by = timezone.now(), user
        item.save()
    return item


def approve_all(prop, user):
    """Approve everything still waiting in the latest version, as written."""
    latest = ReviewItem.objects.filter(prop=prop).aggregate(day=Max("day"))["day"]
    return ReviewItem.objects.filter(prop=prop, day=latest, status="waiting").update(
        status="approved", decided=timezone.now(), decided_by=user
    )


def set_rule(prop, data):
    """Switch an auto-approve family on or off. It can go on only once eligible."""
    family, enabled = data.get("family"), data.get("enabled")
    if family is None or enabled is None:
        raise ValidationError("Choose a rule and whether it is on.")
    row = next(row for row in rule_rows(prop) if row["family"] == family)
    if enabled and not row["eligible"]:
        raise ValidationError(
            f"This rule is not eligible yet. It needs {ELIGIBLE_WEEKS} reviewed "
            "weeks approved unchanged."
        )
    with transaction.atomic():
        AutoApprove.objects.update_or_create(
            prop=prop, family=family, defaults={"enabled": enabled}
        )
        if enabled:
            # Text of this family still waiting today goes through under the rule.
            latest = ReviewItem.objects.filter(prop=prop).aggregate(day=Max("day"))["day"]
            ReviewItem.objects.filter(
                prop=prop, day=latest, family=family, status="waiting"
            ).update(status="auto", decided=timezone.now())


def ask(prop, user, text):
    return ClientQuestion.objects.create(prop=prop, actor=user, text=text.strip()).pk


def answer(prop, user, data):
    item = get_object_or_404(ClientQuestion, prop=prop, pk=data["id"])
    item.reply, item.replied_by = data["reply"].strip(), user.get_username()
    item.replied = timezone.now()
    item.save(update_fields=["reply", "replied_by", "replied"])
    return item.pk
