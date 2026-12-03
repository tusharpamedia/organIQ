import csv
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from rest_framework.exceptions import ValidationError

from intelligence.models import Annotation, Property
from intelligence.workspace_api import AnnotationFields, make_note, validated
from intelligence.access import require_role


class Command(BaseCommand):
    help = "Import approved dated events from a CSV with day,title,kind,note and optional section/control IDs."

    def add_arguments(self, p):
        p.add_argument("property_id", type=int)
        p.add_argument("file", type=Path)
        p.add_argument("--actor", required=True)

    @transaction.atomic
    def handle(self, **opts):
        prop = Property.objects.select_for_update().get(pk=opts["property_id"])
        user = prop.client.members.filter(username=opts["actor"]).first()
        if not user:
            raise CommandError("Actor is not a workspace member.")
        require_role(prop, user)
        added = 0
        with opts["file"].open(encoding="utf-8-sig", newline="") as fh:
            for n, row in enumerate(csv.DictReader(fh), 2):
                try:
                    data = validated(
                        AnnotationFields, {k: v for k, v in row.items() if v}
                    )
                    if Annotation.objects.filter(
                        prop=prop,
                        day=data["day"],
                        title=data["title"],
                        kind=data["kind"],
                        section_id=data.get("section"),
                        note=data.get("note", ""),
                        control_id=data.get("control"),
                    ).exists():
                        continue
                    make_note(prop, user, data)
                    added += 1
                except ValidationError as exc:
                    raise CommandError(
                        f"Invalid annotation on line {n}: {exc.detail}"
                    ) from None
        self.stdout.write(f"Imported {added} annotations.")
