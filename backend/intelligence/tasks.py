import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from celery import shared_task
from django.db import transaction
from django.db.models import F
from django.utils import timezone

from . import providers
from .models import Fact, Market, Partition, Property, Refresh

log = logging.getLogger(__name__)


def queue_refresh(prop):
    with transaction.atomic():
        prop = Property.objects.select_for_update().get(pk=prop.pk)
        active = Refresh.objects.filter(prop=prop, status__in=["queued", "running"])
        active.filter(touched__lt=timezone.now() - timedelta(hours=2)).update(
            status="failed", message="Refresh lease expired."
        )
        job = active.first()
        if job:
            return job
        job = Refresh.objects.create(prop=prop)
    try:
        sync_property.delay(str(job.pk))
    except Exception:
        Refresh.objects.filter(pk=job.pk, status="queued").update(
            status="failed", message="Queue unavailable. Check Redis and retry."
        )
        job.refresh_from_db()
    return job


def check_lease(job):
    if not Refresh.objects.filter(id=job.id, status="running").update(
        touched=timezone.now()
    ):
        raise providers.SourceError("Refresh superseded.")


def save_partition(job, day, search_type, reports):
    with transaction.atomic():
        check_lease(job)
        part, _ = Partition.objects.update_or_create(
            prop_id=job.prop_id,
            day=day,
            search_type=search_type,
            defaults={
                "source": reports,
                "truncated": len(reports["detail"]) >= providers.detail_limit(),
            },
        )
        Fact.objects.filter(partition=part).delete()
        for grain, rows in reports.items():

            def facts():
                for row in rows:
                    dims = dict(zip(providers.DIMENSIONS[grain], row["keys"]))
                    yield Fact(
                        partition=part,
                        detail=grain == "detail",
                        country=dims["country"].lower(),
                        device=dims["device"].lower(),
                        keyword=dims.get("query", ""),
                        page=dims.get("page", ""),
                        clicks=row["clicks"],
                        impressions=row["impressions"],
                        position_sum=row["position"] * row["impressions"],
                    )

            from itertools import batched

            for batch in batched(facts(), 1000):
                Fact.objects.bulk_create(batch, batch_size=1000)
        Property.objects.filter(pk=job.prop_id).update(generation=F("generation") + 1)


def sync_gsc(job, pool):
    prop = job.prop
    headers = providers.gsc_token(prop.credential)
    last = datetime.now(ZoneInfo("America/Los_Angeles")).date() - timedelta(days=3)
    first = last - timedelta(days=55)
    for kind in prop.search_types or ["web"]:
        existing = set(
            Partition.objects.filter(
                prop=prop, search_type=kind, day__range=[first, last]
            ).values_list("day", flat=True)
        )
        for offset in range(56):
            day = last - timedelta(days=offset)
            if day in existing and offset >= 3:
                continue
            check_lease(job)
            pending = {
                grain: pool.submit(
                    providers.report, prop.site, headers, day, kind, grain
                )
                for grain in providers.DIMENSIONS
            }
            save_partition(
                job, day, kind, {grain: f.result() for grain, f in pending.items()}
            )
    Property.objects.filter(pk=prop.id).update(
        last_gsc=timezone.now(), generation=F("generation") + 1
    )


@shared_task
def sync_property(job_id):
    if not Refresh.objects.filter(pk=job_id, status="queued").update(
        status="running", touched=timezone.now()
    ):
        return
    job = Refresh.objects.select_related("prop").get(pk=job_id)
    prop = job.prop
    errors = []
    completed = 0

    def failure(label, exc):
        msg = (
            str(exc)
            if isinstance(exc, providers.SourceError)
            else "Unexpected worker failure."
        )
        errors.append(f"{label}: {msg}")
        log.warning(
            "Refresh %s source %s exception %s", job.id, label, type(exc).__name__
        )

    with ThreadPoolExecutor(max_workers=3) as pool:
        market = None
        if (
            prop.brand
            and prop.category
            and (
                not prop.last_sos or timezone.now() - prop.last_sos > timedelta(days=1)
            )
        ):
            market = pool.submit(providers.market_snapshot, prop)
        try:
            sync_gsc(job, pool)
            completed += 1
        except Exception as exc:
            failure("Search Console", exc)
        if market:
            try:
                payload = market.result()
                with transaction.atomic():
                    check_lease(job)
                    Market.objects.create(prop=prop, payload=payload)
                    Property.objects.filter(pk=prop.id).update(
                        last_sos=timezone.now(), generation=F("generation") + 1
                    )
                completed += 1
                if payload["status"] == "partial":
                    errors.append("Share of Search returned partial coverage.")
            except Exception as exc:
                failure("Share of Search", exc)
    status = ("partial" if completed else "failed") if errors else "complete"
    Refresh.objects.filter(pk=job_id, status="running").update(
        status=status, message=" ".join(errors), touched=timezone.now()
    )
    if completed:
        from .analytics import prepare_reports

        prop.refresh_from_db()
        prepare_reports(prop)


@shared_task
def refresh_all():
    for prop in Property.objects.iterator():
        queue_refresh(prop)
