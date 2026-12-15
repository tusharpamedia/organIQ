"""Regression checks for the FoundIt mockup using isolated, synthetic GSC facts."""

from datetime import date, timedelta

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase
from rest_framework.test import APIClient

from .models import Annotation, Client, Property, Section
from .tasks import write_partition
from .tests import google_row


class FoundItMockupTests(TestCase):
    end = date(2026, 12, 5)
    listing_url = "https://example.test/search/remote"
    job_url = "https://example.test/job/engineer"

    @classmethod
    def setUpTestData(cls):
        org = Client.objects.create(name="FoundIt QA fixture")
        cls.prop = Property.objects.create(client=org, site="https://example.test/")
        cls.user = get_user_model().objects.create_user("foundit-qa")
        org.members.add(cls.user)
        cls.listings = Section.objects.create(
            prop=cls.prop, name="Search pages", kind="prefix",
            definition="https://example.test/search/",
        )
        cls.jobs = Section.objects.create(
            prop=cls.prop, name="Job pages", kind="cohort", definition=cls.job_url,
        )
        # Current week has 10 listing clicks/day. Prior weeks have 20, 30, 40, 50.
        for offset in range(35):
            clicks = 10 * (1 + offset // 7)
            # Vary daily impressions so averaging daily percentages gives a different CTR.
            impressions = {0: 900, 1: 1100}.get(offset, 1000)
            write_partition(cls.prop.pk, cls.end - timedelta(days=offset), "web", {
                "totals": [google_row(["ind", "MOBILE"], clicks + 5, impressions, 6)],
                "detail": [
                    google_row(["remote jobs", cls.listing_url, "ind", "MOBILE"], clicks, 600, 4),
                    google_row(["engineering", cls.job_url, "ind", "MOBILE"], 5, 300, 10),
                ],
            })
        cls.launch = Annotation.objects.create(
            prop=cls.prop, day=cls.end - timedelta(days=6), kind="initiative",
            title="Listing filter release", section=cls.listings, control=cls.jobs,
        )

    def setUp(self):
        cache.clear()
        self.api = APIClient()
        self.api.force_authenticate(self.user)
        self.base = f"/api/properties/{self.prop.pk}/"
        self.week = {"start": "2026-11-29", "end": "2026-12-05"}

    def read(self, path, **params):
        response = self.api.get(self.base + path, params)
        self.assertEqual(response.status_code, 200, response.data)
        return response.json()

    def overview(self, **changes):
        return self.read("reports/overview/", **(self.week | changes))

    def test_week_has_seven_complete_source_days(self):
        r = self.overview()
        self.assertEqual((r["start"], r["end"], r["days"], r["coverage"]),
                         ("2026-11-29", "2026-12-05", 7, 7))

    def test_click_and_impression_cards_use_property_totals(self):
        metrics = self.overview()["metrics"]
        self.assertEqual((metrics["clicks"], metrics["impressions"]), (105, 7000))

    def test_ctr_card_uses_property_impressions(self):
        self.assertEqual(self.overview()["metrics"]["ctr"], 1.5)

    def test_previous_week_change(self):
        r = self.overview()
        self.assertEqual(r["comparison_windows"], [["2026-11-22", "2026-11-28"]])
        self.assertEqual(r["changes"]["clicks"], -70)

    def test_ctr_change_is_in_percentage_points(self):
        self.assertEqual(self.overview()["changes"]["ctr"], -1.0)

    def test_today_shows_previous_week_and_weekday_average_together(self):
        baselines = {row["comparison"]: row for row in self.overview()["baselines"]}
        self.assertEqual(baselines["previous"]["changes"]["clicks"], -70)
        self.assertEqual(baselines["weekday"]["changes"]["clicks"], -175)
        names = {row["name"] for row in self.overview()["section_trends"]}
        self.assertEqual(names, {"Search pages", "Job pages"})

    def test_four_week_average_uses_all_four_distinct_weeks(self):
        r = self.overview(comparison="weekday")
        self.assertEqual(len(r["comparison_windows"]), 4)
        # Previous weekly clicks: 175, 245, 315, 385. Mean 280, current 105.
        self.assertEqual(r["changes"]["clicks"], -175)

    def test_section_scope_excludes_job_pages(self):
        r = self.overview(section=self.listings.pk)
        self.assertEqual((r["metrics"]["clicks"], r["metrics"]["impressions"]), (70, 4200))

    def test_section_contributions_keep_stable_section_at_zero(self):
        rows = self.read("workspace/comparisons/", **self.week)
        self.assertEqual({r["name"]: r["change"] for r in rows},
                         {"Search pages": -70, "Job pages": 0})

    def test_loss_list_identifies_the_declining_listing(self):
        row = self.overview()["declining_pages"][0]
        self.assertEqual((row["name"], row["delta"]), (self.listing_url, -70))

    def test_keyword_report_carries_clicks_impressions_and_position(self):
        rows = self.read("reports/keywords/", **self.week)["rows"]
        row = next(r for r in rows if r["name"] == "remote jobs")
        self.assertEqual((row["clicks"], row["impressions"], row["position"]), (70, 4200, 4))

    def test_marker_is_on_the_launch_date(self):
        markers = self.read("workspace/markers/", **self.week, section=self.listings.pk)
        self.assertEqual([(m["day"], m["title"]) for m in markers],
                         [("2026-11-29", "Listing filter release")])

    def test_launch_compares_changed_and_control_pages(self):
        groups = self.read("workspace/launch/", id=self.launch.pk)["groups"]
        self.assertEqual({g["name"]: (g["before"]["clicks"], g["after"]["clicks"])
                          for g in groups}, {"Search pages": (140, 70), "Job pages": (35, 35)})

    def test_manual_recommendation_outcome_can_be_reopened(self):
        outcome = "Listing clicks fell while control clicks stayed flat."
        response = self.api.post(self.base + "workspace/outcomes/",
                                 {"id": self.launch.pk, "outcome": outcome}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(self.read("workspace/annotations/")[0]["outcome"], outcome)

    def test_quality_discloses_latest_stored_day(self):
        r = self.read("workspace/quality/", **self.week)
        self.assertEqual((r["latest"], r["missing"]), ("2026-12-05", []))

    def test_quality_reports_a_missing_day_by_date(self):
        self.prop.partition_set.filter(day="2026-12-02").delete()
        self.assertEqual(self.read("workspace/quality/", **self.week)["missing"], ["2026-12-02"])
