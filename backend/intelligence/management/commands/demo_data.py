"""Sample alerts and recommendations for a product demo.

Alert numbers are real: each alert is a day range on which its rule fired on
stored Search Console data. Recommendation verdicts are measured by the app as
usual. Only the team's side is invented: who acknowledged what, the notes, and
the recommendations themselves. Everything added is listed in one audit entry
so `--remove` deletes exactly these rows.
"""

from datetime import date, datetime, time, timedelta, timezone as tz
from types import SimpleNamespace

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from intelligence.analytics import default_filters, latest_sections
from intelligence.models import (
    AlertEvent,
    AlertRule,
    Annotation,
    AuditEntry,
    Property,
)
from intelligence.monitoring import rule_evidence, rule_inputs

MARK = "demo.seeded"
SAMPLE = " Sample entry for the demo."
SEARCH, JOBS, CAREER = "search", "job", "career"

# key: (section, metric, percent, days in a row, lowest daily impressions, severity)
RULES = {
    "site_clicks": (None, "clicks", 15, 2, 1000, "high"),
    "site_impressions": (None, "impressions", 10, 2, 1000, "medium"),
    "site_position": (None, "position", 10, 3, 1000, "medium"),
    "search_clicks": (SEARCH, "clicks", 20, 2, 100, "medium"),
    "search_impressions": (SEARCH, "impressions", 10, 2, 100, "high"),
    "search_ctr": (SEARCH, "ctr", 10, 3, 100, "high"),
    "career_clicks": (CAREER, "clicks", 50, 3, 100, "high"),
}
# rule, a day inside the firing run, hours until acknowledged (None: never),
# member (0 or 1), final status, assigned, note
ALERTS = [
    ("search_ctr", "2026-12-04", None, 0, "open", False, ""),
    ("search_impressions", "2026-12-12", None, 0, "open", False, ""),
    ("site_impressions", "2026-12-10", None, 0, "open", False, ""),
    (
        "career_clicks",
        "2026-10-15",
        4,
        0,
        "open",
        True,
        "Still investigating (keep open): Articles under /career-advice/ still load, "
        "but Google has sent almost no clicks since 30 Sep. Checking index status in "
        "Search Console.",
    ),
    (
        "site_position",
        "2026-12-02",
        6,
        1,
        "open",
        True,
        "Still investigating (keep open): Checking whether head terms slipped or the "
        "query mix changed.",
    ),
    (
        "site_clicks",
        "2026-10-09",
        3,
        0,
        "dismissed",
        False,
        "Expected change: Career Guide traffic stopped on 30 Sep, so the 4-week "
        "baseline is still high.",
    ),
    (
        "site_clicks",
        "2026-10-20",
        2,
        1,
        "dismissed",
        False,
        "Expected change: Dussehra holiday week (20 Oct).",
    ),
    (
        "site_clicks",
        "2026-10-27",
        26,
        0,
        "dismissed",
        False,
        "False alarm: Stopped on 30 Oct with no change on our side.",
    ),
    (
        "site_clicks",
        "2026-11-07",
        5,
        1,
        "dismissed",
        False,
        "Expected change: Diwali week (8 Nov).",
    ),
    (
        "site_clicks",
        "2026-11-20",
        6,
        0,
        "resolved",
        False,
        "We're fixing it: Job detail pages were down on 22 to 28 Nov too. Logged a "
        "recommendation. · Linked: Expired jobs return 410",
    ),
    (
        "search_clicks",
        "2026-10-12",
        7,
        1,
        "resolved",
        False,
        "We're fixing it: Title test went live on 14 Oct. · Linked: Titles: role + "
        "city + job count",
    ),
    (
        "search_clicks",
        "2026-12-05",
        4,
        0,
        "resolved",
        False,
        "We're fixing it: Covered by the WFH work-mode test, live since 3 Dec. Verdict "
        "due 31 Dec. · Linked: WFH pages filter by work mode (A/B)",
    ),
]
# Alerts that should read "due in N hours" on demo day: hours since they opened.
DUE = {"search_impressions": 20, "site_impressions": 52}
# title, section, kind, shared, live (None: waiting for dev), what changes and why
RECOMMENDATIONS = [
    (
        "WFH pages filter by work mode (A/B)",
        SEARCH,
        "experiment",
        "2026-11-27",
        "2026-12-03",
        "Half of the work-from-home listing pages list only remote roles.",
    ),
    (
        "Junk and typo pages return 404 / 410",
        SEARCH,
        "release",
        "2026-11-27",
        "2026-12-01",
        "Listing URLs for misspelt cities and roles stop returning a thin page.",
    ),
    (
        "Expired jobs return 410",
        JOBS,
        "proposal",
        "2026-12-01",
        None,
        "Closed job pages answer 410 so Google drops them sooner.",
    ),
    (
        "JobPosting schema with ISO dates",
        JOBS,
        "proposal",
        "2026-12-01",
        None,
        "datePosted and validThrough use full ISO 8601 dates.",
    ),
    (
        "Check index status of /career-advice/ articles",
        CAREER,
        "proposal",
        "2026-12-15",
        None,
        "Google has sent these articles almost no clicks since 30 Sep. Inspect a "
        "sample in Search Console and resubmit the sitemap.",
    ),
    (
        "Drop day from title dates",
        SEARCH,
        "release",
        "2026-10-20",
        "2026-11-04",
        "Listing titles show month and year only, so they stop changing daily.",
    ),
    (
        "Shorter meta descriptions",
        JOBS,
        "release",
        "2026-10-08",
        "2026-10-15",
        "Job page descriptions are cut to 120 characters.",
    ),
    (
        "Titles: role + city + job count",
        SEARCH,
        "experiment",
        "2026-10-06",
        "2026-10-14",
        "Listing titles lead with the role and city, then the number of open jobs.",
    ),
    (
        "Related-jobs links on job pages",
        JOBS,
        "release",
        "2026-09-29",
        "2026-10-07",
        "Each job page links to eight similar open jobs.",
    ),
]


def rule_name(section, metric, relative, days):
    """The wording the app's own suggested rules use."""
    subject = {"ctr": "CTR"}.get(metric, metric)
    verb = {"ctr": "falls", "position": "slips"}.get(metric, "fall")
    where = section.name if section else "Average" if metric == "position" else "Site"
    return f"{where} {subject} {verb} {relative}% for {days} days"


def morning(day, hours=0):
    """When the daily check would have seen `day`: two days later, early."""
    return datetime.combine(day + timedelta(days=2), time(6, 10), tz.utc) + timedelta(
        hours=hours
    )


class Command(BaseCommand):
    help = "Add or remove sample alerts and recommendations for a demo."

    def add_arguments(self, p):
        p.add_argument("property_id", type=int)
        p.add_argument("--remove", action="store_true", help="Delete the sample rows.")
        p.add_argument(
            "--refresh",
            action="store_true",
            help="Remove and add again, so 'due in' times are current.",
        )

    @transaction.atomic
    def handle(self, **o):
        prop = Property.objects.select_for_update().get(pk=o["property_id"])
        seeded = AuditEntry.objects.filter(prop=prop, event=MARK)
        if o["remove"] or o["refresh"]:
            self.remove(seeded)
            if o["remove"]:
                return
        elif seeded.exists():
            raise CommandError("Sample data is already added. Use --refresh or --remove.")
        self.add(prop)

    def remove(self, seeded):
        made = {"events": [], "rules": [], "notes": [], "audits": []}
        for entry in seeded:
            for key in made:
                made[key] += entry.details.get(key, [])
        AuditEntry.objects.filter(pk__in=made["audits"]).delete()
        AlertEvent.objects.filter(pk__in=made["events"]).delete()
        # A rule the team has since used keeps its other alerts, so it stays.
        AlertRule.objects.filter(pk__in=made["rules"], alertevent__isnull=True).delete()
        Annotation.objects.filter(pk__in=made["notes"]).delete()
        seeded.delete()
        self.stdout.write(
            "Removed %d alerts and %d recommendations."
            % (len(made["events"]), len(made["notes"]))
        )

    def add(self, prop):
        members = list(prop.client.members.order_by("pk")[:2])
        if not members:
            raise CommandError("The workspace needs a member to act as the team.")
        f = default_filters(prop, (prop.search_types or ["web"])[0])
        sections = {}
        for section in latest_sections(prop):
            for key in (SEARCH, JOBS, CAREER):
                if not section.parent_id and key in section.name.lower():
                    sections.setdefault(key, section)
        made = {"events": [], "rules": [], "notes": [], "audits": []}
        now = timezone.now()
        earliest = date(2026, 9, 1)

        rules, inputs = {}, {}
        for key, (where, metric, relative, days, volume, severity) in RULES.items():
            if where and where not in sections:
                continue
            section = sections.get(where)
            fields = dict(
                section=section,
                metric=metric,
                relative=relative,
                persistence=days,
                min_volume=volume,
            )
            rule = AlertRule.objects.filter(prop=prop, **fields).order_by("pk").first()
            if not rule:
                rule = AlertRule.objects.create(
                    prop=prop,
                    actor=members[0],
                    name=rule_name(section, metric, relative, days),
                    absolute=0,
                    severity=severity,
                    **fields,
                )
                made["rules"].append(rule.pk)
            rules[key] = rule
            inputs[key] = rule_inputs(
                prop, f, rule.section_id, earliest, f["end"]
            )

        for key, inside, wait, who, status, assigned, note in ALERTS:
            rule = rules.get(key)
            if not rule:
                continue
            daily, present = inputs[key]
            probe = SimpleNamespace(
                metric=rule.metric,
                absolute=0,
                relative=rule.relative,
                min_volume=rule.min_volume,
                persistence=rule.persistence,
            )

            def fires(day, daily=daily, present=present, probe=probe):
                return rule_evidence(daily, present, probe, day) is not None

            last = date.fromisoformat(inside)
            if not fires(last):
                self.stdout.write(f"Skipped {rule.name} on {inside}: it did not fire.")
                continue
            first = last
            while fires(first - timedelta(days=1)):
                first -= timedelta(days=1)
            while fires(last + timedelta(days=1)):
                last += timedelta(days=1)
            start = first - timedelta(days=rule.persistence - 1)
            if AlertEvent.objects.filter(rule=rule, first_day=start).exists():
                continue
            member = members[who % len(members)]
            event = AlertEvent.objects.create(
                prop=prop,
                rule=rule,
                first_day=start,
                last_day=last,
                evidence=rule_evidence(daily, present, probe, last),
                status=status,
                owner=member.get_username() if assigned else "",
                reason=note,
            )
            opened = (
                now - timedelta(hours=DUE[key]) if key in DUE and wait is None else morning(first)
            )
            AlertEvent.objects.filter(pk=event.pk).update(created=opened)
            made["events"].append(event.pk)
            if wait is not None:
                entry = AuditEntry.objects.create(
                    prop=prop,
                    actor=member,
                    event="alerts.saved",
                    details={"id": event.pk, "change": {"status": status}},
                )
                AuditEntry.objects.filter(pk=entry.pk).update(
                    created=opened + timedelta(hours=wait)
                )
                made["audits"].append(entry.pk)

        for index, (title, where, kind, shared, live, why) in enumerate(RECOMMENDATIONS):
            if where not in sections:
                continue
            note = Annotation.objects.create(
                prop=prop,
                actor=members[index % len(members)],
                day=date.fromisoformat(live or shared),
                title=title,
                kind=kind,
                note=why + SAMPLE,
                section=sections[where],
            )
            Annotation.objects.filter(pk=note.pk).update(
                created=datetime.combine(date.fromisoformat(shared), time(10, 30), tz.utc)
            )
            made["notes"].append(note.pk)

        AuditEntry.objects.create(prop=prop, event=MARK, details=made)
        self.stdout.write(
            "Added %d alerts on %d rules (%d new) and %d recommendations."
            % (len(made["events"]), len(rules), len(made["rules"]), len(made["notes"]))
        )
