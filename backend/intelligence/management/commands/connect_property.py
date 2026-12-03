from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from intelligence.models import Client, Property, WorkspaceRole
from intelligence.providers import SourceError, gsc_token, sites


class Command(BaseCommand):
    help = "List Google-authorised properties, or explicitly assign one to a client and member."

    def add_arguments(self, p):
        for key in ["client", "user", "site", "brand", "category"]:
            p.add_argument("--" + key)
        p.add_argument("--credential", default="default")
        p.add_argument("--city", action="append", default=[])
        p.add_argument("--competitor", action="append", default=[])
        p.add_argument(
            "--search-type", action="append", choices=["web", "image", "video", "news"]
        )
        p.add_argument("--list", action="store_true")

    def handle(self, **o):
        try:
            available = sites(gsc_token(o["credential"]))
        except SourceError as e:
            raise CommandError(str(e)) from None
        if o["list"]:
            self.stdout.write("\n".join(available) or "No verified properties.")
            return
        if (
            not all(o[k] for k in ("site", "client", "user"))
            or o["site"] not in available
        ):
            raise CommandError(
                "Supply an authorised --site, --client and existing --user."
            )
        if len(o["competitor"]) > 20:
            raise CommandError("At most 20 competitors.")
        try:
            user = get_user_model().objects.get(username=o["user"])
        except get_user_model().DoesNotExist:
            raise CommandError("User does not exist.") from None
        with transaction.atomic():
            client, _ = Client.objects.get_or_create(name=o["client"])
            client.members.add(user)
            WorkspaceRole.objects.get_or_create(
                client=client, user=user, defaults={"role": "admin"}
            )
            p, created = Property.objects.get_or_create(
                client=client,
                site=o["site"],
                defaults={
                    "brand": o["brand"] or "",
                    "category": o["category"] or "",
                    "credential": o["credential"],
                    "cities": o["city"],
                    "competitors": o["competitor"],
                    "search_types": o["search_type"] or ["web"],
                },
            )
            if not created:
                raise CommandError(
                    "Property already connected. Existing membership and settings preserved."
                )
        self.stdout.write(f"Connected property {p.pk}.")
