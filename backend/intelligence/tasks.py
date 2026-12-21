import logging
import os
import threading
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


def broker_configured():
    return bool(os.getenv("REDIS_URL", "").strip())


def _run_locally(task, args):
    from django.db import close_old_connections

    close_old_connections()
    try:
        task(*args)
    except Exception:
        log.exception("In-process task %s failed", getattr(task, "name", task))
    finally:
        close_old_connections()


def dispatch(task, *args):
    """Use Celery when Redis is configured. Otherwise run in this process."""
    if broker_configured():
        task.delay(*args)
        return
    threading.Thread(
        target=_run_locally, args=(task, args), daemon=True
    ).start()


def queue_refresh(prop, start=None, end=None, run=True):
    """Claim the property's one refresh. With run off, the caller runs it itself."""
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
    if not run:
        return job
    try:
        dispatch(sync_property, str(job.pk))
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


def comparison_queries(prop):
    """Brand and competitor seeds that must survive the daily click cutoff."""
    names = [prop.brand, *(prop.competitors or [])]
    latest = (
        Market.objects.filter(prop=prop)
        .order_by("-captured")
        .values_list("payload", flat=True)
        .first()
    )
    entities = ((latest or {}).get("pan_india") or {}).get("entities") or []
    names.extend(
        entity.get("keyword_used") for entity in entities if isinstance(entity, dict)
    )
    queries = []
    seen = set()
    for name in names:
        text = str(name or "").strip()
        key = text.casefold()
        if text and key not in seen:
            seen.add(key)
            queries.append(text.casefold())
    return queries


def merge_seed_rows(detail, seeded, queries):
    """Replace a seed's partial top-click rows with its complete daily rows."""
    returned = {
        row["keys"][0].casefold()
        for row in seeded
        if row.get("keys") and row["keys"][0].casefold() in {q.casefold() for q in queries}
    }
    kept = [
        row
        for row in detail
        if not row.get("keys") or row["keys"][0].casefold() not in returned
    ]
    return kept + seeded


def save_partition(job, day, search_type, reports, truncated=None, preliminary=False):
    with transaction.atomic():
        check_lease(job)
        write_partition(
            job.prop_id, day, search_type, reports, truncated, preliminary
        )


def write_partition(
    prop_id, day, search_type, reports, truncated=None, preliminary=False
):
    if truncated is None:
        truncated = len(reports["detail"]) >= providers.detail_limit()
    with transaction.atomic():
        part, _ = Partition.objects.update_or_create(
            prop_id=prop_id,
            day=day,
            search_type=search_type,
            defaults={
                "source": reports,
                "truncated": truncated,
                "preliminary": preliminary,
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
        Property.objects.filter(pk=prop_id).update(generation=F("generation") + 1)


# Recent days are read again on every sync because Google revises fresh data
# until it is finalized, usually two to three days later.
REFETCH_DAYS = 5


def pacific_today():
    return datetime.now(ZoneInfo("America/Los_Angeles")).date()


def final_reporting_day():
    """Last Pacific date whose Search Console data Google has finalized."""
    return pacific_today() - timedelta(days=3)


def latest_reporting_day():
    """Last Pacific date for which Search Console can return fresh data."""
    return pacific_today() - timedelta(days=1)


def is_preliminary(day):
    return day > final_reporting_day()


def store_day(prop, headers, day, kind):
    """Read one live Search Console day and replace its local partition."""
    reports = {
        grain: providers.report(prop.site, headers, day, kind, grain)
        for grain in providers.DIMENSIONS
    }
    if not reports["totals"]:
        return False
    capped = len(reports["detail"]) >= providers.detail_limit()
    queries = comparison_queries(prop) if kind == "web" else []
    if queries:
        seeded = providers.report(prop.site, headers, day, kind, "detail", queries)
        reports["detail"] = merge_seed_rows(reports["detail"], seeded, queries)
    write_partition(prop.pk, day, kind, reports, capped, is_preliminary(day))
    return True


def ensure_reported_days(prop, windows, search_type):
    """Store missing days, and re-read stored fresh days Google has since finalized."""
    last = latest_reporting_day()
    needed = []
    seen = set()
    for start, end in windows:
        day = start if not isinstance(start, str) else datetime.fromisoformat(start).date()
        end = end if not isinstance(end, str) else datetime.fromisoformat(end).date()
        end = min(end, last)
        if end < day:
            continue
        stored = {
            stored_day
            for stored_day, preliminary in Partition.objects.filter(
                prop=prop, search_type=search_type, day__range=(day, end)
            ).values_list("day", "preliminary")
            if not preliminary or is_preliminary(stored_day)
        }
        while day <= end:
            if day not in stored and day not in seen:
                seen.add(day)
                needed.append(day)
            day += timedelta(days=1)
    if not needed:
        return 0
    headers = providers.gsc_token(prop.credential)
    stored_count = 0
    for day in needed:
        if store_day(prop, headers, day, search_type):
            stored_count += 1
    if stored_count:
        Property.objects.filter(pk=prop.pk).update(last_gsc=timezone.now())
        prop.refresh_from_db()
    return stored_count


def sync_gsc(job, pool):
    prop = job.prop
    dataset = os.getenv(f"GSC_BIGQUERY_{prop.pk}")
    headers = providers.gsc_token(
        os.getenv(f"BIGQUERY_CREDENTIAL_{prop.pk}", prop.credential)
        if dataset
        else prop.credential
    )
    missing = []
    latest = latest_reporting_day()
    last = job.backfill_end or latest
    first = job.backfill_start or last - timedelta(days=95)
    recent = latest - timedelta(days=REFETCH_DAYS - 1)
    for kind in prop.search_types or ["web"]:
        # Day -> preliminary flag for what is already stored.
        existing = dict(
            Partition.objects.filter(
                prop=prop, search_type=kind, day__range=[first, last]
            ).values_list("day", "preliminary")
        )
        for offset in range((last - first).days + 1):
            day = last - timedelta(days=offset)
            if (
                not job.backfill_start
                and day in existing
                and day < recent
                and not existing[day]
            ):
                continue
            check_lease(job)
            if dataset:
                from .bulk_export import import_day

                # The bulk export lands after the fresh API data, so a recent
                # day that is not exported yet is expected, not a gap.
                if not import_day(job, dataset, headers, day, kind) and not (
                    is_preliminary(day)
                ):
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
                # Google may not have any fresh rows for yesterday yet.
                if not is_preliminary(day):
                    missing.append(str(day))
                continue
            capped = len(reports["detail"]) >= providers.detail_limit()
            queries = comparison_queries(prop) if kind == "web" else []
            if queries:
                seeded = providers.report(
                    prop.site, headers, day, kind, "detail", queries
                )
                reports["detail"] = merge_seed_rows(
                    reports["detail"], seeded, queries
                )
            save_partition(job, day, kind, reports, capped, is_preliminary(day))
    if missing:
        raise providers.SourceError(
            f"Source did not establish completeness for {len(missing)} partitions, starting with {missing[0]}."
        )
    Property.objects.filter(pk=prop.id).update(
        last_gsc=timezone.now(), generation=F("generation") + 1
    )


@shared_task
def sync_property(job_id, inline=False):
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
        if inline:
            daily_for_property(prop.pk)
        else:
            dispatch(daily_for_property, prop.pk)


def run_daily(prop):
    """One property's morning run, start to finish, in this process.

    Reads the latest days from the sources, prepares the default reports, checks
    the alert rules, and writes today's text into the review queue. It is what a
    scheduled run does when there is no queue to hand the steps to.
    """
    job = queue_refresh(prop, run=False)
    sync_property(str(job.pk), inline=True)
    job.refresh_from_db()
    return job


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
    from .review import write_daily

    prop = Property.objects.get(pk=pk)
    generate_daily(prop)
    # Today's text is written once the alerts and the brief are up to date.
    write_daily(prop)
