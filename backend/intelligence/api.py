from datetime import timedelta

from django.conf import settings
from django.contrib.auth import authenticate, login, logout
from django.core.cache import cache
from django.db.models import Max, OuterRef, Subquery
from django.middleware.csrf import get_token
from django.shortcuts import get_object_or_404
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect
from drf_spectacular.utils import OpenApiParameter, OpenApiTypes, extend_schema
from rest_framework import serializers
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from . import review
from .access import require_role, role_for
from .analytics import (
    CACHE,
    REPORT_MODULES,
    cached_report,
    comparison_windows,
    default_filters,
    report_signature,
)
from .insights import queue_insight, snapshot, status_of
from .models import (
    AlertEvent,
    PeriodInsight,
    Property,
    Refresh,
    Section,
    Partition,
    WorkspaceRole,
    PreparedReport,
)
from .crux import web_vitals
from .ga4 import organic_applications
from .providers import SourceError
from .tasks import ensure_reported_days, queue_refresh


class LoginFields(serializers.Serializer):
    username = serializers.CharField(max_length=150)
    password = serializers.CharField(
        max_length=512, trim_whitespace=False, write_only=True
    )


class SessionView(APIView):
    permission_classes = [AllowAny]

    @extend_schema(
        responses=OpenApiTypes.OBJECT,
        description="Session identity and CSRF token for same-origin mutations.",
    )
    def get(self, request):
        data = {
            "username": request.user.get_username()
            if request.user.is_authenticated
            else None,
            "csrf": get_token(request),
            "platform_admin": request.user.is_superuser,
        }
        if request.query_params.get("dashboard") and request.user.is_authenticated:
            props, data["properties"] = accessible_sites(request.user)
            target = request.query_params.get("property")
            prop = next((p for p in props if not target or str(p.pk) == target), None)
            if (
                prop
                and request.query_params.get("dashboard") == "overview"
                # A client's overview is its approved version, read on its own.
                and role_for(prop, request.user) != "viewer"
            ):
                filters = default_filters(prop, (prop.search_types or ["web"])[0])
                signature = report_signature(prop, filters, "overview")
                saved = cache.get(CACHE + signature)
                if saved is None:
                    saved = (
                        PreparedReport.objects.filter(
                            prop=prop, module="overview", signature=signature
                        )
                        .values_list("payload", flat=True)
                        .first()
                    )
                if saved is not None:
                    data["initial"] = {
                        "site": prop.pk,
                        "generation": prop.generation,
                        "report": overview_with_signature(prop, filters, saved),
                    }
        return Response(data)


@method_decorator(csrf_protect, name="dispatch")
class LoginView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "login"

    @extend_schema(request=LoginFields, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        fields = LoginFields(data=request.data)
        fields.is_valid(raise_exception=True)
        user = authenticate(request, **fields.validated_data)
        if user is None:
            return Response(
                {"detail": "Username or password was not recognised."}, status=403
            )
        login(request, user)
        return Response(
            {
                "username": user.get_username(),
                "csrf": get_token(request),
                "platform_admin": user.is_superuser,
            }
        )


class LogoutView(APIView):
    @extend_schema(request=None, responses={204: None})
    def post(self, request):
        logout(request)
        return Response(status=204)


def member_properties(user):
    return Property.objects.filter(client__members=user).select_related("client")


def latest_job(prop):
    job = (
        Refresh.objects.filter(prop=prop)
        .order_by("-created")
        .values("status", "message", "touched")
        .first()
    )
    return job


def accessible_sites(user):
    assigned = WorkspaceRole.objects.filter(
        user=user, client_id=OuterRef("client_id")
    ).values("role")[:1]
    props = list(
        member_properties(user)
        .annotate(assigned_role=Subquery(assigned))
        .order_by("client__name", "site")
    )
    return props, [
        {
            "id": p.pk,
            "site": p.site,
            "client": p.client.name,
            "brand": p.brand,
            "category": p.category,
            "role": "admin" if user.is_superuser else p.assigned_role or "analyst",
            "types": p.search_types or ["web"],
        }
        for p in props
    ]


class PropertiesView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        return Response({"properties": accessible_sites(request.user)[1]})


class StatusView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request, pk):
        p = get_object_or_404(member_properties(request.user), pk=pk)
        return Response(
            {
                "gsc": p.last_gsc,
                "sos": p.last_sos,
                "generation": p.generation,
                "job": latest_job(p),
                "open_alerts": AlertEvent.objects.filter(prop=p, status="open").count(),
                "latest": dict(
                    Partition.objects.filter(prop=p)
                    .values("search_type")
                    .annotate(last=Max("day"))
                    .values_list("search_type", "last")
                ),
            }
        )


class RefreshView(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "refresh"

    @extend_schema(
        request=None,
        responses={202: OpenApiTypes.OBJECT, 503: OpenApiTypes.OBJECT},
        description="Enqueue or reuse the active property refresh. Poll status for completion.",
    )
    def post(self, request, pk):
        p = get_object_or_404(member_properties(request.user), pk=pk)
        require_role(p, request.user)
        job = queue_refresh(p)
        return Response(
            {"status": job.status, "message": job.message},
            status=503 if job.status == "failed" else 202,
        )


class FilterFields(serializers.Serializer):
    section = serializers.IntegerField(required=False, min_value=1)
    start = serializers.DateField(required=False)
    end = serializers.DateField(required=False)
    comparison = serializers.ChoiceField(
        choices=["previous", "weekday", "year", "custom", "none"], required=False
    )
    compare_start = serializers.DateField(required=False)
    compare_end = serializers.DateField(required=False)
    country = serializers.RegexField(r"^[a-zA-Z]{3}$", required=False, allow_blank=True)
    device = serializers.ChoiceField(
        choices=["mobile", "desktop", "tablet"], allow_blank=True, required=False
    )
    keyword = serializers.CharField(max_length=300, allow_blank=True, required=False)
    landing = serializers.CharField(max_length=500, allow_blank=True, required=False)
    brand = serializers.ChoiceField(
        choices=["all", "branded", "non-branded"], required=False
    )
    search_type = serializers.ChoiceField(
        choices=["web", "image", "video", "news"], required=False
    )
    offset = serializers.IntegerField(min_value=0, max_value=1000000, required=False)
    limit = serializers.IntegerField(min_value=1, max_value=100, required=False)
    priority = serializers.ChoiceField(
        choices=["High", "Medium", "Low"], required=False
    )
    effort = serializers.ChoiceField(choices=["High", "Medium", "Low"], required=False)
    category = serializers.ChoiceField(
        choices=["Keyword", "Content", "Overlap", "Market"], required=False
    )
    impact = serializers.ChoiceField(choices=["1", "10", "100"], required=False)
    play = serializers.ChoiceField(
        choices=[
            "Lift CTR",
            "Page 2 to page 1",
            "Protect",
            "Consolidate",
            "Market demand",
        ],
        required=False,
    )
    lift = serializers.FloatField(min_value=0, max_value=20, required=False)
    ranks = serializers.IntegerField(min_value=0, max_value=20, required=False)


def report_filters(p, params, user=None):
    """Validated filters. With a client's user, dates stay inside its version."""
    fields = FilterFields(data=params)
    unknown = set(params) - fields.fields.keys() - {"format"}
    if unknown:
        raise ValidationError(
            {"detail": "Unknown filters: " + ", ".join(sorted(unknown))}
        )
    fields.is_valid(raise_exception=True)
    f = (
        default_filters(
            p, fields.validated_data.get("search_type", (p.search_types or ["web"])[0])
        )
        | fields.validated_data
    )
    if user is not None and role_for(p, user) == "viewer":
        f = review.limit_to_published(p, f, fields.validated_data)
    if f.get("section"):
        get_object_or_404(Section, prop=p, pk=f["section"])
    f["country"] = f["country"].lower()
    if f["end"] < f["start"] or f["end"] - f["start"] >= timedelta(days=366):
        raise ValidationError({"detail": "Select between 1 and 366 consecutive days."})
    if f["start"].year < 2000 or f["end"].year > 2100:
        raise ValidationError({"detail": "Date outside the reporting range."})
    if f["comparison"] == "custom":
        start, end = f.get("compare_start"), f.get("compare_end")
        if (
            not start
            or not end
            or end < start
            or end - start >= timedelta(days=366)
            or start.year < 2000
            or end.year > 2100
        ):
            raise ValidationError(
                {"detail": "Choose a comparison period of 1 to 366 days."}
            )
    else:
        f.pop("compare_start", None)
        f.pop("compare_end", None)
    if f["search_type"] not in (p.search_types or ["web"]):
        raise ValidationError(
            {"detail": "Search type is not synchronised for this property."}
        )
    if f["brand"] != "all" and not p.brand:
        raise ValidationError(
            {"detail": "Configure the property brand before filtering branded queries."}
        )
    return f


MODULES = list(REPORT_MODULES)


class MeasuresFields(serializers.Serializer):
    clicks = serializers.FloatField(allow_null=True)
    impressions = serializers.FloatField(allow_null=True)
    ctr = serializers.FloatField(
        allow_null=True, help_text="Percent of impressions that led to clicks."
    )
    position = serializers.FloatField(
        allow_null=True, help_text="Impression-weighted average position."
    )


class ReportFields(serializers.Serializer):
    start = serializers.DateField()
    end = serializers.DateField()
    days = serializers.IntegerField()
    coverage = serializers.IntegerField(
        help_text="Complete date partitions in the current window."
    )
    baseline_coverage = serializers.IntegerField()
    comparable = serializers.BooleanField()
    detail = serializers.BooleanField(
        help_text="True when query or page filters require detailed facts."
    )
    truncated = serializers.BooleanField()
    metrics = MeasuresFields()
    changes = MeasuresFields(
        help_text="Signed differences; CTR uses percentage points."
    )
    trend = serializers.ListField(child=serializers.DictField())
    method = serializers.CharField()
    count = serializers.IntegerField(required=False)
    rows = serializers.ListField(child=serializers.DictField(), required=False)
    market = serializers.DictField(required=False)
    insight_signature = serializers.CharField(required=False, allow_null=True)
    actions = serializers.ListField(child=serializers.DictField(), required=False)
    estimated_clicks = serializers.IntegerField(required=False, allow_null=True)
    ctr_gain = serializers.IntegerField(required=False, allow_null=True)
    rank_gain = serializers.IntegerField(required=False, allow_null=True)
    weekly_projection = serializers.IntegerField(required=False, allow_null=True)


def overview_with_signature(prop, filters, report):
    current = snapshot(prop, filters, report)
    return {**report, "insight_signature": current[0] if current else None}


class ReportView(APIView):
    @extend_schema(
        parameters=[
            FilterFields,
            OpenApiParameter("module", str, "path", enum=MODULES),
        ],
        responses=ReportFields,
        description="Tenant-scoped report from stored facts. CTR is percent, CTR change is percentage points. Gain is an estimate. Paginated modules return rows and count.",
    )
    def get(self, request, pk, module):
        p = get_object_or_404(member_properties(request.user), pk=pk)
        if module not in MODULES:
            return Response({"detail": "Unknown module."}, status=404)
        f = report_filters(p, request.query_params, request.user)
        if module == "overview" and role_for(p, request.user) == "viewer":
            # A client's Today is its version's own report, as it was written.
            saved = review.client_report(p)
            plain = review.limit_to_published(
                p, default_filters(p, f["search_type"])
            )
            if saved is not None and f == plain:
                return Response({**saved, "insight_signature": None})
        windows = [(f["start"], f["end"])]
        if f["comparison"] != "none":
            windows.extend(comparison_windows(f))
        try:
            ensure_reported_days(p, windows, f["search_type"])
        except SourceError as exc:
            return Response({"detail": str(exc)}, status=503)
        p.refresh_from_db()
        report = cached_report(p, f, module, stale=True)
        if module == "overview":
            report = overview_with_signature(p, f, report)
        return Response(report)


def insight_response(insight):
    status = status_of(insight)
    data = {"status": status, "message": insight.message}
    if status == "ready":
        data.update(
            model=insight.model,
            generated=insight.touched,
            evidence=insight.evidence,
            findings=insight.findings,
        )
    elif status == "expired":
        data["message"] = (
            "The worker did not finish in time. You can retry this period."
        )
    return Response(data, status=202 if status in ("queued", "running") else 200)


class InsightView(APIView):
    def get_throttles(self):
        if self.request.method == "POST":
            self.throttle_scope = "insights"
            return [ScopedRateThrottle()]
        return super().get_throttles()

    @extend_schema(
        responses=OpenApiTypes.OBJECT,
        description="Read a saved insight or generation status for this property's overview evidence.",
    )
    def get(self, request, pk, signature):
        insight = PeriodInsight.objects.filter(
            prop_id=pk, prop__client__members=request.user, signature=signature
        ).first()
        if insight:
            return insight_response(insight)
        get_object_or_404(member_properties(request.user).values("pk"), pk=pk)
        return Response(
            {"status": "missing" if settings.ANTHROPIC_API else "unconfigured"}
        )

    @extend_schema(
        parameters=[FilterFields],
        request=None,
        responses={200: OpenApiTypes.OBJECT, 202: OpenApiTypes.OBJECT},
        description="Generate or reuse the brief for the current overview signature and filters.",
    )
    def post(self, request, pk, signature):
        prop = get_object_or_404(member_properties(request.user), pk=pk)
        require_role(prop, request.user)
        f = report_filters(prop, request.query_params)
        current = snapshot(prop, f, cached_report(prop, f, "overview"))
        if not current or current[0] != signature:
            return Response(
                {
                    "detail": "The report changed. Reload the overview to use its latest evidence."
                },
                status=409,
            )
        if not settings.ANTHROPIC_API:
            return Response(
                {
                    "detail": "Configure ANTHROPIC_API on the server to generate insights."
                },
                status=503,
            )
        return insight_response(
            queue_insight(prop, signature, current[1], request.user)
        )


class Ga4View(APIView):
    @extend_schema(
        parameters=[FilterFields],
        responses=OpenApiTypes.OBJECT,
        description="Organic Search sessions and application events from Google Analytics 4.",
    )
    def get(self, request, pk):
        prop = get_object_or_404(member_properties(request.user), pk=pk)
        filters = report_filters(prop, request.query_params, request.user)
        try:
            return Response(organic_applications(prop, filters["start"], filters["end"]))
        except SourceError as exc:
            return Response({"connected": False, "detail": str(exc)})


class VitalsView(APIView):
    @extend_schema(
        responses=OpenApiTypes.OBJECT,
        description="Core Web Vitals for real Chrome users, from the Chrome UX Report.",
    )
    def get(self, request, pk):
        prop = get_object_or_404(member_properties(request.user), pk=pk)
        try:
            return Response(web_vitals(prop))
        except SourceError as exc:
            return Response({"connected": False, "detail": str(exc)})
