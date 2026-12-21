import os
import sys

from django.apps import AppConfig
from django.conf import settings


def serving():
    """True in the one process that answers requests: not a command or a reloader."""
    if "runserver" in sys.argv:
        # The development server's reloader starts a child that does the serving.
        return os.environ.get("RUN_MAIN") == "true" or "--noreload" in sys.argv
    return os.path.basename(sys.argv[0]).startswith("gunicorn")


class IntelligenceConfig(AppConfig):
    name = "intelligence"

    def ready(self):
        if settings.DAILY_SCHEDULER and serving():
            from . import scheduler

            scheduler.start()
