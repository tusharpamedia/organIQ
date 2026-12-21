"""Tenant-scoped pilot workflows and access management."""

import hashlib
import re
import secrets
from datetime import datetime, timedelta
from types import SimpleNamespace
from urllib.parse import quote
from zoneinfo import ZoneInfo

from django.conf import settings
from django.core.cache import cache
from . import explore
from .analytics import coverage, report_signature, scoped
from django.contrib.auth import get_user_model
from django.contrib.auth.validators import UnicodeUsernameValidator
from django.db import transaction
from django.db.models import Max
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect
from drf_spectacular.utils import extend_schema, extend_schema_view, OpenApiTypes
from rest_framework import serializers as s
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from . import review
from .access import require_role, role_for
from .api import member_properties, report_filters, MODULES
from .models import (
    AlertEvent,
    AlertRule,
    Annotation,
    AuditEntry,
    CaseReview,
    Client,
    DailyBrief,
    Investigation,
    Invitation,
    PreparedReport,
    Property,
    SavedView,
    Section,
    WorkspaceRole,
)
from .monitoring import (
    PLAYBOOKS,
    REC_KINDS,
    alert_rows,
    annotation_rows,
    audit,
    backtest,
    recommendation_rows,
    rule_suggestions,
    generate_daily,
    launch_metrics,
    pacific_today,
    quality,
    section_totals,
)
from .providers import GSC_BASE, SourceError, gsc_token, sites, fetch
from .tasks import dispatch, queue_refresh, run_case


class SectionFields(s.Serializer):
    name = s.CharField(max_length=120)
    kind = s.ChoiceField(choices=["prefix", "exact", "regex", "cohort"])
    definition = s.CharField(max_length=500000)
    parent = s.IntegerField(min_value=1, required=False)

    def validate(self, data):
        rule = data["definition"]
        if data["kind"] == "regex":
            if (
                len(rule) > 240
                or re.search(r"[(){}]|\\[1-9]", rule)
                or rule.count("*") + rule.count("+") > 4
            ):
                raise ValidationError(
                    "Use a URL regex with literals, character classes, anchors or alternatives and at most four repetitions."
                )
            try:
                re.compile(rule)
            except re.error:
                raise ValidationError("Invalid URL regex.") from None
        if data["kind"] in ("exact", "cohort"):
            urls = list(
                dict.fromkeys(x.strip() for x in rule.splitlines() if x.strip())
            )
            if not urls or any(
                not u.startswith(("http://", "https://")) or len(u) > 2048 for u in urls
            ):
                raise ValidationError("Enter one absolute page URL per line.")
            data["definition"] = "\n".join(urls)
        return data


class AnnotationFields(s.Serializer):
    day = s.DateField()
    title = s.CharField(max_length=180)
    kind = s.ChoiceField(
        choices=[
            "release",
            "sitemap",
            "content",
            "experiment",
            "initiative",
            "note",
            "proposal",
            "update",
            "rule",
            "learning",
        ]
    )
    note = s.CharField(max_length=4000, required=False, allow_blank=True)
    section = s.IntegerField(min_value=1, required=False)
    control = s.IntegerField(min_value=1, required=False)


class OutcomeFields(s.Serializer):
    id = s.IntegerField(min_value=1)
    outcome = s.CharField(max_length=4000)


class LiveFields(s.Serializer):
    id = s.IntegerField(min_value=1)
    day = s.DateField()
    kind = s.ChoiceField(choices=["release", "content", "experiment"])


class RuleFields(s.Serializer):
    name = s.CharField(max_length=120)
    section = s.IntegerField(min_value=1, required=False)
    metric = s.ChoiceField(choices=["clicks", "impressions", "ctr", "position"])
    absolute = s.FloatField(min_value=0, max_value=10**12)
    relative = s.FloatField(min_value=0, max_value=10000)
    min_volume = s.IntegerField(min_value=1, max_value=10**9)
    persistence = s.IntegerField(min_value=1, max_value=7)
    severity = s.ChoiceField(choices=["high", "medium", "low"])


class AlertFields(s.Serializer):
    id = s.IntegerField(min_value=1)
    status = s.ChoiceField(choices=["open", "snoozed", "dismissed", "resolved"])
    owner = s.CharField(required=False, allow_blank=True, max_length=150)
    reason = s.CharField(required=False, allow_blank=True, max_length=2000)
    snooze_until = s.DateField(required=False)


class ViewFields(s.Serializer):
    audience = s.ChoiceField(
        choices=["all", "admin", "analyst", "viewer"], default="all"
    )
    name = s.CharField(max_length=120)
    module = s.ChoiceField(choices=MODULES)
    filters = s.DictField()
    kpis = s.ListField(
        child=s.ChoiceField(choices=["clicks", "impressions", "position", "ctr"]),
        min_length=1,
        max_length=4,
    )


class CaseFields(s.Serializer):
    question = s.CharField(max_length=1800)
    playbook = s.ChoiceField(choices=["auto", *PLAYBOOKS], default="auto")
    filters = s.DictField(default=dict)
    alert = s.IntegerField(min_value=1, required=False)
    ask_sonnet = s.BooleanField(default=False)
    owner = s.CharField(required=False, allow_blank=True, max_length=150)


class ReviewFields(s.Serializer):
    case = s.IntegerField(min_value=1)
    verdict = s.ChoiceField(choices=["confirmed", "rejected", "uncertain"])
    cause = s.CharField(max_length=3000, required=False, allow_blank=True)
    action = s.CharField(max_length=3000)
    owner = s.CharField(max_length=150, allow_blank=True, required=False)
    action_date = s.DateField()
    evaluate_on = s.DateField()
    outcome = s.CharField(max_length=3000, required=False, allow_blank=True)

    def validate(self, data):
        if data["verdict"] == "confirmed" and not data.get("cause"):
            raise ValidationError(
                "Enter the verified cause before confirming a learning."
            )
        if data["evaluate_on"] < data["action_date"]:
            raise ValidationError("The evaluation date must follow the action.")
        return data


class InviteFields(s.Serializer):
    username = s.CharField(max_length=150, validators=[UnicodeUsernameValidator()])
    role = s.ChoiceField(choices=["admin", "analyst", "viewer"])


class BackfillFields(s.Serializer):
    start = s.DateField()
    end = s.DateField()


class ReviewAction(s.Serializer):
    action = s.ChoiceField(
        choices=["approve", "approve_all", "team", "reopen", "write", "rule"]
    )
    id = s.IntegerField(min_value=1, required=False)
    content = s.DictField(
        child=s.CharField(max_length=600, allow_blank=True), required=False
    )
    family = s.ChoiceField(choices=list(review.FAMILIES), required=False)
    enabled = s.BooleanField(required=False)


class QuestionFields(s.Serializer):
    text = s.CharField(max_length=1000)


class ReplyFields(s.Serializer):
    id = s.IntegerField(min_value=1)
    reply = s.CharField(max_length=2000)


# What a client login may not read: the team's working screens.
TEAM_ONLY = (
    "alerts",
    "rules",
    "suggestions",
    "brief",
    "cases",
    "reviews",
    "members",
    "annotations",
)


def validated(cls, data):
    obj = cls(data=data)
    obj.is_valid(raise_exception=True)
    return obj.validated_data


def member_name(prop, name):
    if name and not prop.client.members.filter(username=name).exists():
        raise ValidationError("Choose an owner in this workspace.")


def scope_section(prop, data, key="section"):
    if data.get(key):
        data[key] = get_object_or_404(Section, prop=prop, pk=data[key])


def make_note(prop, user, data):
    scope_section(prop, data)
    scope_section(prop, data, "control")
    if data["kind"] == "initiative" and (
        not data.get("section") or data["section"].kind != "cohort"
    ):
        raise ValidationError("Choose a frozen launch cohort for an initiative.")
    if data.get("control") and (
        data["control"] == data.get("section") or data["control"].kind != "cohort"
    ):
        raise ValidationError("Choose a separate frozen comparison cohort.")
    note = Annotation.objects.create(prop=prop, actor=user, **data)
    audit(prop, user, "annotation.created", annotation=note.pk, title=note.title)
    return note


def case_filters(prop, data):
    question = data["question"].lower()
    filters = dict(data.pop("filters"))
    if data.get("alert"):
        alert = get_object_or_404(AlertEvent, prop=prop, pk=data["alert"])
        data["alert"] = alert
        filters.update(start=alert.first_day, end=alert.last_day, comparison="weekday")
        if alert.rule.section_id:
            filters["section"] = alert.rule.section_id
    devices = [
        d
        for d in ("mobile", "desktop", "tablet")
        if re.search(r"\b" + d + r"\b", question)
    ]
    if len(devices) == 1:
        filters["device"] = devices[0]
    relative = re.search(r"\b(?:last|past|trailing)\s+(\d{1,3})\s+days?\b", question)
    if relative and not filters.get("start"):
        from .analytics import default_filters

        end = default_filters(
            prop, filters.get("search_type", (prop.search_types or ["web"])[0])
        )["end"]
        filters.update(start=end - timedelta(days=int(relative[1]) - 1), end=end)
    dates = re.findall(r"\b\d{4}-\d{2}-\d{2}\b", question)
    if len(dates) in (1, 2):
        filters.update(start=dates[0], end=dates[-1])
    if "weekday" in question:
        filters["comparison"] = "weekday"
    named = {}
    for section in Section.objects.filter(prop=prop).order_by("-version", "-id"):
        if section.name.lower() in question:
            named.setdefault(section.name, section.pk)
    if "section" not in filters and len(named) == 1:
        filters["section"] = next(iter(named.values()))
    f = report_filters(prop, filters)
    if data["playbook"] == "auto":
        data["playbook"] = "clicks"
        for key, words in (
            ("discovery", ("index", "discover")),
            ("launch", ("launch", "cohort")),
            ("ctr", ("ctr", "click-through")),
            ("position", ("rank", "position")),
        ):
            if any(w in question for w in words):
                data["playbook"] = key
                break
    return {
        k: v
        for k, v in f.items()
        if k
        in (
            "start",
            "end",
            "comparison",
            "compare_start",
            "compare_end",
            "device",
            "section",
            "keyword",
            "country",
            "landing",
            "search_type",
            "brand",
        )
    }


ACTIONS = {
    "sections": SectionFields,
    "annotations": AnnotationFields,
    "outcomes": OutcomeFields,
    "rules": RuleFields,
    "alerts": AlertFields,
    "views": ViewFields,
    "cases": CaseFields,
    "reviews": ReviewFields,
    "invitations": InviteFields,
    "roles": InviteFields,
    "backfill": BackfillFields,
}


@extend_schema_view(
    get=extend_schema(responses=OpenApiTypes.OBJECT),
    post=extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT),
)
class WorkspaceView(APIView):
    def get_throttles(self):
        if self.request.method == "POST" and self.kwargs.get("resource") == "cases":
            self.throttle_scope = "insights"
            return [ScopedRateThrottle()]
        return super().get_throttles()

    def get(self, request, pk, resource):
        p = get_object_or_404(member_properties(request.user), pk=pk)
        client = role_for(p, request.user) == "viewer"
        if client and resource in TEAM_ONLY:
            raise PermissionDenied("This is only available to the SEO team.")
        if resource == "review":
            # A client login gets its own version, never the queue.
            return Response(review.client_view(p) if client else review.team_view(p))
        if resource == "questions":
            return Response(review.question_rows(p, client))
        f = (
            report_filters(p, request.query_params, request.user)
            if resource in ("quality", "comparisons", "markers", "section")
            else None
        )
        if resource == "section":
            if not f.get("section"):
                raise ValidationError("Choose a section.")
            section = Section.objects.get(prop=p, pk=f["section"])
            signature = report_signature(p, f, "section")

            def load():
                saved = (
                    PreparedReport.objects.filter(prop=p, signature=signature)
                    .values_list("payload", flat=True)
                    .first()
                )
                if saved is not None:
                    return saved
                return explore.section_view(p, f, section, scoped, coverage)

            return Response(cache.get_or_set("organiq:section:" + signature, load, 900))
        if resource == "recommendations":
            return Response(recommendation_rows(p))
        if resource == "suggestions":
            key = "organiq:suggestions:%s:%s:%s" % (
                p.pk,
                p.generation,
                AlertRule.objects.filter(prop=p).count(),
            )
            return Response(cache.get_or_set(key, lambda: rule_suggestions(p), 900))
        if resource == "sitemaps":
            key = f"organiq:sitemaps:{p.pk}"
            rows = cache.get(key)
            if rows is None:
                try:
                    result = fetch(
                        "GET",
                        GSC_BASE + "/sites/" + quote(p.site, safe="") + "/sitemaps",
                        headers=gsc_token(p.credential),
                        timeout=30,
                    )
                except SourceError as exc:
                    return Response({"connected": False, "detail": str(exc)})
                rows = [
                    {
                        k: row.get(k)
                        for k in (
                            "path",
                            "lastSubmitted",
                            "lastDownloaded",
                            "isPending",
                            "isSitemapsIndex",
                            "warnings",
                            "errors",
                            "contents",
                        )
                    }
                    for row in result.get("sitemap", [])
                ]
                cache.set(key, rows, 3600)
            return Response({"connected": True, "sitemaps": rows})
        if resource == "launch":
            note = get_object_or_404(
                Annotation.objects.select_related("section", "control"),
                prop=p,
                kind="initiative",
                id=validated(IdFields, request.query_params)["id"],
            )
            return Response(launch_metrics(p, note, None))
        if resource == "sections":
            return Response(
                list(
                    Section.objects.filter(prop=p)
                    .order_by("name", "-version")
                    .values("id", "name", "version", "kind", "definition", "parent_id")
                )
            )
        if resource == "quality":
            return Response(quality(p, f))
        if resource == "comparisons":
            latest = {}
            for sec in Section.objects.filter(prop=p).order_by("name", "-version"):
                latest.setdefault(sec.name, sec)
            scope = {**f, "section_versions": [s.pk for s in latest.values()]}
            rows = cache.get_or_set(
                "organiq:sections:" + report_signature(p, scope, "sections"),
                lambda: [section_totals(p, f, sec) for sec in latest.values()],
                900,
            )
            return Response(sorted(rows, key=lambda r: -abs(r["change"] or 0)))
        if resource == "markers":
            return Response(annotation_rows(p, f))
        if resource == "annotations":
            return Response(
                list(
                    Annotation.objects.filter(prop=p)
                    .order_by("-day")
                    .values(
                        "id",
                        "day",
                        "title",
                        "note",
                        "kind",
                        "section_id",
                        "section__name",
                        "control_id",
                        "outcome",
                        "actor__username",
                        "created",
                    )
                )
            )
        if resource == "rules":
            return Response(
                list(
                    AlertRule.objects.filter(prop=p).values(
                        "id",
                        "name",
                        "section_id",
                        "metric",
                        "absolute",
                        "relative",
                        "min_volume",
                        "persistence",
                        "severity",
                        "enabled",
                        "section__name",
                    )
                )
            )
        if resource == "alerts":
            return Response(alert_rows(p))
        if resource == "brief":
            brief = DailyBrief.objects.filter(prop=p).order_by("-day").first()
            return Response(
                {"day": brief.day, "generated": brief.generated, **brief.content}
                if brief
                else {}
            )
        if resource == "views":
            return Response(
                list(
                    SavedView.objects.filter(prop=p)
                    .order_by("-created")
                    .values(
                        "id",
                        "name",
                        "module",
                        "filters",
                        "kpis",
                        "audience",
                        "actor__username",
                    )
                )
            )
        if resource == "cases":
            Investigation.objects.filter(
                prop=p,
                status__in=["queued", "running"],
                touched__lt=timezone.now() - timedelta(minutes=30),
            ).update(
                status="failed",
                message="Worker timed out. Submit the investigation again.",
            )
            return Response(
                list(
                    Investigation.objects.filter(prop=p)
                    .order_by("-created")
                    .values(
                        "id",
                        "question",
                        "playbook",
                        "status",
                        "owner",
                        "message",
                        "created",
                        "actor__username",
                        "answer",
                    )[:50]
                )
            )
        if resource == "reviews":
            return Response(
                list(
                    CaseReview.objects.filter(prop=p)
                    .order_by("-pk")
                    .values(
                        "id",
                        "case_id",
                        "case__question",
                        "case__filters",
                        "case__playbook",
                        "verdict",
                        "cause",
                        "action",
                        "owner",
                        "outcome",
                        "evaluate_on",
                        "action_date",
                        "actor__username",
                        "created",
                    )[:200]
                )
            )
        if resource == "members":
            roles = dict(
                WorkspaceRole.objects.filter(client=p.client).values_list(
                    "user_id", "role"
                )
            )
            return Response(
                [
                    {"name": u.username, "role": roles.get(u.id, "analyst")}
                    for u in p.client.members.all()
                ]
            )
        if resource == "audit":
            require_role(p, request.user, admin=True)
            return Response(
                list(
                    AuditEntry.objects.filter(prop=p)
                    .order_by("-pk")
                    .values("created", "event", "actor__username", "details")[:200]
                )
            )
        return Response(status=404)

    def post(self, request, pk, resource):
        p = get_object_or_404(member_properties(request.user), pk=pk)
        user = request.user
        if resource == "questions":
            # The one thing a client login may send: a question to the team.
            if role_for(p, user) == "viewer":
                text = validated(QuestionFields, request.data)["text"]
                item = review.ask(p, user, text)
                audit(p, user, "question.asked", id=item)
                return Response({"id": item}, status=201)
            item = review.answer(p, user, validated(ReplyFields, request.data))
            audit(p, user, "question.answered", id=item)
            return Response({"id": item})
        require_role(p, user, admin=resource in ("roles", "invitations", "backfill"))
        if resource == "review":
            data = validated(ReviewAction, request.data)
            if data["action"] == "write":
                written = review.write_daily(p)
                audit(p, user, "review.written", items=len(written))
                return Response({"items": len(written)})
            if data["action"] == "rule":
                # Only the workspace admin, the SEO lead, changes a rule.
                require_role(p, user, admin=True)
                review.set_rule(p, data)
                audit(p, user, "review.rule", family=data["family"], enabled=data["enabled"])
                return Response({"family": data["family"]})
            if data["action"] == "approve_all":
                approved = review.approve_all(p, user)
                audit(p, user, "review.approve_all", items=approved)
                return Response({"items": approved})
            item = review.decide(p, user, data)
            audit(p, user, "review." + data["action"], id=item.pk, slot=item.slot, edited=item.edited)
            return Response({"id": item.pk, "status": item.status})
        if resource == "sitemaps":
            try:
                result = fetch(
                    "GET",
                    GSC_BASE + "/sites/" + quote(p.site, safe="") + "/sitemaps",
                    headers=gsc_token(p.credential),
                    timeout=30,
                )
            except SourceError as exc:
                raise ValidationError(str(exc)) from None
            added = 0
            with transaction.atomic():
                Property.objects.select_for_update().get(pk=p.pk)
                for row in result.get("sitemap", []):
                    if not row.get("lastSubmitted") or not row.get("path"):
                        continue
                    day = (
                        datetime.fromisoformat(
                            row["lastSubmitted"].replace("Z", "+00:00")
                        )
                        .astimezone(ZoneInfo("America/Los_Angeles"))
                        .date()
                    )
                    fields = {
                        "kind": "sitemap",
                        "title": "Sitemap submitted to Google",
                        "day": day,
                        "note": row["path"],
                    }
                    if not Annotation.objects.filter(prop=p, **fields).exists():
                        make_note(p, user, fields)
                        added += 1
            return Response({"added": added, "total": len(result.get("sitemap", []))})
        if resource == "brief":
            brief = generate_daily(p)
            audit(p, user, "brief.generated", day=brief.day)
            return Response({"id": brief.pk})
        if resource == "evaluate":
            generate_daily(p)
            audit(p, user, "rules.evaluated")
            return Response({"status": "evaluated"})
        if resource == "toggle-rule":
            item = get_object_or_404(
                AlertRule, prop=p, pk=validated(IdFields, request.data)["id"]
            )
            enabled = validated(EnabledFields, request.data)["enabled"]
            item.enabled = enabled
            with transaction.atomic():
                item.save(update_fields=["enabled"])
                audit(p, user, "rule.enabled", rule=item.pk, enabled=enabled)
            return Response({"id": item.pk})
        if resource == "backtest":
            data = validated(RuleFields, request.data)
            scope_section(p, data)
            section = data.pop("section", None)
            from .analytics import default_filters

            return Response(
                backtest(
                    p,
                    SimpleNamespace(**data, section_id=section.pk if section else None),
                    default_filters(p, (p.search_types or ["web"])[0]),
                )
            )
        if resource == "live":
            data = validated(LiveFields, request.data)
            item = get_object_or_404(Annotation, prop=p, pk=data["id"], kind="proposal")
            item.day, item.kind = data["day"], data["kind"]
            with transaction.atomic():
                item.save(update_fields=["day", "kind"])
                audit(p, user, "recommendation.live", id=item.pk, day=data["day"])
            return Response({"id": item.pk})
        if resource not in ACTIONS:
            return Response(status=404)
        data = validated(ACTIONS[resource], request.data)
        if resource == "backfill":
            if (
                data["end"] > pacific_today() - timedelta(days=1)
                or not 0 <= (data["end"] - data["start"]).days < 366
            ):
                raise ValidationError(
                    "Select up to 366 source dates, ending yesterday or earlier."
                )
            try:
                job = queue_refresh(p, **data)
            except SourceError as exc:
                raise ValidationError(str(exc)) from None
            audit(p, user, "ingestion.backfill", job=str(job.pk), **data)
            return Response(
                {"status": job.status, "message": job.message},
                status=202 if job.status != "failed" else 503,
            )
        with transaction.atomic():
            if resource == "sections":
                Property.objects.select_for_update().get(pk=p.pk)
                scope_section(p, data, "parent")
                version = (
                    Section.objects.filter(prop=p, name=data["name"]).aggregate(
                        v=Max("version")
                    )["v"]
                    or 0
                )
                item = Section.objects.create(
                    prop=p, actor=user, version=version + 1, **data
                )
            elif resource == "annotations":
                return Response({"id": make_note(p, user, data).pk}, status=201)
            elif resource == "outcomes":
                item = get_object_or_404(
                    Annotation, prop=p, pk=data["id"], kind__in=REC_KINDS
                )
                item.outcome = data["outcome"]
                item.save(update_fields=["outcome"])
            elif resource == "rules":
                scope_section(p, data)
                item = AlertRule.objects.create(prop=p, actor=user, **data)
            elif resource == "alerts":
                item = get_object_or_404(
                    AlertEvent.objects.select_for_update(), prop=p, pk=data.pop("id")
                )
                member_name(p, data.get("owner"))
                if data["status"] in ("dismissed", "resolved") and not str(
                    data.get("reason") or ""
                ).strip():
                    raise ValidationError(
                        "Record what happened before closing the alert."
                    )
                if data["status"] == "snoozed" and (
                    not data.get("snooze_until")
                    or data["snooze_until"] <= pacific_today()
                ):
                    raise ValidationError("Choose a future date for the snooze.")
                item.snooze_until = None
                for k, v in data.items():
                    setattr(item, k, v)
                item.save()
            elif resource == "views":
                if len(set(data["kpis"])) != len(data["kpis"]):
                    raise ValidationError("Choose each KPI once.")
                f = report_filters(p, data["filters"])
                data["filters"] = {
                    k: f[k] for k in {"start", "end", *data["filters"]} if k in f
                }
                item = SavedView.objects.create(prop=p, actor=user, **data)
            elif resource == "cases":
                member_name(p, data.get("owner"))
                f = case_filters(p, data)
                ask = data.pop("ask_sonnet")
                if ask and not settings.ANTHROPIC_API:
                    raise ValidationError(
                        "Configure ANTHROPIC_API to run the Sonnet investigation."
                    )
                item = Investigation.objects.create(
                    prop=p,
                    actor=user,
                    section_id=f.get("section"),
                    filters={**f, "ask_sonnet": ask},
                    **data,
                )

                def enqueue():
                    try:
                        # Runs in this process when no queue is configured.
                        dispatch(run_case, item.pk)
                    except Exception:
                        Investigation.objects.filter(
                            pk=item.pk, status="queued"
                        ).update(
                            status="failed",
                            message="Worker queue unavailable. Submit the question again.",
                        )

                transaction.on_commit(enqueue)
            elif resource == "reviews":
                case = get_object_or_404(
                    Investigation.objects.select_for_update(),
                    prop=p,
                    pk=data.pop("case"),
                    status="ready",
                )
                member_name(p, data.get("owner"))
                item = CaseReview.objects.create(prop=p, actor=user, case=case, **data)
            elif resource == "roles":
                Client.objects.select_for_update().get(pk=p.client_id)
                target = get_object_or_404(p.client.members, username=data["username"])
                if target == user and data["role"] != "admin":
                    raise ValidationError(
                        "Another admin must change your own admin role."
                    )
                item, _ = WorkspaceRole.objects.update_or_create(
                    client=p.client, user=target, defaults={"role": data["role"]}
                )
            else:
                if p.client.members.filter(username=data["username"]).exists():
                    raise ValidationError("This user already belongs to the workspace.")
                token = secrets.token_urlsafe(32)
                item = Invitation.objects.create(
                    client=p.client,
                    digest=hashlib.sha256(token.encode()).hexdigest(),
                    expires=timezone.now() + timedelta(days=7),
                    **data,
                )
                audit(p, user, "invitation.created", invitation=item.pk, **data)
                return Response({"token": token}, status=201)
            audit(
                p,
                user,
                resource + ".saved",
                id=item.pk,
                **(
                    {"change": data}
                    if resource in ("alerts", "roles", "outcomes")
                    else {}
                ),
            )
            return Response({"id": item.pk}, status=201)


class IdFields(s.Serializer):
    id = s.IntegerField(min_value=1)


class EnabledFields(s.Serializer):
    enabled = s.BooleanField()


class RedeemFields(s.Serializer):
    token = s.CharField(max_length=100)
    username = s.CharField(max_length=150)
    password = s.CharField(
        min_length=10, max_length=200, trim_whitespace=False, required=False
    )


@method_decorator(csrf_protect, name="dispatch")
class RedeemView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "login"

    @extend_schema(request=RedeemFields, responses=OpenApiTypes.OBJECT)
    @transaction.atomic
    def post(self, request):
        data = validated(RedeemFields, request.data)
        invite = get_object_or_404(
            Invitation.objects.select_for_update(),
            digest=hashlib.sha256(data["token"].encode()).hexdigest(),
            username=data["username"],
            expires__gt=timezone.now(),
            used=False,
        )
        User = get_user_model()
        user = User.objects.filter(username=invite.username).first()
        if user:
            if request.user != user:
                raise PermissionDenied("Sign in as the invited user before accepting.")
        elif request.user.is_authenticated or not data.get("password"):
            raise ValidationError("Enter a password for the new invited account.")
        else:
            user = User.objects.create_user(invite.username, password=data["password"])
        if invite.client.members.filter(pk=user.pk).exists():
            raise ValidationError("This user already belongs to the workspace.")
        invite.client.members.add(user)
        WorkspaceRole.objects.update_or_create(
            client=invite.client, user=user, defaults={"role": invite.role}
        )
        invite.used = True
        invite.save(update_fields=["used"])
        for prop in invite.client.property_set.all():
            audit(prop, user, "invitation.accepted", role=invite.role)
        return Response({"username": user.username})


class OnboardFields(s.Serializer):
    workspace = s.CharField(max_length=160)
    category = s.CharField(max_length=160)
    site = s.CharField(max_length=512)
    credential = s.RegexField(r"^[a-zA-Z0-9_]+$", max_length=60)
    admin = s.CharField(max_length=150)


class OnboardView(APIView):
    @extend_schema(request=OnboardFields, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        if not request.user.is_superuser:
            raise PermissionDenied(
                "A platform administrator connects verified Google properties."
            )
        data = validated(OnboardFields, request.data)
        admin = get_object_or_404(get_user_model(), username=data["admin"])
        try:
            allowed = sites(gsc_token(data["credential"]))
        except SourceError as exc:
            raise ValidationError(str(exc)) from None
        if data["site"] not in allowed:
            raise ValidationError(
                "The Google credential does not authorize this property."
            )
        with transaction.atomic():
            client, _ = Client.objects.get_or_create(name=data["workspace"])
            prop, created = Property.objects.get_or_create(
                client=client,
                site=data["site"],
                defaults={
                    "category": data["category"],
                    "credential": data["credential"],
                },
            )
            if not created:
                raise ValidationError("Property already connected.")
            client.members.add(admin, request.user)
            WorkspaceRole.objects.update_or_create(
                client=client, user=admin, defaults={"role": "admin"}
            )
            audit(prop, request.user, "workspace.connected", admin=admin.username)
        return Response({"id": prop.pk}, status=201)
