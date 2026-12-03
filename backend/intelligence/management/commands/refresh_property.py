from django.core.management.base import BaseCommand, CommandError

from intelligence.models import Property
from intelligence.tasks import queue_refresh


class Command(BaseCommand):
    help = "Enqueue a property refresh without going through the dashboard."

    def add_arguments(self, p):
        p.add_argument("property_id", type=int)

    def handle(self, **o):
        try:
            p = Property.objects.get(pk=o["property_id"])
        except Property.DoesNotExist:
            raise CommandError("Unknown property.") from None
        job = queue_refresh(p)
        self.stdout.write(f"{job.id} {job.status} {job.message}")
