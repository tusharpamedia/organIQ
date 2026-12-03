from datetime import date, timedelta
from urllib.parse import quote

from django.core.management.base import BaseCommand, CommandError

from intelligence import providers


class Command(BaseCommand):
    help = "Verify Google OAuth and read-only GSC access. Print only counts, date coverage and field names."

    def add_arguments(self, parser):
        parser.add_argument("--credential", default="default")

    def handle(self, **options):
        try:
            headers = providers.gsc_token(options["credential"])
            available = providers.sites(headers)
            self.stdout.write(
                f"Google OAuth accepted. Verified properties: {len(available)}."
            )
            if available:
                site = quote(available[0], safe="")
                end = date.today()
                data = providers.fetch(
                    "POST",
                    f"{providers.GSC_BASE}/sites/{site}/searchAnalytics/query",
                    headers=headers,
                    json={
                        "startDate": str(end - timedelta(days=30)),
                        "endDate": str(end),
                        "dimensions": ["date"],
                        "type": "web",
                        "dataState": "final",
                    },
                    timeout=40,
                )
                rows = data.get("rows", [])
                self.stdout.write(
                    f"Reported dates: {len(rows)}. Latest: {max((r['keys'][0] for r in rows), default='unavailable')}."
                )
        except providers.SourceError as exc:
            raise CommandError(str(exc)) from None
