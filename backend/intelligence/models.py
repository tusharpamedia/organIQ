import uuid

from django.conf import settings
from django.core.serializers.json import DjangoJSONEncoder
from django.db import models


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
