from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from intelligence.models import Property, WorkspaceRole
from intelligence.monitoring import audit


class Command(BaseCommand):
    help = "Assign a role to an existing member of a property's client."

    def add_arguments(self, p):
        p.add_argument("property_id", type=int)
        p.add_argument("username")
        p.add_argument("role", choices=["admin", "analyst", "viewer"])

    @transaction.atomic
    def handle(self, **o):
        prop = Property.objects.get(pk=o["property_id"])
        user = prop.client.members.filter(username=o["username"]).first()
        if not user:
            raise CommandError("User is not an existing member.")
        WorkspaceRole.objects.update_or_create(
            client=prop.client, user=user, defaults={"role": o["role"]}
        )
        audit(
            prop, None, "operator.role_assigned", username=user.username, role=o["role"]
        )
        self.stdout.write("Workspace role assigned.")
