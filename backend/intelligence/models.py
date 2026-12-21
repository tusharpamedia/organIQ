import uuid

from django.conf import settings
from django.contrib.auth.models import User
from django.core.serializers.json import DjangoJSONEncoder
from django.db import models


class DashboardUser(User):
    """Separate admin permission for creating ordinary dashboard logins."""

    class Meta:
        proxy = True
        default_permissions = ("add",)


class Client(models.Model):
    name = models.CharField(max_length=160, unique=True)
    members = models.ManyToManyField(settings.AUTH_USER_MODEL, related_name="clients")


class Property(models.Model):
    client = models.ForeignKey(Client, on_delete=models.CASCADE)
    site = models.CharField(max_length=512)
    credential = models.SlugField(default="default")
    brand = models.CharField(max_length=160, blank=True)
    category = models.CharField(max_length=160, blank=True)
    competitors = models.JSONField(default=list)
    cities = models.JSONField(default=list)
    search_types = models.JSONField(default=list)
    last_gsc = models.DateTimeField(null=True)
    last_sos = models.DateTimeField(null=True)
    generation = models.PositiveBigIntegerField(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["client", "site"], name="unique_client_site"
            )
        ]


class Partition(models.Model):
    prop = models.ForeignKey(Property, on_delete=models.CASCADE)
    day = models.DateField()
    search_type = models.CharField(max_length=12)
    source = models.JSONField()
    truncated = models.BooleanField(default=False)
    # Fresh Search Console data that Google may still revise. Re-read until final.
    preliminary = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["prop", "day", "search_type"], name="unique_daily_report"
            )
        ]


class Fact(models.Model):
    partition = models.ForeignKey(Partition, on_delete=models.CASCADE)
    detail = models.BooleanField()
    country = models.CharField(max_length=3)
    device = models.CharField(max_length=12)
    keyword = models.TextField(blank=True)
    page = models.TextField(blank=True)
    clicks = models.PositiveBigIntegerField()
    impressions = models.PositiveBigIntegerField()
    position_sum = models.FloatField()

    class Meta:
        indexes = [models.Index(fields=["partition", "detail", "country", "device"])]


class Market(models.Model):
    prop = models.ForeignKey(Property, on_delete=models.CASCADE)
    captured = models.DateTimeField(auto_now_add=True)
    payload = models.JSONField()

    class Meta:
        indexes = [models.Index(fields=["prop", "-captured"])]


class Refresh(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    prop = models.ForeignKey(Property, on_delete=models.CASCADE)
    backfill_start = models.DateField(null=True)
    backfill_end = models.DateField(null=True)
    status = models.CharField(max_length=16, default="queued")
    created = models.DateTimeField(auto_now_add=True)
    touched = models.DateTimeField(auto_now=True)
    message = models.CharField(max_length=500, blank=True)

    class Meta:
        indexes = [models.Index(fields=["prop", "-created"])]
        constraints = [
            models.UniqueConstraint(
                fields=["prop"],
                condition=models.Q(status__in=["queued", "running"]),
                name="one_active_refresh",
            )
        ]


class PreparedReport(models.Model):
    prop = models.ForeignKey(Property, on_delete=models.CASCADE)
    module = models.CharField(max_length=20)
    signature = models.CharField(max_length=64)
    payload = models.JSONField(encoder=DjangoJSONEncoder)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["prop", "module"], name="one_prepared_module"
            )
        ]


class PeriodInsight(models.Model):
    prop = models.ForeignKey(Property, on_delete=models.CASCADE)
    signature = models.CharField(max_length=64)
    start = models.DateField()
    end = models.DateField()
    evidence = models.JSONField()
    model = models.CharField(max_length=80)
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL
    )
    created = models.DateTimeField(auto_now_add=True)
    touched = models.DateTimeField(auto_now=True)
    status = models.CharField(max_length=16, default="queued")
    attempt = models.UUIDField(default=uuid.uuid4)
    findings = models.JSONField(default=list)
    usage = models.JSONField(default=dict)
    message = models.CharField(max_length=240, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["prop", "signature"], name="unique_period_insight"
            )
        ]


class WorkspaceRole(models.Model):
    client = models.ForeignKey(Client, on_delete=models.CASCADE)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    role = models.CharField(
        max_length=8, choices=[(x, x) for x in ("admin", "analyst", "viewer")]
    )

    class Meta:
        unique_together = [("client", "user")]


class Invitation(models.Model):
    client = models.ForeignKey(Client, on_delete=models.CASCADE)
    username = models.CharField(max_length=150)
    role = models.CharField(max_length=8)
    digest = models.CharField(max_length=64, unique=True)
    expires = models.DateTimeField()
    used = models.BooleanField(default=False)


class WorkspaceRecord(models.Model):
    prop = models.ForeignKey(Property, on_delete=models.CASCADE)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL
    )
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        abstract = True


class AuditEntry(WorkspaceRecord):
    event = models.CharField(max_length=80)
    details = models.JSONField(default=dict, encoder=DjangoJSONEncoder)


class Section(WorkspaceRecord):
    name = models.CharField(max_length=120)
    version = models.PositiveIntegerField(default=1)
    kind = models.CharField(max_length=12)
    definition = models.TextField()
    parent = models.ForeignKey("self", null=True, on_delete=models.PROTECT)

    class Meta:
        unique_together = [("prop", "name", "version")]


class Annotation(WorkspaceRecord):
    day = models.DateField()
    title = models.CharField(max_length=180)
    kind = models.CharField(max_length=24)
    note = models.TextField(blank=True)
    section = models.ForeignKey(Section, null=True, on_delete=models.PROTECT)
    control = models.ForeignKey(
        Section, null=True, related_name="+", on_delete=models.PROTECT
    )
    outcome = models.TextField(blank=True)


class SavedView(WorkspaceRecord):
    audience = models.CharField(max_length=8, default="all")
    name = models.CharField(max_length=120)
    filters = models.JSONField(encoder=DjangoJSONEncoder)
    module = models.CharField(max_length=24)
    kpis = models.JSONField(default=list)


class AlertRule(WorkspaceRecord):
    name = models.CharField(max_length=120)
    section = models.ForeignKey(Section, null=True, on_delete=models.PROTECT)
    metric = models.CharField(max_length=16)
    absolute = models.FloatField()
    relative = models.FloatField()
    min_volume = models.PositiveIntegerField()
    persistence = models.PositiveSmallIntegerField()
    severity = models.CharField(max_length=8)
    enabled = models.BooleanField(default=True)


class AlertEvent(WorkspaceRecord):
    rule = models.ForeignKey(AlertRule, on_delete=models.CASCADE)
    first_day = models.DateField()
    last_day = models.DateField()
    evidence = models.JSONField()
    status = models.CharField(max_length=16, default="open")
    owner = models.CharField(max_length=150, blank=True)
    reason = models.TextField(blank=True)
    snooze_until = models.DateField(null=True)

    class Meta:
        unique_together = [("rule", "first_day")]


class Investigation(WorkspaceRecord):
    question = models.TextField()
    playbook = models.CharField(max_length=24)
    filters = models.JSONField(encoder=DjangoJSONEncoder)
    section = models.ForeignKey(Section, null=True, on_delete=models.PROTECT)
    alert = models.ForeignKey(AlertEvent, null=True, on_delete=models.SET_NULL)
    status = models.CharField(max_length=12, default="queued")
    answer = models.JSONField(default=dict)
    owner = models.CharField(max_length=150, blank=True)
    message = models.CharField(max_length=240, blank=True)
    touched = models.DateTimeField(auto_now=True)


class CaseReview(WorkspaceRecord):
    case = models.ForeignKey(
        Investigation, on_delete=models.CASCADE, related_name="reviews"
    )
    verdict = models.CharField(max_length=12)
    cause = models.TextField(blank=True)
    action = models.TextField()
    owner = models.CharField(max_length=150, blank=True)
    action_date = models.DateField()
    evaluate_on = models.DateField()
    outcome = models.TextField(blank=True)


class DailyBrief(models.Model):
    prop = models.ForeignKey(Property, on_delete=models.CASCADE)
    day = models.DateField()
    generated = models.DateTimeField(auto_now=True)
    content = models.JSONField(encoder=DjangoJSONEncoder)

    class Meta:
        unique_together = [("prop", "day")]


class ReviewItem(models.Model):
    """One piece of organIQ's daily text. A client sees it only once approved."""

    prop = models.ForeignKey(Property, on_delete=models.CASCADE)
    day = models.DateField()  # The day it was written, India time.
    slot = models.CharField(max_length=80)  # Where it shows, such as today.verdict.
    family = models.CharField(max_length=12)  # Its auto-approve family, or "review".
    reason = models.CharField(max_length=200)
    note = models.TextField(blank=True)  # The team note it disagrees with, if any.
    content = models.JSONField(encoder=DjangoJSONEncoder)
    # waiting, approved (by a person), auto (by a rule) or team (kept from the client).
    status = models.CharField(max_length=8, default="waiting")
    edited = models.BooleanField(default=False)
    decided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL
    )
    decided = models.DateTimeField(null=True)
    written = models.DateTimeField()

    class Meta:
        unique_together = [("prop", "day", "slot")]


class AutoApprove(models.Model):
    """A family of text the team lets through without review."""

    prop = models.ForeignKey(Property, on_delete=models.CASCADE)
    family = models.CharField(max_length=12)
    enabled = models.BooleanField(default=False)

    class Meta:
        unique_together = [("prop", "family")]


class ClientQuestion(WorkspaceRecord):
    """A question the client sent to the SEO team from Today."""

    text = models.TextField()
    reply = models.TextField(blank=True)
    replied_by = models.CharField(max_length=150, blank=True)
    replied = models.DateTimeField(null=True)


class Edition(models.Model):
    """One morning's version: its dates, and the report its text was written from.

    A client is shown the newest edition whose verdict is approved, numbers and
    text together, so both always describe the same days.
    """

    prop = models.ForeignKey(Property, on_delete=models.CASCADE)
    day = models.DateField()  # The morning it was written, India time.
    start = models.DateField()
    end = models.DateField()
    report = models.JSONField(encoder=DjangoJSONEncoder)
    written = models.DateTimeField()

    class Meta:
        unique_together = [("prop", "day")]
