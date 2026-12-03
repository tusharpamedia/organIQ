from datetime import timedelta

from django.contrib.auth import authenticate, login, logout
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

from .analytics import REPORT_MODULES, cached_report, default_filters
from .models import Property, Refresh
from .tasks import queue_refresh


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
        return Response(
            {
                "username": request.user.get_username()
                if request.user.is_authenticated
                else None,
                "csrf": get_token(request),
            }
        )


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
        return Response({"username": user.get_username(), "csrf": get_token(request)})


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


class PropertiesView(APIView):
    @extend_schema(
        responses=OpenApiTypes.OBJECT,
        description="Properties explicitly assigned to this user's clients.",
    )
    def get(self, request):
        return Response(
            {
                "properties": [
                    {
                        "id": p.id,
                        "site": p.site,
                        "client": p.client.name,
                        "brand": p.brand,
                        "category": p.category,
                        "types": p.search_types or ["web"],
                    }
                    for p in member_properties(request.user).order_by(
                        "client__name", "site"
                    )
                ]
            }
        )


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
        job = queue_refresh(p)
        return Response(
            {"status": job.status, "message": job.message},
            status=503 if job.status == "failed" else 202,
        )


class FilterFields(serializers.Serializer):
    start = serializers.DateField(required=False)
    end = serializers.DateField(required=False)
    comparison = serializers.ChoiceField(
        choices=["previous", "year", "none"], required=False
    )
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
    lift = serializers.FloatField(min_value=0, max_value=20, required=False)
    ranks = serializers.IntegerField(min_value=0, max_value=20, required=False)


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
    actions = serializers.ListField(child=serializers.DictField(), required=False)
    estimated_clicks = serializers.IntegerField(required=False, allow_null=True)
    ctr_gain = serializers.IntegerField(required=False, allow_null=True)
    rank_gain = serializers.IntegerField(required=False, allow_null=True)
    weekly_projection = serializers.IntegerField(required=False, allow_null=True)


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
        fields = FilterFields(data=request.query_params)
        unknown = set(request.query_params) - fields.fields.keys() - {"format"}
        if unknown:
            raise ValidationError(
                {"detail": "Unknown filters: " + ", ".join(sorted(unknown))}
            )
        fields.is_valid(raise_exception=True)
        f = default_filters(p) | fields.validated_data
        f["country"] = f["country"].lower()
        if f["end"] < f["start"] or f["end"] - f["start"] >= timedelta(days=366):
            raise ValidationError(
                {"detail": "Select between 1 and 366 consecutive days."}
            )
        if f["start"].year < 2000 or f["end"].year > 2100:
            raise ValidationError({"detail": "Date outside the reporting range."})
        if f["search_type"] not in (p.search_types or ["web"]):
            raise ValidationError(
                {"detail": "Search type is not synchronised for this property."}
            )
        if f["brand"] != "all" and not p.brand:
            raise ValidationError(
                {
                    "detail": "Configure the property brand before filtering branded queries."
                }
            )
        return Response(cached_report(p, f, module))
