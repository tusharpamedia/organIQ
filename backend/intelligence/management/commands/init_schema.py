from django.core.management.base import BaseCommand
from django.db import connection


class Command(BaseCommand):
    help = "Create the isolated OrganIQ namespace. Does not change existing tables."

    def handle(self, **options):
        if connection.vendor == "postgresql":
            with connection.cursor() as cursor:
                cursor.execute("CREATE SCHEMA IF NOT EXISTS organiq")
                cursor.execute("SELECT current_schema()")
                if cursor.fetchone()[0] != "organiq":
                    raise RuntimeError("Expected the organiq search path.")
        self.stdout.write("OrganIQ namespace ready")
