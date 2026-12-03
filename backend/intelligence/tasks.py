import logging
import os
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


def queue_refresh(prop, start=None, end=None):
    with transaction.atomic():
        prop = Property.objects.select_for_update().get(pk=prop.pk)
        active = Refresh.objects.filter(prop=prop, status__in=["queued", "running"])
        active.filter(touched__lt=timezone.now() - timedelta(hours=2)).update(
            status="failed", message="Refresh lease expired."
        )
        job = active.first()
        if job:
            if start and (job.backfill_start, job.backfill_end) != (start, end):
                raise providers.SourceError(
                    "Another refresh is active. Retry the backfill when it finishes."
                )
            return job
        job = Refresh.objects.create(prop=prop, backfill_start=start, backfill_end=end)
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
    dataset = os.getenv(f"GSC_BIGQUERY_{prop.pk}")
    headers = providers.gsc_token(
        os.getenv(f"BIGQUERY_CREDENTIAL_{prop.pk}", prop.credential)
        if dataset
        else prop.credential
    )
    missing = []
    last = datetime.now(ZoneInfo("America/Los_Angeles")).date() - timedelta(days=3)
    last = job.backfill_end or last
    first = job.backfill_start or last - timedelta(days=55)
    for kind in prop.search_types or ["web"]:
        existing = set(
            Partition.objects.filter(
                prop=prop, search_type=kind, day__range=[first, last]
            ).values_list("day", flat=True)
        )
        for offset in range((last - first).days + 1):
            day = last - timedelta(days=offset)
            if not job.backfill_start and day in existing and offset >= 3:
                continue
            check_lease(job)
            if dataset:
                from .bulk_export import import_day

                if not import_day(job, dataset, headers, day, kind):
                    missing.append(str(day))
                continue
            pending = {
                grain: pool.submit(
                    providers.report, prop.site, headers, day, kind, grain
                )
                for grain in providers.DIMENSIONS
            }
            reports = {grain: future.result() for grain, future in pending.items()}
            if not reports["totals"]:
                missing.append(str(day))
                continue
            save_partition(job, day, kind, reports)
    if missing:
        raise providers.SourceError(
            f"Source did not establish completeness for {len(missing)} partitions, starting with {missing[0]}."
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
            not job.backfill_start
            and prop.brand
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
        daily_for_property.delay(prop.pk)


@shared_task
def refresh_all():
    for prop in Property.objects.iterator():
        queue_refresh(prop)


@shared_task
def generate_insight(pk, attempt):
    from .insights import InsightError, ask_sonnet
    from .models import PeriodInsight

    owned = PeriodInsight.objects.filter(pk=pk, attempt=attempt)
    if not owned.filter(status="queued").update(
        status="running", touched=timezone.now()
    ):
        return
    try:
        findings, usage = ask_sonnet(owned.get())
        result = {"status": "ready", "findings": findings, "usage": usage}
    except InsightError as exc:
        result = {"status": "failed", "message": str(exc)}
    except Exception as exc:
        log.warning("Insight %s failed (%s)", pk, type(exc).__name__)
        result = {
            "status": "failed",
            "message": "Could not produce an evidence-backed insight. Retry generation.",
        }
    with transaction.atomic():
        if owned.filter(status="running").update(**result, touched=timezone.now()):
            from .monitoring import audit

            record = owned.select_related("prop", "requested_by").get()
            audit(
                record.prop,
                record.requested_by,
                "insight." + result["status"],
                insight=pk,
                model=record.model,
            )


@shared_task
def run_case(pk):
    from .models import Investigation
    from .monitoring import investigate

    job = Investigation.objects.filter(pk=pk)
    if not job.filter(status="queued").update(status="running", touched=timezone.now()):
        return
    case = job.select_related("prop").get()
    try:
        import json
        from django.core.serializers.json import DjangoJSONEncoder

        result = json.loads(json.dumps(investigate(case), cls=DjangoJSONEncoder))
        job.filter(status="running").update(
            status="ready", answer=result, touched=timezone.now()
        )
    except Exception as exc:
        log.warning("Investigation %s failed (%s)", pk, type(exc).__name__)
        job.filter(status="running").update(
            status="failed",
            message="Investigation did not complete. Check the worker and retry.",
            touched=timezone.now(),
        )


@shared_task
def morning_briefs():
    for pk in Property.objects.values_list("pk", flat=True):
        daily_for_property.delay(pk)


@shared_task
def daily_for_property(pk):
    from .monitoring import generate_daily

    generate_daily(Property.objects.get(pk=pk))
