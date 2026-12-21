"""Past review history for a product demo of the review queue.

The text is real: for yesterday and for the same weekday in each of the five
weeks before, organIQ writes what it would have written that morning from the
Search Console data stored up to then. Only the team's side is invented: each
piece is marked approved by a team member a few minutes after it was written.
Rules that this history makes eligible can then be switched on, and today's
text is written as the daily job would write it.

Every row added is listed in one audit entry, so `--remove` deletes exactly
these rows and switches the rules back off. Each morning is saved on its own,
because writing six of them takes minutes and a hosted database may drop a
connection held that long.
"""

from datetime import datetime, time, timedelta

from django.core.management.base import BaseCommand, CommandError
from django.db import DatabaseError, connection, transaction

from intelligence import review
from intelligence.analytics import default_filters
from intelligence.models import (
    AuditEntry,
    AutoApprove,
    Edition,
    Property,
    ReviewItem,
    WorkspaceRole,
)

MARK = "demo.reviews"
WEEKS = 5


class Command(BaseCommand):
    help = "Add or remove sample review history for a property."

    def add_arguments(self, p):
        p.add_argument("property_id", type=int)
        p.add_argument("--remove", action="store_true", help="Delete the sample rows.")
        p.add_argument(
            "--on",
            default="",
            help="Auto-approve rules to switch on when this history makes them "
            "eligible, such as demand,crawl. None by default: the team approves.",
        )
        p.add_argument(
            "--dry-run", action="store_true", help="Show the result and save nothing."
        )

    def handle(self, **o):
        prop = Property.objects.select_related("client").get(pk=o["property_id"])
        seeded = AuditEntry.objects.filter(prop=prop, event=MARK)
        if o["remove"]:
            return self.remove(prop, seeded)
        if seeded.exists():
            raise CommandError("Sample review history is already added. Use --remove.")
        wanted = [name for name in o["on"].split(",") if name]
        if not o["dry_run"]:
            return self.add(prop, wanted)
        with transaction.atomic():
            self.add(prop, wanted)
            self.show(prop)
            transaction.set_rollback(True)

    @transaction.atomic
    def remove(self, prop, seeded):
        items, rules = [], []
        for entry in seeded:
            items += entry.details.get("items", [])
            rules += entry.details.get("rules", [])
        mine = ReviewItem.objects.filter(prop=prop, pk__in=items)
        days = set(mine.values_list("day", flat=True))
        removed = mine.delete()[0]
        # A version goes with its text, unless other text of that day remains.
        kept = set(
            ReviewItem.objects.filter(prop=prop, day__in=days).values_list("day", flat=True)
        )
        Edition.objects.filter(prop=prop, day__in=days - kept).delete()
        AutoApprove.objects.filter(prop=prop, family__in=rules).update(enabled=False)
        seeded.delete()
        self.stdout.write(f"Removed {removed} reviewed texts; switched off {len(rules)} rules.")

    def add(self, prop, wanted):
        lead = (
            WorkspaceRole.objects.filter(client=prop.client, role="admin")
            .select_related("user")
            .order_by("-pk")
            .first()
        )
        approver = lead.user if lead else prop.client.members.order_by("pk").first()
        if not approver:
            raise CommandError("The workspace needs a member to mark text approved.")
        base = default_filters(prop)
        today = review.today_ist()
        if ReviewItem.objects.filter(prop=prop, day__lt=today).exists():
            raise CommandError("This property already has review history.")
        mornings = [today - timedelta(days=1 + 7 * week) for week in range(WEEKS, -1, -1)]
        entry = AuditEntry.objects.create(
            prop=prop, event=MARK, details={"items": [], "rules": []}
        )
        made = entry.details["items"]
        for index, morning in enumerate(mornings):
            # The same lag behind the data as today's run has.
            end = base["end"] - (today - morning)
            written = datetime.combine(
                morning, time(10, 1 + (index * 3) % 7), tzinfo=review.IST
            )
            window = {**base, "start": end - timedelta(days=6), "end": end}
            made += self.steady(lambda: self.morning(prop, window, written, approver, index))
            entry.save(update_fields=["details"])
        ready = {row["family"] for row in review.rule_rows(prop) if row["eligible"]}
        rules = [family for family in wanted if family in ready]
        for family in rules:
            review.set_rule(prop, {"family": family, "enabled": True})
        entry.details["rules"] = rules
        entry.save(update_fields=["details"])
        self.steady(lambda: review.write_daily(prop))
        self.stdout.write(
            f"Added {len(made)} reviewed texts over {len(mornings)} mornings, "
            f"switched on {', '.join(rules) or 'no rules'}, and wrote today's text."
        )

    @transaction.atomic
    def morning(self, prop, window, written, approver, index):
        made = review.write_daily(prop, window, written, [])
        for step, pk in enumerate(made):
            ReviewItem.objects.filter(pk=pk).update(
                status="approved",
                decided_by=approver,
                decided=written + timedelta(minutes=3 + 2 * step + index % 3),
            )
        return made

    def steady(self, work):
        """Run one saved step, once more on a fresh connection if it was dropped."""
        try:
            return work()
        except DatabaseError:
            if connection.in_atomic_block:
                raise
            connection.close()
            return work()

    def show(self, prop):
        for item in ReviewItem.objects.filter(prop=prop).order_by("day", "pk"):
            text = item.content.get("verdict") or item.content.get("headline")
            self.stdout.write(
                f"{item.day} {item.status:8} {item.family:8} {item.slot[6:]:22} "
                f"{item.reason} | {text}"
            )
        for row in review.rule_rows(prop):
            self.stdout.write(f"rule {row['family']:10} on={row['enabled']} {row['detail']}")
