"""The daily run on a clock, without a queue.

A deployment with Redis has Celery beat for this. Without one, the web process
checks every few minutes whether today's run is due and does it in a thread.
A server that was asleep at the set time runs it when it next wakes, and a row
in the audit log makes sure two servers sharing a database run it only once.

`manage.py daily_run` does the same work from cron or Task Scheduler.
"""

import logging
import os
import threading
import time
from datetime import datetime, timedelta
from datetime import time as clock

from django.db import close_old_connections, transaction
from django.utils import timezone

from .models import AuditEntry, Property
from .review import IST

log = logging.getLogger(__name__)
EVENT = "daily.run"
CHECK_EVERY = 600  # Seconds between looks at the clock.
RETRY_AFTER = timedelta(hours=2)
TRIES = 3


def run_at():
    """The India time after which the day's run is due, 09:30 unless set."""
    hour, _, minute = os.getenv("ORGANIQ_DAILY_AT", "09:30").partition(":")
    return clock(int(hour), int(minute or 0))


def claim(prop, now=None, force=False):
    """Take today's run for this property, or None when it is not ours to do."""
    now = now or timezone.now()
    local = now.astimezone(IST)
    if not force and local.time() < run_at():
        return None
    with transaction.atomic():
        Property.objects.select_for_update().get(pk=prop.pk)
        today = list(
            AuditEntry.objects.filter(
                prop=prop, event=EVENT, details__day=local.date().isoformat()
            ).order_by("created")
        )
        if not force:
            if any(entry.details.get("status") == "complete" for entry in today):
                return None
            if len(today) >= TRIES:
                return None
            if today and now - today[-1].created < RETRY_AFTER:
                return None
        return AuditEntry.objects.create(
            prop=prop,
            event=EVENT,
            details={"day": local.date().isoformat(), "status": "started"},
        )


def run(prop, now=None, force=False):
    """Do today's run if it is due. Returns its audit entry, or None."""
    from .tasks import run_daily

    entry = claim(prop, now, force)
    if not entry:
        return None
    try:
        job = run_daily(prop)
        status = "complete" if job.status in ("complete", "partial") else "failed"
        entry.details.update(status=status, sync=job.status, message=job.message)
    except Exception as exc:
        log.exception("Daily run failed for property %s", prop.pk)
        entry.details.update(status="failed", message=type(exc).__name__)
    entry.save(update_fields=["details"])
    return entry


def tick():
    for prop in Property.objects.all():
        run(prop)


def loop():
    time.sleep(60)  # Let the server finish starting.
    while True:
        close_old_connections()
        try:
            tick()
        except Exception:
            log.exception("Daily scheduler check failed")
        finally:
            close_old_connections()
        time.sleep(CHECK_EVERY)


def start():
    threading.Thread(target=loop, name="organiq-daily", daemon=True).start()
