import os

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from intelligence.models import Property, WorkspaceRole
from intelligence.monitoring import audit

VARIABLE = "ORGANIQ_LOGIN_PASSWORD"


class Command(BaseCommand):
    help = (
        "Create a login for a property's workspace with a chosen role: admin or "
        "analyst for the SEO team, viewer for the client. The password is read "
        f"from the {VARIABLE} environment variable, so it is never stored in the "
        "repository or shown in the output."
    )

    def add_arguments(self, p):
        p.add_argument("property_id", type=int)
        p.add_argument("username", help="The name typed at sign-in; an email works.")
        p.add_argument("role", choices=["admin", "analyst", "viewer"])
        p.add_argument(
            "--reset",
            action="store_true",
            help="Change the password and role of a login that already exists.",
        )

    @transaction.atomic
    def handle(self, **o):
        password = os.environ.get(VARIABLE, "")
        if len(password) < 8:
            raise CommandError(f"Set {VARIABLE} to a password of 8 or more characters.")
        prop = Property.objects.select_related("client").get(pk=o["property_id"])
        users = get_user_model().objects
        user = users.filter(username=o["username"]).first()
        if user and not o["reset"]:
            raise CommandError("This login exists. Pass --reset to change it.")
        if user:
            user.set_password(password)
            user.save(update_fields=["password"])
        else:
            email = o["username"] if "@" in o["username"] else ""
            user = users.create_user(o["username"], email=email, password=password)
        prop.client.members.add(user)
        WorkspaceRole.objects.update_or_create(
            client=prop.client, user=user, defaults={"role": o["role"]}
        )
        audit(prop, None, "operator.login_created", username=user.username, role=o["role"])
        self.stdout.write(f"{o['role'].title()} login ready for {prop.client.name}.")
