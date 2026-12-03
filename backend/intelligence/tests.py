from datetime import date, timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import Client as Browser
from django.test import TestCase
from rest_framework.test import APIClient

from .analytics import build_report, cached_report, default_filters
from .models import Client, Fact, Market, Property, Refresh
from .providers import SourceError, report
from .tasks import queue_refresh, save_partition, sync_property

DAY = date(2026, 6, 15)


def google_row(keys, clicks, impressions, pos):
    return {
        "keys": keys,
        "clicks": clicks,
        "impressions": impressions,
        "position": pos,
        "ctr": clicks / impressions,
    }


def partition(job, day):
    save_partition(
        job,
        day,
        "web",
        {
            "totals": [google_row(["ind", "MOBILE"], 60, 1000, 5)],
            "detail": [
                google_row(
                    ["brand kit", "https://example.test/a", "ind", "MOBILE"], 2, 400, 5
                ),
                google_row(
                    ["best kit", "https://example.test/b", "ind", "MOBILE"], 40, 400, 7
                ),
            ],
        },
    )


class AnalyticsTests(TestCase):
    def setUp(self):
        cache.clear()
        self.tenant = Client.objects.create(name="Example")
        self.prop = Property.objects.create(
            client=self.tenant,
            site="sc-domain:example.test",
            brand="Brand",
            category="Kits",
        )
        self.job = Refresh.objects.create(prop=self.prop, status="running")
        partition(self.job, DAY)
        self.prop.refresh_from_db()
        self.f = default_filters(self.prop) | {"start": DAY, "end": DAY}

    def test_real_totals_vs_query_grain(self):
        r = build_report(self.prop, self.f, "overview")
        self.assertEqual(
            r["metrics"], {"clicks": 60, "impressions": 1000, "ctr": 6, "position": 5}
        )
        self.assertEqual(r["estimated_clicks"], 38)
        self.assertFalse(r["comparable"])
        d = build_report(self.prop, self.f | {"brand": "branded"}, "overview")
        self.assertEqual(d["metrics"]["clicks"], 2)
        self.assertTrue(d["detail"])

    def test_weighted_aggregation_and_zero_vs_missing(self):
        yesterday = DAY - timedelta(days=1)
        save_partition(
            self.job,
            yesterday,
            "web",
            {"totals": [google_row(["usa", "DESKTOP"], 5, 100, 20)], "detail": []},
        )
        r = build_report(self.prop, self.f | {"start": yesterday}, "overview")
        self.assertAlmostEqual(r["metrics"]["position"], 7000 / 1100, places=3)
        self.assertAlmostEqual(r["metrics"]["ctr"], 6500 / 1100, places=3)
        self.assertEqual(
            build_report(self.prop, self.f | {"country": "gbr"}, "overview")["metrics"][
                "clicks"
            ],
            0,
        )
        self.assertIsNone(
            build_report(
                self.prop,
                self.f
                | {"start": DAY + timedelta(days=1), "end": DAY + timedelta(days=1)},
                "overview",
            )["metrics"]["clicks"]
        )

    def test_atomic_replacement_retry_and_generation(self):
        first = cached_report(self.prop, self.f, "overview")
        self.assertEqual(first["metrics"]["clicks"], 60)
        partition(self.job, DAY)
        self.assertEqual(Fact.objects.count(), 3)
        with self.assertRaises(KeyError):
            save_partition(self.job, DAY, "web", {"totals": [], "detail": [{}]})
        self.assertEqual(Fact.objects.count(), 3)
        save_partition(self.job, DAY, "web", {"totals": [], "detail": []})
        self.prop.refresh_from_db()
        self.assertEqual(
            cached_report(self.prop, self.f, "overview")["metrics"]["clicks"], 0
        )

    def test_partial_coverage_and_forecast_guards(self):
        r = build_report(
            self.prop, self.f | {"start": DAY - timedelta(days=4)}, "forecast"
        )
        self.assertEqual(r["ctr_gain"], 10)
        self.assertIsNone(r["weekly_projection"])
        self.assertIsNone(r["changes"]["clicks"])
        self.assertIsNone(r["trend"][0]["clicks"])

    def test_market_uses_exact_indian_seed_and_retains_missing(self):
        Market.objects.create(
            prop=self.prop,
            payload={
                "status": "partial",
                "pan_india": {
                    "entities": [
                        {
                            "name": "Brand",
                            "keyword_used": "brand kit",
                            "tagged_volume": 900,
                        },
                        {
                            "name": "Other",
                            "keyword_used": "other kit",
                            "tagged_volume": 1000,
                        },
                    ]
                },
            },
        )
        m = build_report(self.prop, self.f, "market")["market"]
        self.assertEqual(m["matches"][0]["clicks"], 2)
        self.assertIsNone(m["matches"][1]["clicks"])
        self.assertIsNone(m["regions"][0]["entities"][0]["share_pct"])
        self.assertEqual(
            build_report(self.prop, self.f | {"country": "usa"}, "market")["market"][
                "matches"
            ],
            [],
        )

    def test_pagination_and_opportunity_evidence(self):
        r = build_report(self.prop, self.f | {"limit": 1}, "keywords")
        self.assertEqual((r["count"], len(r["rows"])), (2, 1))
        r = build_report(
            self.prop,
            self.f | {"impact": "10", "effort": "Low", "category": "Keyword"},
            "opportunities",
        )
        self.assertEqual(r["rows"][0]["impact"], 38)
        self.assertTrue(r["rows"][0]["page"])

    @patch("intelligence.tasks.sync_property.delay")
    def test_duplicate_refresh_coalesced(self, delay):
        self.assertEqual(queue_refresh(self.prop).id, self.job.id)
        delay.assert_not_called()

    @patch(
        "intelligence.tasks.providers.gsc_token",
        side_effect=SourceError("OAuth rejected."),
    )
    @patch(
        "intelligence.tasks.providers.market_snapshot",
        side_effect=SourceError("Unavailable."),
    )
    def test_failures_preserve_previous_facts(self, market, token):
        self.job.status = "queued"
        self.job.save()
        sync_property(str(self.job.pk))
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "failed")
        self.assertEqual(Fact.objects.count(), 3)
        self.assertIsNone(self.prop.last_gsc)

    @patch("intelligence.providers.fetch", return_value={"rows": [{"keys": []}]})
    def test_incomplete_rows_rejected(self, fetch):
        with self.assertRaises(SourceError):
            report("sc-domain:example.test", {}, DAY, "web", "detail")

    def test_access_control_validation_and_cached_isolation(self):
        u = get_user_model().objects.create_user(
            "member", password="test-password-only"
        )
        self.tenant.members.add(u)
        outsider = Property.objects.create(
            client=Client.objects.create(name="Separate"), site=self.prop.site
        )
        api = APIClient()
        url = f"/api/properties/{self.prop.pk}/reports/overview/"
        self.assertEqual(api.get(url).status_code, 403)
        api.force_authenticate(u)
        self.assertEqual(api.get(url).status_code, 200)
        for path in ("reports/overview/", "status/", "refresh/"):
            endpoint = f"/api/properties/{outsider.pk}/{path}"
            response = api.post(endpoint) if path == "refresh/" else api.get(endpoint)
            self.assertEqual(response.status_code, 404)
        self.assertEqual(api.get(url, {"device": "alien"}).status_code, 400)
        self.assertEqual(
            api.get(url, {"start": "2026-01-02", "end": "2026-01-01"}).status_code, 400
        )
        self.assertEqual(len(api.get("/api/properties/").json()["properties"]), 1)
        self.tenant.members.remove(u)
        self.assertEqual(api.get(url).status_code, 404)

    def test_session_csrf(self):
        get_user_model().objects.create_user("member", password="test-password-only")
        client = Browser(enforce_csrf_checks=True)
        credentials = {"username": "member", "password": "test-password-only"}
        self.assertEqual(client.post("/api/login/", credentials).status_code, 403)
        token = client.get("/api/session/").json()["csrf"]
        session = client.post("/api/login/", credentials, HTTP_X_CSRFTOKEN=token)
        self.assertEqual(session.json()["username"], "member")
        self.assertEqual(client.post("/api/logout/").status_code, 403)
        self.assertEqual(
            client.post(
                "/api/logout/", HTTP_X_CSRFTOKEN=session.json()["csrf"]
            ).status_code,
            204,
        )

    def test_prepared_report_survives_cache_eviction_and_is_versioned(self):
        from .analytics import prepare_reports
        from .models import PreparedReport

        prepare_reports(self.prop)
        self.assertEqual(PreparedReport.objects.filter(prop=self.prop).count(), 7)
        cache.clear()
        defaults = default_filters(self.prop)
        with patch(
            "intelligence.analytics.build_report",
            side_effect=AssertionError("should load prepared data"),
        ):
            self.assertEqual(
                cached_report(self.prop, defaults, "overview")["metrics"]["clicks"], 60
            )
        save_partition(self.job, DAY, "web", {"totals": [], "detail": []})
        self.prop.refresh_from_db()
        self.assertEqual(
            cached_report(self.prop, defaults, "overview")["metrics"]["clicks"], 0
        )

    def test_omitted_queries_do_not_create_false_traffic_losses(self):
        yesterday = DAY - timedelta(days=1)
        save_partition(
            self.job,
            yesterday,
            "web",
            {
                "totals": [],
                "detail": [
                    google_row(["suppressed", "/old", "ind", "MOBILE"], 50, 100, 2)
                ],
            },
        )
        report_data = build_report(self.prop, self.f, "opportunities")
        self.assertFalse(any(r["keyword"] == "suppressed" for r in report_data["rows"]))
