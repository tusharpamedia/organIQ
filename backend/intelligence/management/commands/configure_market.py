from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import F

from intelligence.models import Property


class Command(BaseCommand):
    help = "Configure the explicit SOS comparison set and cities for the next refresh."

    def add_arguments(self, p):
        p.add_argument("property_id", type=int)
        p.add_argument("--competitor", action="append", default=[])
        p.add_argument("--city", action="append", default=[])

    def handle(self, **o):
        if len(o["competitor"]) > 20:
            raise CommandError("At most 20 competitors.")
        with transaction.atomic():
            prop = Property.objects.select_for_update().get(pk=o["property_id"])
            prop.competitors = list(dict.fromkeys(o["competitor"]))
            prop.cities = list(dict.fromkeys(o["city"]))
            prop.generation = F("generation") + 1
            prop.last_sos = None
            prop.save(update_fields=["competitors", "cities", "generation", "last_sos"])
        self.stdout.write("Market scope updated. Refresh to collect the new snapshot.")
