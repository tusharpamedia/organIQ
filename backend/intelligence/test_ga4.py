from datetime import date
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from .ga4 import organic_applications, path_prefixes
from .models import Client, Property, Section


class Ga4ReportTests(TestCase):
    def setUp(self):
        org = Client.objects.create(name="Foundit GA")
        self.prop = Property.objects.create(
            client=org, site="https://www.foundit.in/", credential="default"
        )
        Section.objects.create(
            prop=self.prop,
            name="Search pages",
            kind="prefix",
            definition="https://www.foundit.in/search/",
        )
        self.user = get_user_model().objects.create_user("ga-reader")
        org.members.add(self.user)
        self.api = APIClient()
        self.api.force_authenticate(self.user)

    def test_prefix_uses_the_url_path(self):
        section = Section.objects.get(name="Search pages")
        self.assertEqual(path_prefixes(section), ["/search/"])

    def test_unconfigured_site_does_not_call_google(self):
        other = Property.objects.create(
            client=self.prop.client, site="https://example.test/", credential="default"
        )
        with patch("intelligence.ga4.ga4_token") as token:
            payload = organic_applications(other, date(2026, 12, 1), date(2026, 12, 7))
        token.assert_not_called()
        self.assertFalse(payload["connected"])

    def test_organic_totals_and_section_rows(self):
        def fake_report(property_id, headers, body):
            self.assertEqual(property_id, "320992239")
            if body.get("dimensions"):
                return {
                    "rows": [
                        {
                            "dimensionValues": [{"value": "job_apply"}],
                            "metricValues": [{"value": "20"}],
                        }
                    ]
                }
            metric = body["metrics"][0]["name"]
            current = "1000" if metric == "sessions" else "80"
            previous = "800" if metric == "sessions" else "100"
            if "landingPagePlusQueryString" in str(body.get("dimensionFilter")):
                current = "400" if metric == "sessions" else "30"
                previous = "500" if metric == "sessions" else "40"
            return {
                "rows": [
                    {
                        "dimensionValues": [{"value": "current"}],
                        "metricValues": [{"value": current}],
                    },
                    {
                        "dimensionValues": [{"value": "previous"}],
                        "metricValues": [{"value": previous}],
                    },
                ]
            }

        with (
            patch("intelligence.ga4.ga4_token", return_value={"Authorization": "Bearer t"}),
            patch("intelligence.ga4.run_report", side_effect=fake_report),
        ):
            payload = organic_applications(
                self.prop, date(2026, 11, 27), date(2026, 12, 3)
            )
        self.assertTrue(payload["connected"])
        self.assertEqual(payload["event"], "job_apply")
        self.assertEqual(payload["sessions"], 1000)
        self.assertEqual(payload["applications"], 80)
        self.assertEqual(payload["sessions_change"], 0.25)
        self.assertEqual(payload["applications_change"], -0.2)
        self.assertEqual(payload["per_session"], 0.08)
        self.assertEqual(payload["prior_start"], "2026-11-20")
        self.assertEqual(payload["sections"][0]["name"], "Search pages")
        self.assertEqual(payload["sections"][0]["sessions"], 400)

    def test_disabled_data_api_is_a_normal_response(self):
        from .providers import SourceError

        with patch(
            "intelligence.ga4.ga4_token",
            side_effect=SourceError(
                "Google Analytics Data API is not enabled for this Cloud project."
            ),
        ):
            response = self.api.get(f"/api/properties/{self.prop.pk}/ga4/")
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["connected"])
