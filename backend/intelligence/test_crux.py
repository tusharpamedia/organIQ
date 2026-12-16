from datetime import date
from unittest.mock import Mock, patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase
from rest_framework.test import APIClient

from .crux import call, summary, trend, web_vitals
from .models import Client, Property, Section
from .providers import SourceError
from .tasks import write_partition
from .tests import google_row

DAY = date(2026, 12, 10)
KEY = {"CRUX_API_KEY": "test-key"}


def record(lcp, inp, cls):
    """A current record shaped like Google's, with layout shift as a string."""
    return {
        "key": {"formFactor": "PHONE"},
        "metrics": {
            "largest_contentful_paint": {
                "histogram": [
                    {"start": 0, "end": 2500, "density": 0.7},
                    {"start": 2500, "end": 4000, "density": 0.2},
                    {"start": 4000, "density": 0.1},
                ],
                "percentiles": {"p75": lcp},
            },
            "interaction_to_next_paint": {
                "histogram": [{"start": 0, "end": 200, "density": 0.8}],
                "percentiles": {"p75": inp},
            },
            "cumulative_layout_shift": {
                "histogram": [{"start": "0.00", "end": "0.10", "density": 0.9}],
                "percentiles": {"p75": cls},
            },
        },
        "collectionPeriod": {
            "firstDate": {"year": 2026, "month": 11, "day": 11},
            "lastDate": {"year": 2026, "month": 12, "day": 8},
        },
    }


HISTORY = {
    "metrics": {
        "largest_contentful_paint": {"percentilesTimeseries": {"p75s": [3000, None, 2400]}},
        "interaction_to_next_paint": {"percentilesTimeseries": {"p75s": [250, 220, 180]}},
        "cumulative_layout_shift": {"percentilesTimeseries": {"p75s": ["0.12", "NaN", "0.05"]}},
    },
    "collectionPeriods": [
        {"lastDate": {"year": 2026, "month": 11, "day": day}} for day in (15, 22, 29)
    ],
}


class CruxTests(TestCase):
    def setUp(self):
        cache.clear()
        org = Client.objects.create(name="Foundit vitals")
        self.prop = Property.objects.create(
            client=org, site="https://www.foundit.in/", credential="default"
        )
        self.section = Section.objects.create(
            prop=self.prop,
            name="Search pages",
            kind="prefix",
            definition="https://www.foundit.in/search/",
        )
        write_partition(
            self.prop.pk,
            DAY,
            "web",
            {
                "totals": [google_row(["ind", "MOBILE"], 90, 1000, 5)],
                "detail": [
                    google_row(
                        ["jobs", "https://www.foundit.in/search/a", "ind", "MOBILE"],
                        60,
                        500,
                        4,
                    ),
                    google_row(
                        ["work", "https://www.foundit.in/search/b", "ind", "MOBILE"],
                        30,
                        300,
                        6,
                    ),
                    google_row(
                        ["tips", "https://www.foundit.in/career-advice/c", "ind", "MOBILE"],
                        99,
                        200,
                        3,
                    ),
                ],
            },
        )
        self.user = get_user_model().objects.create_user("vitals-reader")
        org.members.add(self.user)
        self.api = APIClient()
        self.api.force_authenticate(self.user)

    def test_summary_rates_each_metric_and_the_page(self):
        good = summary(record(2400, 180, "0.05"))
        self.assertEqual(good["metrics"]["lcp"], {"p75": 2400.0, "rating": "good", "good": 0.7})
        self.assertEqual(good["metrics"]["cls"]["p75"], 0.05)
        self.assertTrue(good["passes"])
        self.assertEqual((good["start"], good["end"]), ("2026-11-11", "2026-12-08"))
        slow = summary(record(4200, 350, "0.30"))
        self.assertEqual(
            [slow["metrics"][m]["rating"] for m in ("lcp", "inp", "cls")],
            ["poor", "needs", "poor"],
        )
        self.assertFalse(slow["passes"])
        self.assertIsNone(summary(None))

    def test_trend_keeps_gaps_as_none(self):
        series = trend(HISTORY)
        self.assertEqual(series["weeks"], ["2026-11-15", "2026-11-22", "2026-11-29"])
        self.assertEqual(series["lcp"], [3000.0, None, 2400.0])
        self.assertEqual(series["cls"], [0.12, None, 0.05])

    def test_missing_key_does_not_call_google(self):
        with patch.dict("os.environ", {"CRUX_API_KEY": ""}), patch(
            "intelligence.crux.call"
        ) as request:
            response = self.api.get(f"/api/properties/{self.prop.pk}/vitals/")
        request.assert_not_called()
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["connected"])
        self.assertIn("CRUX_API_KEY", response.json()["detail"])

    def test_site_and_top_section_pages(self):
        asked = []

        def fake(method, body):
            asked.append((method, body.get("origin") or body["url"], body["formFactor"]))
            if method == "queryHistoryRecord":
                return HISTORY
            if body.get("url", "").endswith("/search/b"):
                return None  # too few Chrome visits
            if body["formFactor"] == "DESKTOP":
                return record(1800, 90, "0.02")
            return record(2900, 180, "0.05")

        with patch.dict("os.environ", KEY), patch("intelligence.crux.call", side_effect=fake):
            payload = web_vitals(self.prop)
            again = web_vitals(self.prop)
        self.assertEqual(payload, again)
        # Two site reads and two page reads per device, and the repeat is cached.
        self.assertEqual(len(asked), 8)
        self.assertIn(("queryRecord", "https://www.foundit.in", "PHONE"), asked)
        self.assertNotIn("https://www.foundit.in/career-advice/c", [a[1] for a in asked])
        self.assertTrue(payload["connected"])
        self.assertEqual(payload["origin"], "https://www.foundit.in")
        self.assertEqual(payload["end"], "2026-12-08")
        phone = payload["devices"]["phone"]
        self.assertEqual(phone["metrics"]["lcp"]["rating"], "needs")
        self.assertFalse(phone["passes"])
        self.assertEqual(phone["history"]["inp"], [250.0, 220.0, 180.0])
        self.assertTrue(payload["devices"]["desktop"]["passes"])
        pages = payload["sections"][0]["pages"]
        self.assertEqual([p["url"][-9:] for p in pages], ["/search/a", "/search/b"])
        self.assertEqual(pages[0]["clicks"], 60)
        self.assertEqual(pages[0]["phone"]["metrics"]["lcp"]["p75"], 2900.0)
        self.assertIsNone(pages[1]["phone"])

    def test_rejected_key_is_a_normal_response(self):
        with patch.dict("os.environ", KEY), patch(
            "intelligence.crux.call",
            side_effect=SourceError("Google rejected CRUX_API_KEY."),
        ):
            response = self.api.get(f"/api/properties/{self.prop.pk}/vitals/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {"connected": False, "detail": "Google rejected CRUX_API_KEY."},
        )

    def test_other_workspaces_cannot_read(self):
        outsider = get_user_model().objects.create_user("outsider")
        api = APIClient()
        api.force_authenticate(outsider)
        response = api.get(f"/api/properties/{self.prop.pk}/vitals/")
        self.assertEqual(response.status_code, 404)

    def test_call_reads_google_statuses(self):
        def reply(status, text="", data=None):
            return Mock(
                status_code=status, ok=status < 400, text=text, json=Mock(return_value=data)
            )

        body = {"origin": "https://www.foundit.in", "formFactor": "PHONE"}
        with patch.dict("os.environ", KEY), patch("intelligence.crux.time.sleep"):
            with patch("intelligence.crux.requests.post", return_value=reply(404)):
                self.assertIsNone(call("queryRecord", body))
            with patch(
                "intelligence.crux.requests.post",
                return_value=reply(400, "API key not valid. Please pass a valid API key."),
            ):
                with self.assertRaisesMessage(SourceError, "rejected CRUX_API_KEY"):
                    call("queryRecord", body)
            with patch(
                "intelligence.crux.requests.post",
                side_effect=[reply(503), reply(200, data={"record": record(2000, 100, "0.01")})],
            ) as post:
                self.assertEqual(
                    call("queryRecord", body)["metrics"]["largest_contentful_paint"][
                        "percentiles"
                    ]["p75"],
                    2000,
                )
            self.assertEqual(post.call_count, 2)
            self.assertEqual(post.call_args.kwargs["params"], {"key": "test-key"})
            self.assertEqual(len(post.call_args.kwargs["json"]["metrics"]), 3)
