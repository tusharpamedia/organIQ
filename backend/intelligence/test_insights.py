import json
from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from .insights import InsightError, supported_findings
from .models import Client, PeriodInsight, Property, Refresh
from .tasks import generate_insight, save_partition
from .tests import DAY, google_row, partition


@override_settings(ANTHROPIC_API="test-key-only")
class PeriodInsightTests(TestCase):
    def setUp(self):
        cache.clear()
        self.tenant = Client.objects.create(name="Pilot")
        self.prop = Property.objects.create(
            client=self.tenant, site="sc-domain:example.test"
        )
        self.user = get_user_model().objects.create_user("analyst")
        self.tenant.members.add(self.user)
        self.job = Refresh.objects.create(prop=self.prop, status="running")
        partition(self.job, DAY)
        self.api = APIClient()
        self.api.force_authenticate(self.user)
        self.prefix = f"/api/properties/{self.prop.pk}/"
        self.params = {"start": str(DAY), "end": str(DAY)}
        self.signature = self.overview()["insight_signature"]
        self.url = self.prefix + f"insights/{self.signature}/"
        self.post_url = self.url + f"?start={DAY}&end={DAY}"

    def overview(self, **filters):
        return self.api.get(
            self.prefix + "reports/overview/", self.params | filters
        ).json()

    @patch("intelligence.tasks.generate_insight.delay")
    @patch("intelligence.insights.requests.post")
    def test_saved_generation_retry_and_evidence_isolation(self, provider, enqueue):
        self.assertEqual(self.api.get(self.url).json()["status"], "missing")
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.api.post(self.post_url).status_code, 202)
            self.assertEqual(self.api.post(self.post_url).status_code, 202)
        enqueue.assert_called_once()
        pk, first = enqueue.call_args.args
        provider.return_value.status_code = 429
        generate_insight(pk, first)
        self.assertEqual(self.api.get(self.url).json()["status"], "failed")
        with self.captureOnCommitCallbacks(execute=True):
            self.api.post(self.post_url)
        pk, second = enqueue.call_args.args
        self.assertNotEqual(first, second)
        generate_insight(pk, first)
        self.assertEqual(provider.call_count, 1)
        finding = {
            "observation": "The leading page attracts visits.",
            "next_check": "Review the landing experience.",
            "fact": "leading_page",
        }
        provider.return_value.status_code = 200
        provider.return_value.json.return_value = {
            "stop_reason": "end_turn",
            "content": [{"type": "text", "text": json.dumps({"findings": [finding]})}],
            "usage": {"input_tokens": 100, "output_tokens": 40},
        }
        generate_insight(pk, second)
        generate_insight(pk, second)
        sent = provider.call_args.kwargs["json"]
        self.assertEqual(sent["model"], "claude-sonnet-5")
        self.assertNotIn("example.test", str(sent))
        cache.clear()
        with self.captureOnCommitCallbacks(execute=True):
            result = self.api.post(self.post_url).json()
        self.assertEqual(result["status"], "ready")
        self.assertEqual(result["findings"], [finding])
        self.assertIn(
            "example.test", result["evidence"]["facts"]["leading_page"]["page"]
        )
        saved = PeriodInsight.objects.get()
        self.assertEqual(saved.requested_by, self.user)
        self.assertEqual(saved.usage["output_tokens"], 40)
        self.assertEqual(enqueue.call_count, 2)
        self.assertEqual(provider.call_count, 2)
        outsider = Property.objects.create(
            client=Client.objects.create(name="Other"), site=self.prop.site
        )
        self.assertEqual(
            self.api.get(
                self.url.replace(self.prefix, f"/api/properties/{outsider.pk}/")
            ).status_code,
            404,
        )
        self.tenant.members.remove(self.user)
        self.assertEqual(self.api.get(self.url).status_code, 404)
        self.assertEqual(self.api.post(self.post_url).status_code, 404)

    def test_period_filters_and_corrections(self):
        self.assertIsNone(
            self.overview(start=str(DAY - timedelta(days=1)))["insight_signature"]
        )
        self.assertNotEqual(
            self.signature, self.overview(device="mobile")["insight_signature"]
        )
        self.assertIsNone(self.overview(device="tablet")["insight_signature"])
        partition(self.job, DAY + timedelta(days=10))
        self.assertEqual(self.signature, self.overview()["insight_signature"])
        save_partition(
            self.job,
            DAY,
            "web",
            {
                "totals": [google_row(["ind", "MOBILE"], 14, 200, 4)],
                "detail": [],
            },
        )
        self.assertNotEqual(self.signature, self.overview()["insight_signature"])
        self.assertEqual(self.api.post(self.post_url).status_code, 409)

    @patch("intelligence.tasks.generate_insight.delay", side_effect=RuntimeError())
    def test_queue_failure_and_expired_lease_recovery(self, enqueue):
        with self.captureOnCommitCallbacks(execute=True):
            self.api.post(self.post_url)
        self.assertEqual(self.api.get(self.url).json()["status"], "failed")
        PeriodInsight.objects.update(
            status="running", touched=timezone.now() - timedelta(hours=1)
        )
        self.assertEqual(self.api.get(self.url).json()["status"], "expired")
        enqueue.side_effect = None
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.api.post(self.post_url).status_code, 202)
        self.assertEqual(self.api.get(self.url).json()["status"], "queued")

    @override_settings(ANTHROPIC_API="")
    def test_missing_configuration(self):
        self.assertEqual(self.api.get(self.url).json()["status"], "unconfigured")
        self.assertEqual(self.api.post(self.post_url).status_code, 503)
        self.assertFalse(PeriodInsight.objects.exists())

    def test_only_publish_findings_with_supported_evidence(self):
        good = {
            "fact": "clicks",
            "observation": "Searches brought visits.",
            "next_check": "Inspect landing pages.",
        }
        invalid = [
            good | {"observation": "Revenue rose 90%"},
            good | {"fact": "revenue"},
        ]
        self.assertEqual(supported_findings(invalid + [good], {"clicks": {}}), [good])
        with self.assertRaises(InsightError):
            supported_findings(invalid, {"clicks": {}})
