from django.core.management.base import BaseCommand

from intelligence.analytics import prepare_reports
from intelligence.models import Property


class Command(BaseCommand):
    help = "Recompute default dashboard reports from stored data without calling external providers."

    def add_arguments(self, parser):
        parser.add_argument("property_id", type=int)

    def handle(self, **options):
        prop = Property.objects.get(pk=options["property_id"])
        prepare_reports(prop)
        self.stdout.write("Seven default reports prepared.")
