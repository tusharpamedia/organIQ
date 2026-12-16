from datetime import date, timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase
from rest_framework.test import APIClient

from .analytics import default_filters
from .models import (
    AlertEvent,
    AlertRule,
    Annotation,
    AuditEntry,
    Client,
    Fact,
    Investigation,
    Partition,
    Property,
    Refresh,
    Section,
    WorkspaceRole,
)
from .monitoring import evaluate_rule, generate_daily
from .tasks import run_case, save_partition
from .tests import google_row

DAY = date(2026, 11, 29)


class PilotTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client_org = Client.objects.create(name="Recruitment")
        self.prop = Property.objects.create(
            client=self.client_org, site="https://jobs.example/", category="Recruitment"
        )
        self.user = get_user_model().objects.create_user("pilot")
        self.client_org.members.add(self.user)
        self.api = APIClient()
        self.api.force_authenticate(self.user)
        self.base = f"/api/properties/{self.prop.id}/"
        self.prop_job = Refresh.objects.create(prop=self.prop, status="running")
        for offset in range(31):
            self.put(DAY - timedelta(days=offset), 20 if offset < 3 else 100)
        self.prop.refresh_from_db()
        self.f = default_filters(self.prop) | {
            "start": DAY,
            "end": DAY,
            "comparison": "weekday",
        }

    def put(self, day, clicks):
        save_partition(
            self.prop_job,
            day,
            "web",
            {
                "totals": [google_row(["ind", "MOBILE"], clicks, 1000, 5)],
                "detail": [
                    google_row(
                        ["job", "https://jobs.example/job/a", "ind", "MOBILE"],
                        clicks,
                        800,
                        6,
                    ),
                    google_row(
                        ["work", "https://jobs.example/search/b", "ind", "MOBILE"],
                        0,
                        200,
                        12,
                    ),
                ],
            },
        )

    def post(self, resource, data):
        return self.api.post(
            self.base + "workspace/" + resource + "/", data, format="json"
        )

    def get(self, resource, **params):
        return self.api.get(self.base + "workspace/" + resource + "/", params)

    def section(
        self, name="Launch", kind="cohort", definition="https://jobs.example/job/a"
    ):
        r = self.post("sections", dict(name=name, kind=kind, definition=definition))
        self.assertEqual(r.status_code, 201, r.data)
        return r.data["id"]

    def test_sections_launch_chart_sharing_and_matching_weekdays(self):
        sid = self.section()
        self.section(definition="https://jobs.example/search/b")
        note = self.post(
            "annotations",
            {
                "title": "Template launch",
                "day": str(DAY),
                "kind": "initiative",
                "section": sid,
                "note": "Frozen at release",
            },
        )
        self.assertEqual(note.status_code, 201, note.data)
        params = {
            "section": sid,
            "start": str(DAY),
            "end": str(DAY),
            "comparison": "weekday",
        }
        r = self.api.get(self.base + "reports/overview/", params).json()
        self.assertTrue(r["comparable"])
        self.assertEqual(r["changes"]["clicks"], -80)
        self.assertEqual(len(r["comparison_windows"]), 4)
        self.assertEqual(
            self.get("markers", **params).json()[0]["title"], "Template launch"
        )
        impact = self.get("launch", id=note.data["id"]).json()["groups"][0]
        self.assertEqual(
            (
                impact["version"],
                impact["after"]["visible_pages"],
                impact["after"]["clicks"],
            ),
            (1, 1, 20),
        )
        shared = self.post(
            "views",
            {
                "name": "Launch",
                "module": "overview",
                "filters": params,
                "kpis": ["ctr", "clicks"],
            },
        )
        self.assertEqual(shared.status_code, 201, shared.data)
        self.assertEqual(self.get("views").json()[0]["filters"]["section"], sid)
        self.assertEqual(
            self.get("comparisons", start=DAY, end=DAY).json()[0]["version"], 2
        )
        other = Property.objects.create(
            client=Client.objects.create(name="Finance"), site="https://other.example"
        )
        foreign = Section.objects.create(
            prop=other, name="Other", kind="prefix", definition="https://other.example/"
        )
        self.assertEqual(
            self.api.get(
                self.base + "reports/overview/", params | {"section": foreign.pk}
            ).status_code,
            404,
        )
        self.assertEqual(
            self.post(
                "annotations",
                {"title": "Foreign", "day": DAY, "kind": "note", "section": foreign.pk},
            ).status_code,
            404,
        )

    def test_persistent_rules_volume_dedup_snooze_and_review(self):
        values = {
            "name": "Material click decline",
            "metric": "clicks",
            "absolute": 10,
            "relative": 8,
            "min_volume": 2000,
            "persistence": 2,
            "severity": "high",
        }
        self.assertEqual(self.post("rules", values).status_code, 201)
        rule = AlertRule.objects.get()
        self.assertIsNone(evaluate_rule(self.prop, rule, DAY, self.f))
        rule.min_volume = 500
        rule.save()
        a = evaluate_rule(self.prop, rule, DAY - timedelta(days=1), self.f)
        self.assertEqual(evaluate_rule(self.prop, rule, DAY, self.f).id, a.id)
        self.assertEqual(AlertEvent.objects.count(), 1)
        self.assertEqual(
            self.post("alerts", {"id": a.id, "status": "dismissed"}).status_code, 400
        )
        self.assertEqual(
            self.post("alerts", {"id": a.id, "status": "resolved"}).status_code, 400
        )
        self.assertEqual(
            self.post(
                "alerts",
                {
                    "id": a.id,
                    "status": "dismissed",
                    "reason": "Seasonal hiring pause",
                    "owner": "pilot",
                },
            ).status_code,
            201,
        )
        with patch(
            "intelligence.monitoring.pacific_today",
            return_value=DAY + timedelta(days=3),
        ):
            brief = generate_daily(self.prop)
        self.assertEqual(brief.content["alerts"], [])
        self.assertEqual(len(brief.content["false_positives"]), 1)
        self.assertTrue(
            AuditEntry.objects.filter(event="alerts.saved", actor=self.user).exists()
        )

    def test_case_retrieval_is_reviewed_scoped_and_versioned(self):
        sid = self.section("Job listings")
        q = {
            "question": "Why did mobile clicks fall on Job listings? Compare four matching weekdays.",
            "filters": {"start": str(DAY), "end": str(DAY)},
        }
        with (
            patch("intelligence.workspace_api.dispatch") as queued,
            self.captureOnCommitCallbacks(execute=True),
        ):
            response = self.post("cases", q)
            self.assertEqual(response.status_code, 201, response.data)
        queued.assert_called_once()
        case = Investigation.objects.get()
        run_case(case.pk)
        case.refresh_from_db()
        self.assertEqual(case.status, "ready", case.message)
        self.assertEqual(case.section_id, sid)
        self.assertEqual(case.answer["changes"]["clicks"], -80)
        self.assertEqual(
            case.answer["groups"]["page"][0]["name"], "https://jobs.example/job/a"
        )
        self.assertEqual(case.answer["reviewed_cases"], [])
        verdict = {
            "case": case.pk,
            "verdict": "confirmed",
            "cause": "Verified deployment incident",
            "action": "Roll back template",
            "action_date": DAY,
            "evaluate_on": DAY,
            "owner": "pilot",
        }
        self.assertEqual(self.post("reviews", verdict).status_code, 201)
        self.assertEqual(
            self.post(
                "reviews", verdict | {"verdict": "rejected", "cause": "New evidence"}
            ).status_code,
            201,
        )
        again = self.post("cases", q).data["id"]
        run_case(again)
        lesson = Investigation.objects.get(pk=again).answer["reviewed_cases"][0]
        self.assertEqual((lesson["verdict"], lesson["cause"]), ("rejected", ""))
        self.assertEqual(
            self.get("reviews").json()[1]["cause"], "Verified deployment incident"
        )

    def test_roles_invitation_and_revocation(self):
        for role in ["viewer", "analyst", "admin"]:
            WorkspaceRole.objects.update_or_create(
                client=self.client_org, user=self.user, defaults={"role": role}
            )
            r = self.post("invitations", {"username": "invited", "role": "viewer"})
            self.assertEqual(r.status_code, 201 if role == "admin" else 403)
            if role == "viewer":
                self.assertEqual(self.post("rules", {}).status_code, 403)
                self.assertEqual(self.api.post(self.base + "refresh/").status_code, 403)
                self.assertEqual(self.get("views").status_code, 200)
        token = r.data["token"]
        self.api.force_authenticate(None)
        body = {
            "token": token,
            "username": "invited",
            "password": "example-password-only",
        }
        self.assertEqual(
            self.api.post("/api/invitations/accept/", body, format="json").status_code,
            200,
        )
        self.assertEqual(
            self.api.post("/api/invitations/accept/", body, format="json").status_code,
            404,
        )
        invited = get_user_model().objects.get(username="invited")
        self.api.force_authenticate(invited)
        self.assertEqual(
            self.api.get("/api/properties/").data["properties"][0]["role"], "viewer"
        )
        self.client_org.members.remove(invited)
        for resource in (
            "cases",
            "reviews",
            "quality",
            "views",
            "brief",
            "sections",
            "annotations",
        ):
            self.assertEqual(self.get(resource).status_code, 404)

    def test_missing_days_do_not_fire_rule_or_invent_baseline(self):
        Partition.objects.filter(prop=self.prop, day=DAY - timedelta(weeks=2)).delete()
        self.prop.generation += 1
        self.prop.save()
        r = self.api.get(
            self.base + "reports/overview/",
            {"start": DAY, "end": DAY, "comparison": "weekday"},
        ).json()
        self.assertFalse(r["comparable"])
        self.assertIsNone(r["changes"]["clicks"])
        health = self.get("quality", start=DAY - timedelta(days=16), end=DAY).json()
        self.assertIn(str(DAY - timedelta(weeks=2)), health["missing"])

    @patch("intelligence.bulk_export.query")
    def test_bigquery_normalization_and_incomplete_export(self, query):
        from .bulk_export import import_day

        day = DAY + timedelta(days=2)
        query.side_effect = [[["searchdata_site_impression"]]]
        self.assertFalse(
            import_day(self.prop_job, "sample-project.gsc", {}, day, "web")
        )
        query.side_effect = [
            [["searchdata_site_impression"], ["searchdata_url_impression"]],
            [["ind", "MOBILE", "30", "100", "321"]],
            [["ind", "MOBILE", "job", "https://jobs.example/job/a", "15", "50", "160"]],
        ]
        self.assertTrue(import_day(self.prop_job, "sample-project.gsc", {}, day, "web"))
        self.assertEqual(
            Fact.objects.get(partition__day=day, detail=False).position_sum, 321
        )
        self.assertFalse(Partition.objects.get(day=day).truncated)

    def test_fast_startup_reads_only_current_memberships(self):
        from .analytics import prepare_reports

        prepare_reports(self.prop)
        session = self.api.get(
            "/api/session/", {"dashboard": "overview", "property": self.prop.pk}
        ).json()
        self.assertEqual(session["initial"]["site"], self.prop.pk)
        self.assertEqual(session["initial"]["report"]["end"], str(DAY))
        self.client_org.members.remove(self.user)
        revoked = self.api.get(
            "/api/session/", {"dashboard": "overview", "property": self.prop.pk}
        ).json()
        self.assertEqual(revoked["properties"], [])
        self.assertNotIn("initial", revoked)

    @patch("intelligence.workspace_api.gsc_token", return_value={})
    @patch("intelligence.workspace_api.fetch")
    def test_sitemap_import_keeps_source_date_and_deduplicates(self, fetch, token):
        fetch.return_value = {
            "sitemap": [
                {
                    "path": "https://jobs.example/map.xml",
                    "lastSubmitted": "2026-11-29T02:30:00Z",
                }
            ]
        }
        self.assertEqual(self.post("sitemaps", {}).json()["added"], 1)
        self.assertEqual(self.post("sitemaps", {}).json()["added"], 0)
        self.assertEqual(Annotation.objects.get().day, date(2026, 11, 28))

    def test_backfill_cannot_replace_an_unrelated_running_job(self):
        WorkspaceRole.objects.create(
            client=self.client_org, user=self.user, role="admin"
        )
        r = self.post("backfill", {"start": str(DAY), "end": str(DAY)})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(Refresh.objects.count(), 1)

    def test_multi_section_rank_investigation(self):
        self.section("Listings", "prefix", "https://jobs.example/job/")
        self.section("Search", "prefix", "https://jobs.example/search/")
        result = self.post(
            "cases",
            {
                "question": "Compare ranking changes in Listings and Search",
                "filters": {
                    "start": str(DAY),
                    "end": str(DAY),
                    "comparison": "weekday",
                },
            },
        )
        run_case(result.data["id"])
        case = Investigation.objects.get(pk=result.data["id"])
        self.assertEqual(case.status, "ready", case.message)
        self.assertEqual(case.answer["group_metric"], "position")
        self.assertEqual(
            {r["name"] for r in case.answer["groups"]["section"]},
            {"Search", "Listings"},
        )
