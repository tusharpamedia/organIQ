from django.core.management.base import BaseCommand

from intelligence import scheduler
from intelligence.models import Property


class Command(BaseCommand):
    help = (
        "The morning run: read the latest days from the sources, prepare the "
        "reports, check the alert rules and write today's text for review. "
        "Safe to schedule: a property already done today is skipped."
    )

    def add_arguments(self, p):
        p.add_argument("property_id", type=int, nargs="?")
        p.add_argument(
            "--force", action="store_true", help="Run now, even if today's run is done."
        )

    def handle(self, **o):
        props = Property.objects.all()
        if o["property_id"]:
            props = props.filter(pk=o["property_id"])
        for prop in props:
            entry = scheduler.run(prop, force=o["force"])
            if not entry:
                self.stdout.write(f"{prop.site}: not due, or already run today.")
                continue
            d = entry.details
            self.stdout.write(
                f"{prop.site}: {d['status']} (sync {d.get('sync', 'did not start')}) "
                f"{d.get('message', '')}".rstrip()
            )
