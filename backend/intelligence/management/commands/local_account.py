import os
import secrets

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction


class Command(BaseCommand):
    help = "Create a regular workspace login and write its generated password to an owner-only local file."

    def add_arguments(self, p):
        p.add_argument("--username", required=True)

    def handle(self, **args):
        name = args["username"]
        if not name.isascii() or not name.replace("-", "").isalnum():
            raise CommandError("Use an alphanumeric username with optional hyphens.")
        local = settings.ROOT / ".local"
        local.mkdir(exist_ok=True, mode=0o700)
        dest = local / (name + "-login.txt")
        password = secrets.token_urlsafe(26)
        with transaction.atomic():
            users = get_user_model().objects
            if users.filter(username=name).exists():
                raise CommandError(
                    "Username exists. Use changepassword to reset its password."
                )
            users.create_user(name, password=password)
            try:
                fd = os.open(dest, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            except FileExistsError:
                raise CommandError("Local login file already exists.") from None
            with os.fdopen(fd, "w") as out:
                out.write(f"Username: {name}\nPassword: {password}\n")
        self.stdout.write(f"Credentials saved in {dest}")
