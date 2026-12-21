import os
from datetime import date, timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import Client as Browser
from django.test import TestCase
from rest_framework.test import APIClient

from .analytics import (
    build_report,
    cached_report,
    default_filters,
    report_signature,
)
from .models import Client, Fact, Market, Property, Refresh
from .providers import SourceError, report
from .tasks import merge_seed_rows, queue_refresh, save_partition, sync_property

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


class HealthTests(TestCase):
    def test_health_checks_the_database_without_authentication(self):
        response = self.client.get("/api/health/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok"})

    def test_public_liveness_does_not_query_the_database(self):
        with self.assertNumQueries(0):
            response = self.client.get("/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "healthy"})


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

    @patch("intelligence.tasks.providers.gsc_token", return_value={})
    @patch("intelligence.tasks.pacific_today", return_value=DAY + timedelta(days=2))
    @patch("intelligence.tasks.providers.report")
    def test_missing_report_days_are_read_from_search_console(
        self, report, today, _token
    ):
        from .models import Partition
        from .tasks import ensure_reported_days

        def rows(site, headers, day, kind, grain, queries=()):
            if queries:
                return []
            if grain == "totals":
                return [google_row(["ind", "MOBILE"], 4, 40, 3)]
            return [
                google_row(
                    ["fresh query", "https://example.test/new", "ind", "MOBILE"],
                    4,
                    40,
                    3,
                )
            ]

        report.side_effect = rows
        gap = DAY + timedelta(days=1)
        stored = ensure_reported_days(self.prop, [(gap, gap)], "web")
        self.assertEqual(stored, 1)
        self.assertTrue(
            Fact.objects.filter(
                partition__day=gap, detail=False, clicks=4
            ).exists()
        )
        # Yesterday is fresh data, so it is stored but flagged preliminary.
        self.assertTrue(Partition.objects.get(day=gap).preliminary)
        calls = report.call_count
        self.assertEqual(
            ensure_reported_days(self.prop, [(gap, gap + timedelta(days=5))], "web"),
            0,
        )
        self.assertEqual(report.call_count, calls)
        # Once Google has finalized the day, the preliminary copy is read again.
        today.return_value = DAY + timedelta(days=5)
        self.assertEqual(ensure_reported_days(self.prop, [(gap, gap)], "web"), 1)
        self.assertFalse(Partition.objects.get(day=gap).preliminary)

    @patch("intelligence.providers.fetch", return_value={"rows": []})
    def test_requests_ask_google_for_fresh_data(self, fetch):
        report("sc-domain:example.test", {}, DAY, "web", "totals")
        self.assertEqual(fetch.call_args.kwargs["json"]["dataState"], "all")

    @patch("intelligence.tasks.dispatch")
    @patch("intelligence.tasks.providers.market_snapshot", side_effect=SourceError("x"))
    @patch("intelligence.tasks.providers.gsc_token", return_value={})
    @patch("intelligence.tasks.pacific_today", return_value=DAY + timedelta(days=2))
    @patch("intelligence.tasks.providers.report")
    def test_sync_reads_fresh_days_through_yesterday(
        self, report, _today, _token, _market, _dispatch
    ):
        from .models import Partition

        yesterday = DAY + timedelta(days=1)

        def rows(site, headers, day, kind, grain, queries=()):
            # Google has not published anything for yesterday yet.
            if queries or day == yesterday:
                return []
            if grain == "totals":
                return [google_row(["ind", "MOBILE"], 7, 70, 2)]
            return []

        report.side_effect = rows
        self.job.status = "queued"
        self.job.save()
        sync_property(str(self.job.pk))
        self.job.refresh_from_db()
        # Only Share of Search failed: an empty fresh day is not a GSC gap.
        self.assertEqual(self.job.status, "partial")
        self.assertNotIn("completeness", self.job.message)
        requested = {call.args[2] for call in report.call_args_list}
        self.assertIn(yesterday, requested)
        self.assertFalse(Partition.objects.filter(day=yesterday).exists())
        self.assertTrue(Partition.objects.get(day=DAY).preliminary)
        self.assertFalse(
            Partition.objects.get(day=DAY - timedelta(days=1)).preliminary
        )

    def test_reports_flag_preliminary_days(self):
        save_partition(
            self.job,
            DAY + timedelta(days=1),
            "web",
            {"totals": [google_row(["ind", "MOBILE"], 5, 50, 3)], "detail": []},
            preliminary=True,
        )
        r = build_report(
            self.prop, self.f | {"end": DAY + timedelta(days=1)}, "overview"
        )
        self.assertEqual(r["preliminary_days"], [str(DAY + timedelta(days=1))])
        self.assertEqual([t["preliminary"] for t in r["trend"]], [False, True])

    def test_custom_comparison_uses_the_selected_dates(self):
        from rest_framework.exceptions import ValidationError

        from .api import report_filters

        yesterday = DAY - timedelta(days=1)
        save_partition(
            self.job,
            yesterday,
            "web",
            {"totals": [google_row(["usa", "DESKTOP"], 5, 100, 20)], "detail": []},
        )
        chosen = self.f | {
            "comparison": "custom",
            "compare_start": yesterday,
            "compare_end": yesterday,
        }
        report = build_report(self.prop, chosen, "overview")
        self.assertEqual(
            report["comparison_windows"], [[str(yesterday), str(yesterday)]]
        )
        self.assertEqual(report["changes"]["clicks"], 55)
        with self.assertRaises(ValidationError):
            report_filters(self.prop, {"comparison": "custom"})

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

    @patch.dict(os.environ, {"REDIS_URL": ""})
    @patch("intelligence.tasks.threading.Thread")
    def test_refresh_runs_in_process_when_redis_is_absent(self, thread):
        self.job.status = "complete"
        self.job.save()
        job = queue_refresh(self.prop)
        self.assertEqual(job.status, "queued")
        self.assertNotEqual(job.id, self.job.id)
        thread.assert_called_once()
        thread.return_value.start.assert_called_once()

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

    @patch("intelligence.providers.fetch", return_value={"rows": []})
    def test_competitor_seeds_are_requested_together(self, fetch):
        report(
            "sc-domain:example.test",
            {},
            DAY,
            "web",
            "detail",
            ("naukri", "indeed"),
        )
        filters = fetch.call_args.kwargs["json"]["dimensionFilterGroups"]
        self.assertEqual(
            filters[0]["filters"][0]["expression"],
            "^(naukri|indeed)$",
        )
        self.assertEqual(fetch.call_args.kwargs["json"]["rowLimit"], 25000)

    def test_complete_competitor_rows_replace_the_click_sample(self):
        partial = [
            google_row(["naukri", "/a", "ind", "MOBILE"], 1, 2, 4),
            google_row(["other", "/b", "ind", "MOBILE"], 3, 4, 6),
        ]
        complete = [google_row(["naukri", "/a", "ind", "MOBILE"], 1, 40, 9)]
        merged = merge_seed_rows(partial, complete, ["naukri", "indeed"])
        self.assertEqual([row["keys"][0] for row in merged], ["other", "naukri"])
        self.assertEqual(merged[1]["impressions"], 40)
        kept = merge_seed_rows(partial, [], ["naukri"])
        self.assertEqual(len(kept), 2)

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

    def test_dashboard_gets_the_saved_report_while_a_new_one_is_prepared(self):
        from .analytics import prepare_reports

        prepare_reports(self.prop)
        save_partition(self.job, DAY, "web", {"totals": [], "detail": []})
        self.prop.refresh_from_db()
        cache.clear()
        defaults = default_filters(self.prop)
        with (
            patch(
                "intelligence.analytics.build_report",
                side_effect=AssertionError("should not build during the request"),
            ),
            patch("intelligence.analytics.prepare_in_background") as prepare,
        ):
            report = cached_report(self.prop, defaults, "overview", stale=True)
        self.assertEqual(report["metrics"]["clicks"], 60)
        self.assertTrue(report["stale"])
        prepare.assert_called_once_with(self.prop.pk)
        prepare_reports(self.prop)
        cache.clear()
        fresh = cached_report(self.prop, defaults, "overview", stale=True)
        self.assertEqual(fresh["metrics"]["clicks"], 0)
        self.assertNotIn("stale", fresh)

    def test_reports_are_prepared_again_when_data_moves_meanwhile(self):
        from .analytics import prepare_once, prepare_reports
        from .models import PreparedReport, Property

        moved = []

        def build_then_move(prop):
            prepare_once(prop)
            if not moved:
                moved.append(1)
                Property.objects.filter(pk=prop.pk).update(
                    generation=prop.generation + 1
                )

        with patch(
            "intelligence.analytics.prepare_once", side_effect=build_then_move
        ) as once:
            prepare_reports(self.prop)
        self.assertEqual(once.call_count, 2)
        self.prop.refresh_from_db()
        self.assertEqual(
            PreparedReport.objects.get(prop=self.prop, module="overview").signature,
            report_signature(self.prop, default_filters(self.prop), "overview"),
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
